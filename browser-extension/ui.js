// The Vault - widget markup and styles.
// Every colour, font, radius and size comes from a --v-* custom property that
// theme.js sets on the host element, so the widget takes on the brand's look.
(() => {
  'use strict';
  if (window.VaultUI) return;

  // Set to false to hide the small attribution line.
  const SHOW_POWERED_BY = true;

  const CSS = `
    :host { all: initial; display:block; margin:16px 0; font-family:var(--v-font, system-ui, sans-serif); color:var(--v-text, #111); }
    [hidden] { display:none !important; }
    *, *::before, *::after { box-sizing:border-box; }
    .wrap { background:var(--v-surface, #fafafa); border:1px solid var(--v-line, #e5e5e5); border-radius:var(--v-r-card, 4px); padding:16px; color:var(--v-text, #111); font-family:var(--v-font, system-ui, sans-serif); font-size:var(--v-fs, 14px); line-height:1.45; text-align:left; }
    .title { margin:0 0 12px; font-size:var(--v-title-fs, 12px); font-weight:600; text-transform:var(--v-title-tt, none); letter-spacing:var(--v-title-ls, 0); color:var(--v-text, #111); }
    button, select { font-family:inherit; font-size:inherit; }
    .toggle { appearance:none; -webkit-appearance:none; width:100%; min-height:var(--v-field-h, 44px); display:flex; align-items:center; justify-content:space-between; gap:12px; margin:0; padding:8px 14px; background:var(--v-field-bg, #fff); color:var(--v-text, #111); border:1px solid var(--v-field-line, #ccc); border-radius:var(--v-r-field, 4px); text-align:left; cursor:pointer; transition:border-color .15s ease; }
    .toggle:hover { border-color:var(--v-text, #111); }
    .toggle:focus-visible, .calc:focus-visible, select:focus-visible { outline:2px solid var(--v-accent, #111); outline-offset:2px; }
    .cta { display:inline-flex; align-items:center; gap:6px; flex:none; color:var(--v-accent, #111); font-weight:600; white-space:nowrap; }
    .chev { width:14px; height:14px; transition:transform .2s ease; }
    .toggle[aria-expanded="true"] .chev { transform:rotate(180deg); }
    .modal { max-height:0; overflow:hidden; transition:max-height .35s ease-out; }
    .modal.open { max-height:720px; margin-top:14px; padding-top:14px; border-top:1px solid var(--v-line, #e5e5e5); }
    label { display:block; margin:0 0 6px; font-size:12px; color:var(--v-muted, #666); }
    select { appearance:none; -webkit-appearance:none; width:100%; height:var(--v-field-h, 44px); margin:0 0 12px; padding:0 40px 0 14px; background-color:var(--v-field-bg, #fff); background-image:var(--v-chevron); background-repeat:no-repeat; background-position:right 14px center; background-size:16px; color:var(--v-text, #111); border:1px solid var(--v-field-line, #ccc); border-radius:var(--v-r-field, 4px); cursor:pointer; }
    select:focus { border-color:var(--v-text, #111); }
    .calc { appearance:none; -webkit-appearance:none; width:100%; height:var(--v-btn-h, 48px); margin:4px 0 0; padding:0 16px; background:var(--v-primary, #111); color:var(--v-primary-text, #fff); border:1px solid var(--v-primary, #111); border-radius:var(--v-r-btn, 4px); font-family:var(--v-btn-font, inherit); font-size:var(--v-btn-fs, 14px); font-weight:var(--v-btn-fw, 600); letter-spacing:var(--v-btn-ls, 0); text-transform:var(--v-btn-tt, none); cursor:pointer; transition:background-color .15s ease, border-color .15s ease; }
    .calc:hover { background:var(--v-primary-hover, #333); border-color:var(--v-primary-hover, #333); }
    .calc:disabled { opacity:.65; cursor:default; }
    .result { margin-top:12px; padding:14px; background:var(--v-bg, #fff); border:1px solid var(--v-line, #e5e5e5); border-radius:var(--v-r-field, 4px); text-align:center; }
    .result.err { border-color:var(--v-error, #b42318); }
    .kicker { margin:0; font-size:12px; color:var(--v-muted, #666); text-transform:var(--v-title-tt, none); letter-spacing:var(--v-title-ls, 0); }
    .size { margin:4px 0; font-family:var(--v-heading-font, inherit); font-size:28px; font-weight:700; line-height:1.1; color:var(--v-text, #111); }
    .note { margin:10px 0 0; padding-top:10px; border-top:1px solid var(--v-line, #e5e5e5); font-size:12px; line-height:1.5; color:var(--v-muted, #666); text-align:left; }
    .errmsg { margin:0; font-size:13px; color:var(--v-error, #b42318); }
    .foot { margin:12px 0 0; font-size:11px; letter-spacing:.02em; color:var(--v-muted, #666); text-align:right; }
    @media (prefers-reduced-motion: reduce) { .modal, .chev, .toggle, .calc { transition:none; } }
  `;

  const HTML = `
    <div class="wrap">
      <p class="title">Don't know your size?</p>
      <button class="toggle" type="button" aria-expanded="false">
        <span>Match size with a shirt you own</span>
        <span class="cta">Try The Vault
          <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
        </span>
      </button>
      <div class="modal">
        <label for="v-brand">Brand you currently wear</label><select id="v-brand" class="brand"><option value="">Select brand...</option></select>
        <label for="v-fit">Fit style</label><select id="v-fit" class="fit"><option value="">Select fit...</option></select>
        <label for="v-size">Size</label><select id="v-size" class="sz"><option value="">Select size...</option></select>
        <button class="calc" type="button">Find my size</button>
        <div class="result" hidden aria-live="polite">
          <div class="ok">
            <p class="kicker">Recommended size</p>
            <p class="size">--</p>
            <p class="note" hidden></p>
          </div>
          <p class="errmsg" hidden></p>
        </div>
      </div>
      ${SHOW_POWERED_BY ? '<p class="foot">Powered by The Vault</p>' : ''}
    </div>
  `;

  window.VaultUI = { CSS, HTML };
})();
