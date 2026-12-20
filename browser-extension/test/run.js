// End-to-end test: loads the unpacked extension in real Chromium, points the brand
// domains and the Vault API at a local HTTPS mock server, and checks that
//   1. the widget picks up each page's own button / field / font styling, and
//   2. the logic (events sent to the API) is identical to a reference build.
//
// usage: node test/run.js --ext extension --out /path/to/out [--shots]
const { chromium } = require('playwright');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const EXT = path.resolve(arg('ext', '.'));
const OUT = path.resolve(arg('out', fs.mkdtempSync(path.join(os.tmpdir(), 'vault-out-'))));
const SHOTS = process.argv.includes('--shots');
const PORT = 8443;
fs.mkdirSync(OUT, { recursive: true });

const SITES = {
  crimsoune: { host: 'www.crimsouneclub.com', url: '/products/blue-polo-neck-t-shirt-tsh3062-3', file: 'crimsouneclub.html', primarySel: '.buy', fieldSel: '.pin input', shopify: { id: 7001, vendor: 'Crimsoune Club' } },
  snitch: { host: 'www.snitch.com', url: '/products/fresh-picks-oversized-t-shirt', file: 'snitch.html', primarySel: '.add', fieldSel: null },
  souled: { host: 'www.thesouledstore.com', url: '/product/fresh-picks-oversized-t-shirt', file: 'thesouledstore.html', primarySel: '.add', fieldSel: '.pin input' },
  dark: { host: 'www.bearhouse.in', url: '/products/test-tee', file: 'beardark.html', primarySel: '.add', fieldSel: '.field', shopify: { id: 9001, vendor: 'Bear House' } },
};

const META = {
  'Crimsoune Club': { Regular: ['S', 'M', 'L', 'XL'] },
  Snitch: { Regular: ['S', 'M', 'L', 'XL'], Oversized: ['M', 'L'] },
  'Souled Store': { Regular: ['S', 'M', 'L', 'XL'] },
  'Bear House': { Regular: ['S', 'M', 'L'], Oversized: ['M', 'L', 'XL'] },
  Bewakoof: { Regular: ['S', 'M', 'L', 'XL'] },
  'Rare Rabbit': { Regular: ['M', 'L'] },
};

// ---- mock server ----------------------------------------------------------
const events = [];
function makeCert() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-cert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', d + '/k.pem', '-out', d + '/c.pem', '-days', '2', '-subj', '/CN=vault-test'], { stdio: 'ignore' });
  return { key: fs.readFileSync(d + '/k.pem'), cert: fs.readFileSync(d + '/c.pem') };
}
function startServer() {
  const byHost = Object.fromEntries(Object.values(SITES).map((s) => [s.host, s]));
  const srv = https.createServer(makeCert(), (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    const u = new URL(req.url, 'https://x');
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(o)); };
    if (host === 'unity-sizing.onrender.com') {
      if (u.pathname === '/meta') return json(META);
      if (u.pathname === '/get_fit') return json({ recommended_size: 'M', warning: 'Fit note: this cut runs slightly roomier than your reference shirt.' });
      if (u.pathname === '/sync_state' && req.method === 'POST') {
        let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { events.push(JSON.parse(b)); } catch (e) {} json({ ok: true }); }); return;
      }
      return json({ error: 'nope' }, 404);
    }
    const site = byHost[host];
    if (!site) { res.writeHead(404); return res.end('no site'); }
    if (u.pathname.endsWith('.js') && site.shopify && u.pathname.startsWith('/products/')) return json({ id: site.shopify.id, title: 'Test Tee', vendor: site.shopify.vendor, price: 99900 });
    if (u.pathname === '/cart.js') return json({ items: [] });
    if (u.pathname.startsWith('/cart/add')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>cart</h1>'); }
    if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(__dirname, 'mocks', site.file)));
  });
  return new Promise((r) => srv.listen(PORT, () => r(srv)));
}

