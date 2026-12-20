# The Vault - Size Match (Chrome extension)

Adds the Vault size-match widget above the Add to Cart button on product pages of brands the Vault knows.
Works on Chrome, Edge, Brave and Arc (any Chromium browser).

## Install (unpacked, for you and pilot brands)

1. Unzip `vault-extension.zip` to a folder you will keep (Chrome reads it from there).
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped `vault-extension` folder.
4. Open a product page of a known brand (for example a Snitch or Bear House T-shirt).
   The "Don't know your size?" box appears above Add to Cart.

After editing any file, click the refresh icon on the extension card and reload the product page.

## How it works

- `content.js` detects a product page (Shopify `/products/<handle>.js`, then JSON-LD, then OG tags).
- It reads the brand and only shows the widget if the brand matches one in the API's `/meta` list.
  On any other site it stays invisible and sends nothing to your API.
- `background.js` makes all API calls to `https://unity-sizing.onrender.com` (change `API_BASE` there and
  in `manifest.json` > `host_permissions` if the URL changes). The brand list is cached for 6 hours.
- Events sent to `/sync_state`: widget_rendered, widget_opened, size_calculated, add_to_cart_intent,
  bracketing_intercepted. The page URL is sent without its query string.

## Settings you may want to change (top of `content.js`)

- `INTERCEPT_BRACKETING` - true blocks a second add-to-cart of the same product until the shopper uses the widget.
- `DOMAIN_HINTS` - maps a website's domain to a brand name in `/meta`, for stores whose vendor text doesn't match.

## Before publishing to the Chrome Web Store

- The extension runs on all https sites (it has to look for product pages), which triggers a longer review.
  Narrow `matches` in `manifest.json` to your pilot brands' domains to speed it up.
- You will need a privacy policy: the extension stores a random anonymous ID and sends product and page data
  (without query strings) to your API.
- The Render free tier sleeps after 15 minutes idle, so the first widget on a cold start can take about a minute.

## Brand theming (v1.1.0)

The widget copies the look of the page it sits on, so it reads as part of the brand's product page.

- `theme.js` reads the page's own Add to Cart / Buy buttons, form fields and fonts (computed styles) and
  produces `--v-*` CSS variables: colours, corner radius, font, uppercase/letter-spacing, button and field heights.
  Page background is read too, so dark pages work. Text colours are checked for contrast.
- `ui.js` holds the widget markup and styles. Everything visual comes from the variables.
- `KNOWN` (fallback) and `FORCE` (always wins) at the top of `theme.js` are per-brand overrides keyed by domain.
  `anchor` in either one sets a CSS selector the widget should sit directly above.
- The theme is re-read when fonts finish loading and when the page changes class/style (variant swaps etc).
- A small "Powered by The Vault" line stays visible. Set `SHOW_POWERED_BY` in `ui.js` to hide it.
- Matching, API calls and event tracking (`content.js`, `background.js`) are unchanged.

## Tests

`node test/run.js --ext . --out /tmp/out --shots` loads the extension in Chromium against mock
Crimsoune Club, Snitch, Souled Store and a dark page, with a local mock of the Vault API.
