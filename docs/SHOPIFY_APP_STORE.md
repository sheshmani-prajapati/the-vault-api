# Shopify App Store: how The Vault ships

## What deploys where

| Change in GitHub | Deploys to | How |
|---|---|---|
| `api.py`, `scan.py`, `shopify_app.py`, `vault_tshirt_database.csv` | Render "Unity Sizing" | Auto-deploy on every commit to `main` (already on) |
| `extensions/**`, `shopify.app.production.toml` | Every store that installed the app | GitHub Action runs `shopify app deploy` on push to `main` |

Merging to `main` is the release. Shoppers on installed stores get the new widget on their next page load.

## One-time setup (cannot be done from code)

1. **Partner / Dev Dashboard app.** Open the app, set distribution to **Public**. This choice is permanent per app, so if the current "the-vault" app is already Custom, create a new app.
2. **Link the config.** On a machine with Shopify CLI, in this repo: `shopify app config link`, choose the app, name the config `production`. Commit the updated `shopify.app.production.toml` (real `client_id`).
3. **Copy your full local extension folder into `extensions/`**, including `blocks/vault_bracketing.liquid`, `assets/`, `locales/`. The CI guard refuses to deploy without the bracketing block, because releasing a version without it removes it from every store.
4. **GitHub secret.** Create a service account with *App development* permission (Dev Dashboard > app > Settings). Add its token to the repo as `SHOPIFY_SERVICE_ACCOUNT_TOKEN`.
5. **Render env vars** on "Unity Sizing": `SHOPIFY_API_KEY` (Client ID) and `SHOPIFY_API_SECRET` (Client secret).
6. **Merge, then run the workflow once** (Actions > Deploy Shopify app > Run workflow).
7. **Listing.** Name, icon, screenshots, description, pricing (free is fine), privacy policy URL, support email, test instructions, screencast. Submit for review.

## Known limits of this version

- **Refund tracking is not in the app.** `/webhook/shopify_refund` needs the `read_orders` scope plus Shopify's protected customer data approval. It keeps working on your own store only.
- **`shop/redact` is approximate for `tracking_events`**, which has no store column. It matches on the page URL, so events from custom-domain storefronts are not removed. Adding a store column to `tracking_events` would fix this.
- **Brands:** sizes match against the product's vendor name. A merchant whose vendor is not in the master sheet gets "No match".
- Online Store 2.0 themes only (app blocks).
