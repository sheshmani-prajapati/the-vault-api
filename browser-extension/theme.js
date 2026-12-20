// The Vault - brand theme sniffer.
// Reads the host page's own buttons, inputs and typography and turns them into CSS
// custom properties for the widget, so it looks like part of the product page.
// Matching / API logic lives in content.js and is not touched by anything here.
(() => {
  'use strict';
  if (window.VaultTheme) return;

  // ---- Per-brand layer ----------------------------------------------------
  // Key = hostname with punctuation removed (substring match).
  // KNOWN: fallback values, used only where sniffing finds nothing.
  // FORCE: always wins over sniffing (for themes that colour buttons in JS, etc).
  // `anchor` (in either): CSS selector of the element the widget sits directly above.
  const KNOWN = {
    crimsouneclub: { primary: '#111111', primaryText: '#ffffff', radiusBtn: '0px', radiusField: '4px' },
    snitch: { radiusBtn: '0px', radiusField: '0px' },
    thesouledstore: { primary: '#ed2d2f', primaryText: '#ffffff', radiusBtn: '10px', radiusField: '10px' },
  };
  const FORCE = {};

  // Used when nothing can be read from the page: plain, readable almost anywhere.
  const NEUTRAL = {
    bg: '#ffffff',
    text: '#111111',
    primary: '#111111',
    primaryText: '#ffffff',
    font: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif',
    fontSize: '14px',
    radiusBtn: '4px',
    radiusField: '4px',
    fieldH: 44,
    btnH: 48,
    btnFs: '14px',
    btnFw: '600',
    btnLs: '0',
    btnTt: 'none',
  };

  // ---- Colour helpers -----------------------------------------------------
  let cv = null;
  function parseColor(input) {
    if (!input) return null;
    const s = String(input).trim().toLowerCase();
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = s.match(/^#([0-9a-f]{3,8})$/);
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
      if (h.length === 6 || h.length === 8) {
        return {
          r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
          a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
        };
      }
    }
    const alpha = (v) => (v == null ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: alpha(m[4]) };
    m = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
    if (m) return { r: +m[1] * 255, g: +m[2] * 255, b: +m[3] * 255, a: alpha(m[4]) };
    // Any other colour space (lab, oklch, ...): let the browser convert it.
    try {
      cv = cv || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      cv.clearRect(0, 0, 1, 1);
      cv.fillStyle = '#010203';
      cv.fillStyle = s;
      if (cv.fillStyle === '#010203') return null;
      cv.fillRect(0, 0, 1, 1);
      const d = cv.getImageData(0, 0, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch (e) {
      return null;
    }
  }

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const over = (fg, bg) => {
    const a = fg.a == null ? 1 : fg.a;
    return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
  };
  const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: 1 });
  const hex = (c) =>
    '#' + [c.r, c.g, c.b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const contrast = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const WHITE = { r: 255, g: 255, b: 255, a: 1 };
  const BLACK = { r: 0, g: 0, b: 0, a: 1 };
  const readableOn = (bg) => (contrast(WHITE, bg) >= contrast(BLACK, bg) ? WHITE : BLACK);

  // Nudge a colour toward black or white until it reaches `min` contrast on `bg`.
  function ensureContrast(c, bg, min) {
    if (contrast(c, bg) >= min) return c;
    const target = readableOn(bg);
    for (let t = 0.1; t <= 1.0001; t += 0.1) {
      const m = mix(c, target, t);
      if (contrast(m, bg) >= min) return m;
    }
    return target;
  }

  // ---- DOM helpers --------------------------------------------------------
  function effectiveBg(el) {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = parseColor(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 0.99) break;
      }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  const px = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };

  const BTN_SEL = 'button, input[type="submit"], a[role="button"], a.btn, a[class*="button"], a[class*="btn"]';
  const BUY_RE = /add to|buy|cart|bag|checkout|order now/i;

  function collectButtons(atc) {
    if (!atc) return [];
    let scope = atc;
    for (let i = 0; i < 4 && scope.parentElement; i++) {
      scope = scope.parentElement;
      if (scope.querySelectorAll(BTN_SEL).length >= 2) break;
    }
    const list = [...scope.querySelectorAll(BTN_SEL)].filter(
      (b) => visible(b) && (b === atc || BUY_RE.test((b.innerText || b.value || '').trim()))
    );
    if (!list.includes(atc)) list.unshift(atc);
    return list.slice(0, 6);
  }

  function describeButton(el, bg) {
    const cs = getComputedStyle(el);
    const fill = parseColor(cs.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 };
    const fg = parseColor(cs.color) || BLACK;
    const bw = px(cs.borderTopWidth);
    const bc = parseColor(cs.borderTopColor) || { r: 0, g: 0, b: 0, a: 0 };
    const hasBorder = bw > 0 && cs.borderTopStyle !== 'none' && bc.a > 0.1;
    const fillOpaque = over(fill, bg);
    return {
      el,
      solid: fill.a > 0.6 && contrast(fillOpaque, bg) > 1.4,
      fill: fillOpaque,
      fg: over(fg, fillOpaque),
      border: hasBorder ? over(bc, bg) : null,
      radius: px(cs.borderTopLeftRadius),
      font: cs.fontFamily,
      fs: px(cs.fontSize),
      fw: cs.fontWeight,
      ls: cs.letterSpacing === 'normal' ? '0' : cs.letterSpacing,
      tt: cs.textTransform,
      h: el.getBoundingClientRect().height,
    };
  }

  function sniffField(atc, host, bg) {
    const SEL = 'input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input:not([type]), select, textarea';
    const ok = (f) => {
      if (host && host.contains(f)) return false;
      if (!visible(f)) return false;
      const r = f.getBoundingClientRect();
      return r.width >= 100 && r.height >= 30 && !f.closest('header, nav, footer, [role="search"], [role="dialog"]');
    };
    let scope = atc || document.body;
    for (let i = 0; i < 6 && scope.parentElement && scope !== document.body; i++) {
      scope = scope.parentElement;
      const f = [...scope.querySelectorAll(SEL)].find(ok);
      if (f) return f;
    }
    return [...document.querySelectorAll(SEL)].find(ok) || null;
  }

  function brandKey() {
    const h = location.hostname.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hit = (obj) => Object.keys(obj).find((k) => h.includes(k));
    return { known: hit(KNOWN), force: hit(FORCE) };
  }

  // ---- Sniff --------------------------------------------------------------
  // Returns a flat map of CSS custom properties ("--v-...": value).
  function sniff(opts) {
    const atc = opts && opts.atc;
    const host = opts && opts.host;
    const keys = brandKey();
    const known = (keys.known && KNOWN[keys.known]) || {};
    const force = (keys.force && FORCE[keys.force]) || {};

    const ctx = (host && host.parentElement) || (atc && atc.parentElement) || document.body;
    const bg = effectiveBg(ctx);
    const ctxCs = getComputedStyle(ctx);
    const s = {}; // what the page told us

    s.bg = hex(bg);
    let text = parseColor(ctxCs.color);
    text = text ? over(text, bg) : null;
    if (text) s.text = hex(contrast(text, bg) >= 4.5 ? text : readableOn(bg));
    s.font = ctxCs.fontFamily;
    if (px(ctxCs.fontSize)) s.fontSize = clamp(px(ctxCs.fontSize), 13, 16) + 'px';

    const h1 = document.querySelector('h1');
    if (h1) s.headingFont = getComputedStyle(h1).fontFamily;

    // Buttons: the solid one is the brand's primary call to action.
    const infos = collectButtons(atc).map((b) => describeButton(b, bg));
    const primary = infos.find((i) => i.solid && i.el === atc) || infos.find((i) => i.solid);
    const src = primary || infos[0];
    if (primary) {
      s.primary = hex(primary.fill);
      // Brands pick their own button text colour; keep it unless it is clearly hard to read.
      s.primaryText = hex(contrast(primary.fg, primary.fill) >= 3 ? primary.fg : readableOn(primary.fill));
    } else if (src) {
      // Outline-only buttons: borrow their ink colour as the fill.
      const ink = src.border || src.fg;
      s.primary = hex(ink);
      s.primaryText = hex(readableOn(ink));
    }
    if (src) {
      s.radiusBtn = src.radius + 'px';
      s.btnFont = src.font;
      s.btnFs = clamp(src.fs || 14, 12, 17) + 'px';
      s.btnFw = String(src.fw);
      s.btnLs = src.ls;
      s.btnTt = src.tt === 'uppercase' ? 'uppercase' : 'none';
      s.btnH = clamp(Math.round(src.h || 48), 40, 56);
    }
    const outline = infos.find((i) => !i.solid && i.border);
    if (outline) s.outline = hex(outline.border);

    // Form fields: borders, corners and fill the page already uses.
    const field = sniffField(atc, host, bg);
    if (field) {
      const cs = getComputedStyle(field);
      const bw = px(cs.borderTopWidth);
      const bc = parseColor(cs.borderTopColor);
      if (bw > 0 && cs.borderTopStyle !== 'none' && bc && bc.a > 0.1) s.fieldLine = hex(over(bc, bg));
      const fb = parseColor(cs.backgroundColor);
      if (fb && fb.a > 0.6) s.fieldBg = hex(over(fb, bg));
      s.radiusField = clamp(px(cs.borderTopLeftRadius), 0, 24) + 'px';
      s.fieldH = clamp(Math.round(field.getBoundingClientRect().height), 40, 56);
    }

    return finalize(Object.assign({}, NEUTRAL, known, definedOnly(s, known), force), bg);
  }

  // Sniffed values beat KNOWN; KNOWN only fills what the page didn't give us.
  function definedOnly(s, known) {
    const out = {};
    Object.keys(s).forEach((k) => { if (s[k] != null && s[k] !== '') out[k] = s[k]; });
    // A sniffed primary with no sniffed text must not pair with a KNOWN text colour.
    if (out.primary && !out.primaryText && known.primaryText) delete out.primary;
    return out;
  }

  // ---- Derive the remaining tokens and emit CSS variables ----------------
  function finalize(t, bgFallback) {
    const bg = parseColor(t.bg) || bgFallback || WHITE;
    const text = parseColor(t.text) || BLACK;
    const primary = parseColor(t.primary) || BLACK;
    const primaryText = parseColor(t.primaryText) || readableOn(primary);
    const darkPage = lum(bg) < 0.25;

    const muted = ensureContrast(mix(text, bg, 0.42), bg, 4.5);
    const line = t.line ? parseColor(t.line) : mix(text, bg, 0.84);
    const fieldLine = t.fieldLine ? parseColor(t.fieldLine) : t.outline ? parseColor(t.outline) : mix(text, bg, 0.7);
    const fieldBg = t.fieldBg ? parseColor(t.fieldBg) : bg;
    const surface = mix(bg, text, 0.035);
    const hover = lum(primary) < 0.5 ? mix(primary, WHITE, 0.18) : mix(primary, BLACK, 0.12);
    // Accent is only ever used for text/links on the page background.
    const accent = ensureContrast(t.accent ? parseColor(t.accent) : primary, bg, 4.5);
    const error = ensureContrast(darkPage ? { r: 255, g: 138, b: 128, a: 1 } : { r: 180, g: 35, b: 24, a: 1 }, bg, 4.5);

    const upper = t.btnTt === 'uppercase';
    const titleLs = upper && (t.btnLs === '0' || t.btnLs === '0px') ? '0.06em' : t.btnLs;
    const chevron = `url("data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23${hex(text).slice(1)}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`;
    const rf = t.radiusField;
    const cardRadius = Math.min(px(rf), 12) + 'px';

    return {
      '--v-bg': hex(bg),
      '--v-text': hex(text),
      '--v-muted': hex(muted),
      '--v-line': hex(line),
      '--v-surface': hex(surface),
      '--v-field-bg': hex(fieldBg),
      '--v-field-line': hex(fieldLine),
      '--v-primary': hex(primary),
      '--v-primary-text': hex(primaryText),
      '--v-primary-hover': hex(hover),
      '--v-accent': hex(accent),
      '--v-error': hex(error),
      '--v-font': t.font,
      '--v-heading-font': t.headingFont || t.font,
      '--v-btn-font': t.btnFont || t.font,
      '--v-fs': t.fontSize,
      '--v-btn-fs': t.btnFs,
      '--v-btn-fw': t.btnFw,
      '--v-btn-ls': t.btnLs,
      '--v-btn-tt': t.btnTt,
      '--v-title-tt': upper ? 'uppercase' : 'none',
      '--v-title-ls': upper ? titleLs : '0',
      '--v-title-fs': upper ? '12px' : '14px',
      '--v-r-btn': t.radiusBtn,
      '--v-r-field': rf,
      '--v-r-card': cardRadius,
      '--v-field-h': t.fieldH + 'px',
      '--v-btn-h': t.btnH + 'px',
      '--v-chevron': chevron,
    };
  }

  function apply(host, vars) {
    Object.keys(vars).forEach((k) => host.style.setProperty(k, vars[k]));
  }

  function anchorSelector() {
    const k = brandKey();
    return (k.force && FORCE[k.force].anchor) || (k.known && KNOWN[k.known].anchor) || null;
  }

  window.VaultTheme = { sniff, apply, anchorSelector, _parseColor: parseColor, _contrast: contrast };
})();