// ---- helpers --------------------------------------------------------------
const hostMap = ['unity-sizing.onrender.com', ...Object.values(SITES).map((s) => s.host)].map((h) => `MAP ${h} 127.0.0.1:${PORT}`).join(',');

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-prof-'));
  return chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=${hostMap}`, '--ignore-certificate-errors', '--no-sandbox', '--no-proxy-server'],
  });
}

const stripEv = (e) => ({ event: e.event, brand: e.brand, result: e.result, product_id: e.product_id, price: e.price, url: e.url });

async function widgetInfo(page, site) {
  return page.evaluate(({ primarySel, fieldSel }) => {
    const host = document.getElementById('vault-ext-host');
    if (!host) return null;
    const r = host.shadowRoot;
    const g = (el) => (el ? getComputedStyle(el) : null);
    const calc = g(r.querySelector('.calc'));
    const toggle = g(r.querySelector('.toggle'));
    const sel = g(r.querySelector('select'));
    const pb = g(document.querySelector(primarySel));
    const pf = fieldSel ? g(document.querySelector(fieldSel)) : null;
    const pick = (cs, keys) => (cs ? Object.fromEntries(keys.map((k) => [k, cs[k]])) : null);
    return {
      calc: pick(calc, ['backgroundColor', 'color', 'borderTopLeftRadius', 'fontFamily', 'textTransform', 'letterSpacing', 'fontWeight', 'height']),
      toggle: pick(toggle, ['borderTopLeftRadius', 'borderTopColor', 'backgroundColor']),
      select: pick(sel, ['borderTopLeftRadius', 'borderTopColor', 'height']),
      pageBtn: pick(pb, ['backgroundColor', 'color', 'borderTopLeftRadius', 'fontFamily', 'textTransform', 'letterSpacing', 'fontWeight']),
      pageField: pick(pf, ['borderTopLeftRadius', 'borderTopColor', 'height']),
      vars: Object.fromEntries(['--v-primary', '--v-primary-text', '--v-text', '--v-bg', '--v-accent', '--v-muted', '--v-field-line', '--v-line'].map((k) => [k, host.style.getPropertyValue(k)])),
      wrapFont: g(r.querySelector('.wrap')).fontFamily,
      rect: (() => { const b = host.getBoundingClientRect(); return { x: b.x, y: b.y + scrollY, w: b.width, h: b.height }; })(),
    };
  }, { primarySel: site.primarySel, fieldSel: site.fieldSel });
}

async function shot(page, name, info, extra = 0) {
  if (!SHOTS) return;
  const { x, y, w, h } = info.rect;
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true, clip: { x: Math.max(0, x - 24), y: Math.max(0, y - 90), width: Math.min(1440, w + 48), height: h + 230 + extra } });
}

async function drive(page, name) {
  const root = () => page.locator('#vault-ext-host');
  await root().waitFor({ state: 'attached', timeout: 20000 });
  await page.waitForTimeout(2200); // let the delayed re-theme pass run
  const info = await widgetInfo(page, SITES[name]);
  await shot(page, `${name}-closed`, info);
  const h = (sel) => page.locator(`#vault-ext-host >> ${sel}`);
  await h('.toggle').click();
  await h('.brand').selectOption('Bewakoof');
  await h('.fit').selectOption('Regular');
  await h('.sz').selectOption('L');
  await h('.calc').click();
  await h('.size').waitFor({ state: 'visible' });
  await page.waitForTimeout(700);
  const info2 = await widgetInfo(page, SITES[name]);
  await shot(page, `${name}-open`, info2, 80);
  return { info, sizeText: await h('.size').innerText(), note: await h('.note').innerText() };
}

(async () => {
  const srv = await startServer();
  const ctx = await launch();
  const report = { ext: EXT, sites: {}, bracketing: null };
  for (const name of Object.keys(SITES)) {
    const s = SITES[name];
    events.length = 0;
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(`[${name}] pageerror`, e.message));
    await page.goto(`https://${s.host}:${PORT}${s.url}`.replace(`:${PORT}`, ''), { waitUntil: 'load' });
    let res;
    try { res = await drive(page, name); } catch (e) { res = { error: String(e).split('\n')[0] }; }
    // add to cart intent (submit forms navigate away, so do it last)
    if (!res.error) { try { await page.locator(s.primarySel === '.buy' ? '.atc' : s.primarySel).first().click({ timeout: 3000 }); } catch (e) {} await page.waitForTimeout(600); }
    report.sites[name] = { ...res, events: events.map(stripEv) };
    await page.close();
  }

  // bracketing: add to cart twice on a Shopify-style page without using the widget
  {
    const s = SITES.crimsoune; events.length = 0;
    const page = await ctx.newPage();
    await page.goto(`https://${s.host}${s.url}`, { waitUntil: 'load' });
    await page.locator('#vault-ext-host').waitFor({ state: 'attached', timeout: 20000 });
    await page.waitForTimeout(800);
    await page.locator('.atc').click(); await page.waitForTimeout(700);
    await page.goto(`https://${s.host}${s.url}`, { waitUntil: 'load' });
    await page.locator('#vault-ext-host').waitFor({ state: 'attached', timeout: 20000 });
    await page.waitForTimeout(800);
    await page.locator('.atc').click(); await page.waitForTimeout(900);
    const open = await page.evaluate(() => document.getElementById('vault-ext-host').shadowRoot.querySelector('.modal').classList.contains('open'));
    report.bracketing = { modalOpened: open, events: events.map(stripEv) };
    await page.close();
  }
  await ctx.close(); srv.close();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log('wrote', path.join(OUT, 'report.json'));
})().catch((e) => { console.error(e); process.exit(1); });
