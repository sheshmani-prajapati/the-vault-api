// The Vault - background service worker.
// Content scripts never call the API directly: they message this worker, which
// talks to the Render API (so page CORS/CSP rules on brand sites can't block it).

const API_BASE = 'https://unity-sizing.onrender.com';
const META_TTL_MS = 6 * 60 * 60 * 1000; // cache the brand list for 6 hours
const FETCH_TIMEOUT_MS = 90 * 1000;     // Render free tier can take ~60s to wake up

const ALLOWED = [
  { method: 'GET', test: (p) => p === '/meta' },
  { method: 'GET', test: (p) => p.startsWith('/get_fit?') },
  { method: 'POST', test: (p) => p === '/sync_state' },
];

async function callApi(path, method, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(API_BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON body */ }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function getMeta() {
  const { vaultMetaCache } = await chrome.storage.local.get('vaultMetaCache');
  if (vaultMetaCache && Date.now() - vaultMetaCache.t < META_TTL_MS) {
    return { ok: true, status: 200, data: vaultMetaCache.data };
  }
  const res = await callApi('/meta', 'GET');
  if (res.ok && res.data) {
    await chrome.storage.local.set({ vaultMetaCache: { t: Date.now(), data: res.data } });
  }
  return res;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'vault-api') return false;
  const method = (msg.method || 'GET').toUpperCase();
  const path = String(msg.path || '');
  if (!ALLOWED.some((r) => r.method === method && r.test(path))) {
    sendResponse({ ok: false, status: 400, data: null, error: 'path not allowed' });
    return false;
  }
  (async () => {
    try {
      const res = path === '/meta' ? await getMeta() : await callApi(path, method, msg.body);
      sendResponse(res);
    } catch (e) {
      sendResponse({ ok: false, status: 0, data: null, error: String(e) });
    }
  })();
  return true; // keep the channel open for the async response
});
