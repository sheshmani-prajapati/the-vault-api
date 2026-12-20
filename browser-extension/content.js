// The Vault - content script.
// Detects a product page, matches the brand against the Vault database, and
// injects the size-match widget above the Add to Cart button.
(() => {
  'use strict';
  if (window.top !== window || window.__vaultExtLoaded) return;
  window.__vaultExtLoaded = true;

  // ---- Config -------------------------------------------------------------
  // Block a 2nd add-to-cart of the same product until the shopper has used the
  // widget (the bracketing / RTO intervention). Set to false to disable.
  const INTERCEPT_BRACKETING = true;

  // Fallback when a page's vendor/brand text doesn't match a Vault brand.
  // Key = hostname with punctuation removed (substring match), value = brand name in /meta.
  const DOMAIN_HINTS = {
    thehouseofrare: 'Rare Rabbit',
    bonkerscorner: 'Bonkers Corner',
    indianterrain: 'Indian Terrain',
    snitch: 'Snitch',
    bewakoof: 'Bewakoof',
    thesouledstore: 'Souled Store',
    thebearhouse: 'Bear House',
    bearhouse: 'Bear House',
  };

  const HOST_ID = 'vault-ext-host';
  const SKEY_REC = 'vault_recommended_size';
  const SKEY_BLOCK = 'vault_block_time';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pageUrl = () => location.origin + location.pathname; // no query string / hash

  // ---- API (via background worker) ---------------------------------------
  function api(path, method, body) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: 'vault-api', path, method: method || 'GET', body },
          (res) => {
            if (chrome.runtime.lastError || !res) return resolve({ ok: false, status: 0, data: null });
            resolve(res);
          }
        );
      } catch (e) {
        resolve({ ok: false, status: 0, data: null });
      }
    });
  }

  async function getToken() {
    const key = 'vault_identity_v2';
    try {
      const s = await chrome.storage.local.get(key);
      let u = s[key];
      if (!u || u === 'anonymous' || u === 'null') {
        u = 'vault_user_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        await chrome.storage.local.set({ [key]: u });
      }
      return u;
    } catch (e) {
      return 'vault_user_anon';
    }
  }

  // ---- Brand matching -----------------------------------------------------
  const norm = (s) =>
    String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '').replace(/^the/, '');

  function matchBrand(candidates, metaKeys) {
    const keys = metaKeys.map((k) => ({ k, n: norm(k) }));
    for (const c of candidates) {
      const n = norm(c);
      if (!n) continue;
      const exact = keys.find((x) => x.n === n);
      if (exact) return exact.k;
    }
    for (const c of candidates) {
      const n = norm(c);
      if (!n) continue;
      const loose = keys.find((x) => {
        const shorter = Math.min(x.n.length, n.length);
        return shorter >= 5 && (n.includes(x.n) || x.n.includes(n));
      });
      if (loose) return loose.k;
    }
    const host = location.hostname.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const [hint, brand] of Object.entries(DOMAIN_HINTS)) {
      if (host.includes(hint)) {
        const found = keys.find((x) => x.n === norm(brand));
        if (found) return found.k;
      }
    }
    return null;
  }

  // ---- Product detection --------------------------------------------------
  function findProductLd() {
    const nodes = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try {
        const j = JSON.parse(s.textContent);
        (Array.isArray(j) ? j : [j]).forEach((x) => {
          if (!x) return;
          nodes.push(x);
          if (Array.isArray(x['@graph'])) nodes.push(...x['@graph']);
        });
      } catch (e) { /* ignore bad JSON-LD */ }
    });
    return nodes.find((n) => n && (n['@type'] === 'Product' || (Array.isArray(n['@type']) && n['@type'].includes('Product'))));
  }

  const meta = (name) => {
    const el = document.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
    return el ? el.getAttribute('content') || '' : '';
  };

  async function getProduct() {
    const out = { id: '', name: '', brand: '', price: 0, isProduct: false, shopify: false };

    const m = location.pathname.match(/\/products\/([^/?#]+)/);
    if (m) {
      try {
        const r = await fetch(`${location.origin}/products/${m[1]}.js`, { credentials: 'omit' });
        if (r.ok) {
          const p = await r.json();
          if (p && p.title) {
            out.id = String(p.id || m[1]);
            out.name = p.title;
            out.brand = p.vendor || '';
            out.price = (Number(p.price) || 0) / 100;
            out.isProduct = true;
            out.shopify = true;
            return out;
          }
        }
      } catch (e) { /* not a Shopify store */ }
    }

    const ld = findProductLd();
    if (ld) {
      const offer = Array.isArray(ld.offers) ? ld.offers[0] : ld.offers;
      out.id = String(ld.sku || ld.productID || ld.mpn || location.pathname);
      out.name = ld.name || document.title;
      out.brand = typeof ld.brand === 'string' ? ld.brand : (ld.brand && ld.brand.name) || '';
      out.price = Number(offer && (offer.price != null ? offer.price : offer.lowPrice)) || 0;
      out.isProduct = true;
      return out;
    }

    if (meta('og:type').toLowerCase() === 'product') {
      out.id = location.pathname;
      out.name = meta('og:title') || document.title;
      out.brand = meta('product:brand') || meta('og:site_name');
      out.price = Number(meta('product:price:amount')) || 0;
      out.isProduct = true;
    }
    return out;
  }

  // ---- Add to cart lookup / placement ------------------------------------
  function findAddToCart() {
    const sel = 'form[action*="/cart/add"] [type="submit"], button[name="add"], .product-form__submit, .add-to-cart, [data-add-to-cart]';
    const direct = document.querySelector(sel);
    if (direct) return direct;
    return [...document.querySelectorAll('button, input[type="submit"], a[role="button"]')].find((b) =>
      /add to (cart|bag)|buy now/i.test((b.innerText || b.value || '').trim())
    ) || null;
  }

  async function waitForAddToCart(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (findAddToCart()) return true;
      await sleep(500);
    }
    return false;
  }

  function mountInline(host) {
    // Per-brand placement override (see theme.js), if one is set for this site.
    const hint = window.VaultTheme && window.VaultTheme.anchorSelector();
    const forced = hint && document.querySelector(hint);
    if (forced && forced.parentElement) {
      forced.parentElement.insertBefore(host, forced);
      return true;
    }
    const btn = findAddToCart();
    if (!btn) return false;
    const anchor = btn.closest('form[action*="/cart/add"]') || btn.parentElement;
    if (!anchor || !anchor.parentElement) return false;
    anchor.parentElement.insertBefore(host, anchor);
    return true;
  }

  function mountFloating(host) {
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;width:340px;max-width:calc(100vw - 32px);z-index:2147483647;margin:0;';
    document.documentElement.appendChild(host);
  }

  // ---- Widget UI -----------------------------------------------------------
  // Markup + styles live in ui.js, brand theming in theme.js (loaded first, see
  // manifest.json). The widget sits in a Shadow DOM so brand-site CSS can't leak in.
  const VT = window.VaultTheme;
  const UI = window.VaultUI;
  if (!VT || !UI) return;

  // ---- State --------------------------------------------------------------
  let S = null;          // active product/widget state, null when not on a matched product page
  let booting = false;
  let lastUrl = location.href;

  function track(ev, result) {
    if (!S) return;
    api('/sync_state', 'POST', {
      event: ev,
      product_id: S.P.id,
      brand: S.canon,
      result: result || 'N/A',
      uuid: S.token,
      price: S.P.price,
      name: S.P.name,
      url: pageUrl(),
    });
  }

  function buildWidget() {
    const host = document.createElement('div');
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${UI.CSS}</style>${UI.HTML}`;
    const $ = (sel) => root.querySelector(sel);
    const el = {
      host, root,
      toggle: $('.toggle'), modal: $('.modal'),
      brand: $('.brand'), fit: $('.fit'), sz: $('.sz'),
      calc: $('.calc'), result: $('.result'), ok: $('.ok'),
      size: $('.size'), note: $('.note'), err: $('.errmsg'),
    };

    // Brand dropdown (exclude the brand of the page we're on)
    Object.keys(S.meta).sort().forEach((b) => {
      if (b.toLowerCase() !== S.canon.toLowerCase()) el.brand.appendChild(new Option(b, b));
    });

    el.toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const opening = !el.modal.classList.contains('open');
      el.modal.classList.toggle('open');
      el.toggle.setAttribute('aria-expanded', String(opening));
      if (opening) track('widget_opened', 'Widget Opened');
    });

    el.brand.addEventListener('change', () => {
      el.fit.innerHTML = '<option value="">Select fit...</option>';
      el.sz.innerHTML = '<option value="">Select size...</option>';
      const fits = S.meta[el.brand.value];
      if (!fits) return;
      Object.keys(fits).sort().forEach((f) => el.fit.appendChild(new Option(f + ' Fit', f)));
    });

    el.fit.addEventListener('change', () => {
      el.sz.innerHTML = '<option value="">Select size...</option>';
      const sizes = S.meta[el.brand.value] && S.meta[el.brand.value][el.fit.value];
      if (!sizes) return;
      sizes.forEach((s) => el.sz.appendChild(new Option(s, s)));
    });

    el.calc.addEventListener('click', async () => {
      if (!el.brand.value || !el.fit.value || !el.sz.value) {
        showError(el, 'Please select a brand, fit and size first.');
        return;
      }
      el.calc.disabled = true;
      el.calc.textContent = 'Matching...';
      const q = `ref_brand=${encodeURIComponent(el.brand.value)}&ref_fit=${encodeURIComponent(el.fit.value)}` +
        `&ref_size=${encodeURIComponent(el.sz.value)}&target_brand=${encodeURIComponent(S.canon)}&target_fit=Regular%20Fit`;
      const res = await api('/get_fit?' + q, 'GET');
      el.calc.disabled = false;
      el.calc.textContent = 'Find my size';
      if (res.ok && res.data && res.data.recommended_size) {
        el.result.classList.remove('err');
        el.result.hidden = false;
        el.err.hidden = true;
        el.ok.hidden = false;
        el.size.textContent = 'SIZE ' + res.data.recommended_size;
        el.note.textContent = res.data.warning || '';
        el.note.hidden = !res.data.warning;
        sessionStorage.setItem(SKEY_REC, res.data.recommended_size);
        track('size_calculated', `Rec: ${res.data.recommended_size} (from ${el.brand.value})`);
      } else {
        showError(el, "We couldn't match this one. Try another shirt you own.");
      }
    });

    return el;
  }

  function showError(el, msg) {
    el.result.hidden = false;
    el.result.classList.add('err');
    el.ok.hidden = true;
    el.err.hidden = false;
    el.err.textContent = msg;
  }

  function openModal() {
    if (S && S.el) {
      S.el.modal.classList.add('open');
      S.el.toggle.setAttribute('aria-expanded', 'true');
    }
  }

  // ---- Brand theming ------------------------------------------------------
  // Re-reads the page's own button / input / type styles and pushes them onto the
  // widget as CSS variables. Cheap and idempotent: nothing is written if unchanged.
  let themeTimer = null;
  let themeObserver = null;

  function applyTheme() {
    if (!S || !S.el || !S.el.host.isConnected) return;
    try {
      const vars = VT.sniff({ atc: findAddToCart(), host: S.el.host });
      const sig = JSON.stringify(vars);
      if (sig === S.themeSig) return;
      S.themeSig = sig;
      VT.apply(S.el.host, vars);
    } catch (e) {
      console.debug('[Vault] theme error', e);
    }
  }

  // Throttled (not debounced): pages that animate styles must not starve it.
  function scheduleTheme(ms) {
    if (themeTimer) return;
    themeTimer = setTimeout(() => { themeTimer = null; applyTheme(); }, ms == null ? 400 : ms);
  }

  function watchTheme() {
    if (themeObserver) themeObserver.disconnect();
    themeObserver = new MutationObserver((muts) => {
      if (S && S.el && muts.some((m) => m.target !== S.el.host)) scheduleTheme(400);
    });
    const opts = { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] };
    themeObserver.observe(document.documentElement, opts);
    if (document.body) themeObserver.observe(document.body, opts);
    const box = S.el.host.parentElement;
    if (box) themeObserver.observe(box, Object.assign({ subtree: true }, opts));
    // Brand webfonts and late stylesheets change what we read, so look again.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => scheduleTheme(0));
    window.addEventListener('load', () => scheduleTheme(0), { once: true });
    scheduleTheme(1500);
  }

  // ---- Bracketing intercept (ported from the Shopify widget) -------------
  function handleIntercept(e) {
    if (!S || !INTERCEPT_BRACKETING) return false;
    const rec = sessionStorage.getItem(SKEY_REC);
    const inCart = sessionStorage.getItem('vault_added_' + S.P.id) === 'true';
    if (inCart && !rec) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const now = Date.now();
      const last = parseInt(sessionStorage.getItem(SKEY_BLOCK) || '0', 10);
      if (now - last > 500) {
        sessionStorage.setItem(SKEY_BLOCK, String(now));
        track('bracketing_intercepted', 'Intercepted on product page');
        openModal();
        S.el.host.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return true;
    }
    return false;
  }

  function markAdded() {
    sessionStorage.setItem('vault_added_' + S.P.id, 'true');
    track('add_to_cart_intent', `Size used: ${sessionStorage.getItem(SKEY_REC) || 'Unknown'}`);
  }

  document.addEventListener('submit', (e) => {
    if (!S) return;
    if (e.target && e.target.action && String(e.target.action).includes('/cart/add')) {
      if (!handleIntercept(e)) markAdded();
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (!S || !(e.target instanceof Element)) return;
    const t = e.target.closest('button, input[type="submit"], a, [role="button"]');
    if (!t) return;
    const txt = (t.innerText || t.value || t.textContent || '').toLowerCase().trim();
    const isAtc = ['add to cart', 'add to bag', 'buy now'].some((p) => txt.includes(p)) ||
      t.matches('[name="add"], .product-form__submit, .add-to-cart');
    if (!isAtc) return;
    if (!handleIntercept(e)) {
      if (!t.closest('form[action*="/cart/add"]')) markAdded();
    }
  }, true);

  // ---- Boot ---------------------------------------------------------------
  function teardown() {
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();
    if (themeObserver) themeObserver.disconnect();
    S = null;
  }

  async function boot() {
    if (booting) return;
    booting = true;
    try {
      const P = await getProduct();
      if (!P.isProduct) return;

      const metaRes = await api('/meta', 'GET');
      if (!metaRes.ok || !metaRes.data || typeof metaRes.data !== 'object') return;
      const canon = matchBrand([P.brand], Object.keys(metaRes.data));
      if (!canon) return; // not a brand the Vault knows: stay invisible

      const token = await getToken();
      S = { P, canon, meta: metaRes.data, token, el: null };

      if (P.shopify) {
        try {
          const r = await fetch('/cart.js', { credentials: 'same-origin' });
          if (r.ok) {
            const cart = await r.json();
            if ((cart.items || []).some((i) => String(i.product_id) === String(P.id))) {
              sessionStorage.setItem('vault_added_' + P.id, 'true');
            }
          }
        } catch (e) { /* ignore */ }
      }

      S.el = buildWidget();
      const found = await waitForAddToCart(10000);
      if (!(found && mountInline(S.el.host))) mountFloating(S.el.host);
      applyTheme();
      watchTheme();
      track('widget_rendered', 'Impression Logged');
    } catch (e) {
      console.debug('[Vault] boot error', e);
    } finally {
      booting = false;
    }
  }

  // Single-page sites change URL without reloading; some re-render and drop our node.
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      teardown();
      boot();
    } else if (S && S.el && !S.el.host.isConnected && !booting) {
      if (!mountInline(S.el.host)) mountFloating(S.el.host);
      S.themeSig = null;
      scheduleTheme(0);
    }
  }, 1000);

  boot();
})();
