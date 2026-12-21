# Cloudflare, D1, MCP, and ChatGPT guide

This guide matches the in-app **Guide** page. It covers Cloudflare token setup, deploying the Worker and D1 database, pushing a snapshot, and connecting the MCP server to ChatGPT.

## How the pieces fit

1. **Local data**: DuckDB on this device is the source of truth. Ingestion, TimesFM forecasts, and CSV exports run locally.
2. **Cloud mirror**: the desktop app pushes a compact snapshot to Cloudflare Worker and D1. The Worker serves OAuth, MCP (snapshot reads plus SKU watchlist management), and sync status.
3. **ChatGPT**: connects to the public MCP URL through OAuth, reads the cloud mirror, and can manage the SKU watchlist that the desktop app pulls on next launch or sync.

> [!IMPORTANT]
> A URL such as `http://127.0.0.1:8787/mcp` is the local development Worker. ChatGPT cannot reach localhost. A remote Worker exists only after Cloudflare setup succeeds and the URL becomes `https://<worker-name>.<subdomain>.workers.dev/mcp`.

## Step 1: create a Cloudflare API token

1. Open `https://dash.cloudflare.com/profile/api-tokens`.
2. Click **Create Token**, then choose **Create Custom Token** or the **Edit Cloudflare Workers** template.
3. Name the token, for example `open-fmcg-setup`.
4. Add permission **Account > Workers Scripts > Edit**.
5. Add permission **Account > D1 > Edit**.
6. Add permission **Account > Account Settings > Read** so the app can detect the Account ID automatically.
7. Under **Account Resources**, choose **Include** and the Cloudflare account you use.
8. Click **Continue to summary**, then **Create Token**. Copy the token while it is shown because it cannot be viewed again.

| Scope | Permission |
| --- | --- |
| Account | Workers Scripts: Edit |
| Account | D1: Edit |
| Account | Account Settings: Read |

### Account ID and subdomain

Account ID is available on the Workers & Pages page or in the Cloudflare dashboard URL. Fill **Account ID** when the token can access multiple accounts or when automatic detection is unavailable. The **workers.dev subdomain** field is optional. If the account already has a subdomain, the app uses it. If none exists, the app tries to register `open-fmcg-xxxx`.

> [!WARNING]
> The token is stored only in process memory and is never written to `config.json`. After a restart, **Redeploy Worker** asks for the token again. Never commit tokens or local config files, and rotate any token shared in chat or screenshots.

## Step 2: deploy the Worker from Settings

1. Open **Settings** and find **Serverless service**.
2. Paste the Cloudflare API token. Fill Account ID if needed and subdomain if you want a specific one.
3. Click **Deploy Worker to Cloudflare**.
4. The app verifies the token, creates or reuses D1, runs migrations, uploads the Worker, stores `SYNC_TOKEN` and `OWNER_PASSWORD`, sets the daily cron, and enables `workers.dev`.
5. When finished, the panel shows Worker name, Account ID, D1 database, subdomain, MCP URL, OAuth URL, and Owner password.
6. The app pushes the local snapshot automatically. The top bar status refers to the remote Worker while the MCP URL starts with `https://`.

> [!NOTE]
> `scripts/dev.sh` exports the local Worker URL for the development session. To use the remote Worker saved in config after a restart, run the installed desktop app, or run `npm run tauri dev` from `desktop` without `scripts/dev.sh`.

## Step 3: push snapshot data

1. Open the **Data** page in the app and run PIHPS, Google Trends, Yahoo Finance, or IDNFinancials, or import a CSV file.
2. Click **Push snapshot** in Settings whenever local data changes.
3. Check series, observation, and forecast counts in **Snapshot & sync**.

The cloud snapshot is read-only and capped at 300 series, 15,000 observations, and 4,000 forecast points. Daily series keep the latest 365 observations; monthly and quarterly history is kept in full.

## Step 4: connect MCP to ChatGPT

1. Copy the **MCP URL** from Settings. Confirm it starts with `https://` and ends with `/mcp`.
2. Open ChatGPT, then **Settings > Connectors** or **Apps > Advanced settings > Add custom connector**. Menu labels may differ by ChatGPT version.
3. Paste the MCP URL as the server URL. If authentication is requested, choose **OAuth** or **Discover**.
4. The browser opens the Open FMCG Worker login page.
5. Enter the **Owner password** shown in Settings and approve access. The OAuth page follows your browser language (Indonesian or English) and includes an ID/EN switch.
6. Enable the connector, then test by asking ChatGPT to call `get_sync_status` and `list_series`.

Available MCP tools:

- `list_series`
- `get_series`
- `get_forecast`
- `get_sync_status`
- `get_sku_watchlist`
- `add_sku_watchlist_item`
- `remove_sku_watchlist_item`
- `reset_sku_watchlist`

Read tools inspect the cloud snapshot. SKU watchlist write tools update the cloud list; the desktop app merges remote additions on startup/sync and pushes its latest watchlist with the next snapshot. ChatGPT cannot run local ingestion or change the local DuckDB database. MCP OAuth uses dynamic client registration, PKCE S256, short-lived access tokens, rotating refresh tokens, and a 30-day session family.

## Step 5: update the app and migrate data

1. Open **Settings > App update** and click **Check update**.
2. If a newer release exists, download the installer from the GitHub release page or the available download button.
3. Install the new version over the old version. The database and config in the app data directory are preserved.
4. On first launch of the new version, local data migration runs automatically and existing data remains available.

## Step 6: manage the SKU watchlist

In **Data > SKU Watchlist**, add public product page URLs that expose JSON-LD `Product` or product price metadata (`product:price:amount` / `og:price:amount`). Pick `makanan & minuman`, `kecantikan`, `kesehatan`, or `ibu & bayi`. All four categories are seeded by default and every entry can be removed. Click **Fetch SKU prices** to scrape current prices into lens C.

## Step 7: clean cache and storage

**Settings > Cache and storage** shows sizes for DuckDB, model, logs, snapshots, temporary files, and corrupt database backups.

- **Clean cache and logs** removes safe files without touching the database or config.
- **Remove model** frees about 509 MB and the model can be downloaded again.
- **Compact database** runs `VACUUM`.

## Troubleshooting

- **MCP URL starts with `http://127.0.0.1`**: Cloudflare provisioning has not succeeded or the dev runner exported the local Worker URL. Complete Settings setup and restart without local override.
- **`Account Settings: Read` missing**: automatic Account ID detection fails. Add the permission or enter Account ID manually.
- **401 from `/mcp`**: reconnect OAuth in ChatGPT and use the current Owner password.
- **Connected but ChatGPT sees nothing**: check `/api/status` via the remote Worker, push a snapshot, and call `get_sync_status` through the connector.
- **Snapshot push fails right after deploy**: wait for `workers.dev` DNS, then click **Push snapshot** again.
