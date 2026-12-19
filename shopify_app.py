"""Shopify App Store plumbing for The Vault.

Routes (all served by the existing FastAPI service, no extra hosting):
  GET  /app                       embedded admin page (onboarding + 30-day stats)
  GET  /app/stats                 stats for ONE shop, authenticated by a Shopify session token
  POST /webhooks/compliance       customers/data_request, customers/redact, shop/redact
  POST /webhooks/app_uninstalled  app/uninstalled

Env vars (Render):
  SHOPIFY_API_KEY      app "Client ID"     (Dev Dashboard > app > Settings)
  SHOPIFY_API_SECRET   app "Client secret" (signs webhooks AND session tokens)
  SUPABASE_URL / SUPABASE_KEY  already set for the rest of the API

The app requests no access scopes, so there are no Admin API calls and no
stored access tokens. The theme app extension needs none.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from html import escape
from typing import Optional
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse

router = APIRouter()

SHOP_RE = re.compile(r"^[a-z0-9][a-z0-9\-]*\.myshopify\.com$")
STAT_EVENTS = ("widget_rendered", "widget_opened", "size_calculated", "match_failed")

_db = None
try:
    from supabase import create_client
    if os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_KEY"):
        _db = create_client(os.getenv("SUPABASE_URL"), os.getenv("SUPABASE_KEY"))
except Exception:
    _db = None


def _api_key() -> str:
    return os.getenv("SHOPIFY_API_KEY", "")


def _api_secret() -> str:
    return os.getenv("SHOPIFY_API_SECRET", "")


# --------------------------------------------------------------------------
# Verification helpers
# --------------------------------------------------------------------------
def valid_webhook_hmac(raw: bytes, header: str) -> bool:
    secret = _api_secret()
    if not secret or not header:
        return False
    digest = hmac.new(secret.encode(), raw, hashlib.sha256).digest()
    return hmac.compare_digest(base64.b64encode(digest).decode(), header)


def _b64url_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def verify_session_token(token: str) -> Optional[str]:
    """Validate a Shopify App Bridge session token (HS256 JWT).

    Returns the shop domain (e.g. "store.myshopify.com") or None."""
    secret, api_key = _api_secret(), _api_key()
    if not secret or not api_key or not token:
        return None
    try:
        h, p, s = token.split(".")
        expected = hmac.new(secret.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64url_decode(s)):
            return None
        if json.loads(_b64url_decode(h)).get("alg") != "HS256":
            return None
        c = json.loads(_b64url_decode(p))
        now = time.time()
        if c.get("aud") != api_key:
            return None
        if now > float(c["exp"]) + 5 or now < float(c.get("nbf", 0)) - 5:
            return None
        dest = urlparse(c.get("dest", "")).hostname or ""
        iss = urlparse(c.get("iss", "")).hostname or ""
        if not SHOP_RE.match(dest) or iss != dest:
            return None
        return dest
    except Exception:
        return None


# --------------------------------------------------------------------------
# Webhooks
# --------------------------------------------------------------------------
def _redact_shop(shop: str) -> None:
    """Delete everything we hold for one shop. Raises on a database error so
    Shopify retries the webhook."""
    if not _db:
        raise RuntimeError("database not configured")
    # qr_events references qr_sessions, so events go first.
    _db.table("qr_events").delete().eq("store_id", shop).execute()
    _db.table("qr_sessions").delete().eq("store_id", shop).execute()
    _db.table("fit_feedback").delete().eq("store_id", shop).execute()
    _db.table("brand_requests").delete().eq("store_id", shop).execute()
    # tracking_events has no store column; page_url is the only link. This only
    # catches storefront URLs on the *.myshopify.com host, not custom domains.
    _db.table("tracking_events").delete().ilike("page_url", f"%{shop}%").execute()


@router.post("/webhooks/compliance")
async def compliance_webhook(request: Request):
    raw = await request.body()
    if not valid_webhook_hmac(raw, request.headers.get("X-Shopify-Hmac-Sha256", "")):
        raise HTTPException(status_code=401, detail="Invalid signature")
    topic = request.headers.get("X-Shopify-Topic", "")
    try:
        payload = json.loads(raw or b"{}")
    except Exception:
        payload = {}
    shop = str(payload.get("shop_domain", "")).lower()

    if topic in ("customers/data_request", "customers/redact"):
        # The Vault stores no customer personal data linked to a Shopify
        # customer: only an anonymous browser id, with no email, name or order.
        return {"status": "ok", "note": "no customer-linked data held"}

    if topic == "shop/redact":
        if not SHOP_RE.match(shop):
            return {"status": "ignored", "reason": "bad shop domain"}
        try:
            _redact_shop(shop)
        except Exception as e:
            print(f"shop/redact failed for {shop}: {e}")
            raise HTTPException(status_code=500, detail="redaction failed, retry")
        return {"status": "ok", "redacted": shop}

    return {"status": "ignored", "reason": f"unhandled topic {topic}"}


@router.post("/webhooks/app_uninstalled")
async def app_uninstalled_webhook(request: Request):
    raw = await request.body()
    if not valid_webhook_hmac(raw, request.headers.get("X-Shopify-Hmac-Sha256", "")):
        raise HTTPException(status_code=401, detail="Invalid signature")
    # Nothing to revoke (no stored tokens). Data is removed by shop/redact
    # 48 hours later, as Shopify requires.
    return {"status": "ok"}


# --------------------------------------------------------------------------
# Embedded admin page
# --------------------------------------------------------------------------
@router.get("/app/stats")
def app_stats(request: Request):
    auth = request.headers.get("Authorization", "")
    shop = verify_session_token(auth[7:] if auth.lower().startswith("bearer ") else "")
    if not shop:
        return JSONResponse({"error": "invalid session"}, status_code=401)
    counts = {e: 0 for e in STAT_EVENTS}
    if _db:
        since = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        try:
            for ev in STAT_EVENTS:
                r = (_db.table("qr_events").select("id", count="exact")
                     .eq("store_id", shop).eq("event", ev).gte("created_at", since)
                     .limit(1).execute())
                counts[ev] = int(r.count or 0)
        except Exception as e:
            print(f"stats error for {shop}: {e}")
            return JSONResponse({"error": "stats unavailable"}, status_code=502)
    return {"shop": shop, "api_key": _api_key(), "days": 30, "counts": counts}


_PAGE = """<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="shopify-api-key" content="__KEY__">
<script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>
<title>The Vault</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;background:#f1f1f1;color:#202223}
.wrap{max-width:720px;margin:0 auto;padding:16px}
.card{background:#fff;border-radius:12px;box-shadow:0 1px 0 rgba(0,0,0,.05);padding:20px;margin-bottom:16px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 10px}p{margin:6px 0;line-height:1.5;font-size:14px}
.btn{display:inline-block;background:#303030;color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-size:14px;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.stat{background:#f7f7f7;border-radius:8px;padding:12px}.stat b{display:block;font-size:24px}.stat span{font-size:12px;color:#616161}
ol{padding-left:20px;margin:6px 0}li{margin:6px 0;font-size:14px;line-height:1.5}.muted{color:#616161;font-size:12px}
</style></head><body><div class="wrap">
<div class="card"><h1>The Vault</h1>
<p>Helps shoppers pick the right size by matching a shirt they already own to your product.</p></div>
<div class="card"><h2>Add it to your product page</h2>
<ol><li>Click the button below. It opens your theme editor on a product template.</li>
<li>Save the theme. The size widget shows on product pages.</li></ol>
<p><a id="add" class="btn" target="_top" href="#">Add the size widget</a></p>
<p class="muted">Needs an Online Store 2.0 theme. Sizes are matched to your product's <b>vendor</b> name, so set it to your brand name.</p></div>
<div class="card"><h2>Last 30 days</h2>
<div class="grid" id="stats"><p class="muted">Loading…</p></div></div>
</div>
<script>
(async function(){
  var box=document.getElementById('stats');
  if(window.top===window.self){
    box.textContent='Open this page from your Shopify admin (Apps > The Vault) to see your stats.';
    return;
  }
  try{
    var token=await shopify.idToken();
    var r=await fetch('/app/stats',{headers:{Authorization:'Bearer '+token}});
    if(!r.ok)throw new Error(r.status);
    var d=await r.json();
    document.getElementById('add').href='https://'+d.shop+'/admin/themes/current/editor?template=product&addAppBlockId='+d.api_key+'/vault_widget&target=mainSection';
    var labels={widget_rendered:'Widget views',widget_opened:'Widget opened',size_calculated:'Sizes matched',match_failed:'No match found'};
    box.textContent='';
    Object.keys(labels).forEach(function(k){
      var s=document.createElement('div');s.className='stat';
      var b=document.createElement('b');b.textContent=String(d.counts[k]||0);
      var l=document.createElement('span');l.textContent=labels[k];
      s.appendChild(b);s.appendChild(l);box.appendChild(s);
    });
  }catch(e){box.textContent='Stats are unavailable right now. Reload to try again.'}
})();
</script></body></html>"""


@router.get("/app", response_class=HTMLResponse)
def app_home(request: Request):
    key = _api_key()
    if not key:
        return PlainTextResponse("App not configured", status_code=503)
    shop = (request.query_params.get("shop") or "").lower()
    ancestors = "https://admin.shopify.com"
    if SHOP_RE.match(shop):
        ancestors = f"https://{shop} https://admin.shopify.com"
    return HTMLResponse(
        _PAGE.replace("__KEY__", escape(key, quote=True)),
        headers={"Content-Security-Policy": f"frame-ancestors {ancestors};",
                 "Cache-Control": "no-store"},
    )
