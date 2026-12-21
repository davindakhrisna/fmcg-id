# Cloud services

Open FMCG uses Cloudflare Workers and Cloudflare D1 for its optional serverless mirror. It does not use Neon PostgreSQL or any other external database.

## Services used

- **Cloudflare Workers**: one Worker named `open-fmcg` serves:
  - sync API under `/api/*`
  - OAuth 2.1 endpoints under `/oauth/*` and `/.well-known/*`
  - MCP Streamable HTTP at `/mcp` (snapshot reads plus SKU watchlist management)
  - status endpoint at `/api/status`
- **Cloudflare D1**: SQLite-compatible database bound as `DB`, accessed through Drizzle ORM (`drizzle-orm/d1`).
- **Cloudflare Cron Triggers**: daily cleanup at `0 3 * * *`, implemented by the Worker `scheduled` handler.

No R2, KV, Queues, Durable Objects, Pages, or Workers AI bindings are used.

## D1 schema

`worker/migrations/0001_init.sql` creates:

- `sync_meta`: active generation, sync timestamps, counts, model metadata
- `sync_sessions`: in-progress chunked uploads
- `series`, `observations`, `forecasts`: compact read-only cloud snapshot
- `sku_watchlist`: synced SKU watchlist items managed from the desktop app or MCP
- `oauth_clients`, `oauth_codes`, `oauth_tokens`: dynamic client registration and OAuth state
- `rate_limits`: login and registration throttling

The Worker reads only the active generation. A committed sync atomically swaps the pointer and stale generations are cleaned up by the scheduled task.

## Snapshot contract

The desktop app pushes a compact snapshot, not the full DuckDB database:

- latest 365 daily observations per series
- full monthly and quarterly history
- latest forecasts
- limits: 300 series, 15,000 observations, 4,000 forecast points

MCP tools: `list_series`, `get_series`, `get_forecast`, `get_sync_status`, `get_sku_watchlist`, `add_sku_watchlist_item`, `remove_sku_watchlist_item`, and `reset_sku_watchlist`. Read tools inspect the snapshot; SKU tools update the synced watchlist without touching local DuckDB or triggering ingestion. MCP OAuth uses dynamic client registration, PKCE S256, short-lived access tokens, rotating refresh tokens, and a 30-day session family.

Upload protocol:

1. `POST /api/sync/start` with series metadata and counts
2. `POST /api/sync/chunk` in chunks of up to 500 observations or 200 forecasts
3. `POST /api/sync/commit`
4. `POST /api/sync/abort` on failure

Requests require `Authorization: Bearer <SYNC_TOKEN>`. Re-committing an upload is rejected; a new start supersedes an unfinished upload without exposing partial data.

## Setup from the desktop app

For the full step-by-step walkthrough including ChatGPT connector setup, see [GUIDE.md](GUIDE.md).

Open **Settings** and use the **Serverless service** panel.

Required:

- Cloudflare API token with:
  - `Workers Scripts:Edit`
  - `D1:Edit`
  - `Account Settings:Read` (needed to detect Account ID automatically; otherwise enter Account ID manually)
- Optional `Account ID` if the token has access to multiple accounts
- Optional `workers.dev subdomain`

When submitted, the native Rust backend:

1. Verifies the token and resolves the account.
2. Finds or creates a D1 database named `<worker-name>-<desktop-id suffix>`.
3. Applies the D1 migration.
4. Ensures the `workers.dev` subdomain.
5. Uploads the bundled Worker with D1 and `PUBLIC_BASE_URL` bindings.
6. Stores `SYNC_TOKEN` and `OWNER_PASSWORD` as Worker secrets.
7. Sets the daily cleanup cron and enables the `workers.dev` route.
8. Saves sync metadata to local `config.json` with mode `0600` (Unix). `SYNC_TOKEN`, `OWNER_PASSWORD`, and the BPS API key are stored in the OS credential vault (Windows Credential Manager, macOS Keychain, Linux Secret Service). When Linux Secret Service is unavailable, they fall back to `secrets.json` with mode `0600` (Unix).
9. Pushes the current snapshot with retry/backoff.

The Cloudflare API token is kept only in process memory during the session. It is not written to disk. After restart, `Deploy ulang Worker` requires entering the token again.

## Local development

Local development uses Wrangler's local D1 and Worker runtime:

```bash
cd worker
npm ci
npm run db:migrate:local
npx wrangler dev --ip 127.0.0.1 --port 8787 --local
```

`worker/.dev.vars` is created by the dev runner and holds `SYNC_TOKEN`, `OWNER_PASSWORD`, and `ALLOWED_ORIGINS`. It is ignored by git.

Push a compact local snapshot:

```bash
cd sidecar
uv run open-fmcg-snapshot --out ../.cache/cloud-snapshot.json
cd ..
node scripts/push-snapshot.mjs http://127.0.0.1:8787 "$SYNC_TOKEN" .cache/cloud-snapshot.json
```

Run the local Worker E2E suite:

```bash
cd worker
npm test
```

The suite uses port 8791, an isolated `.wrangler/e2e-state` D1 database, and kills its process group during cleanup.

## OAuth and MCP

- MCP endpoint: `https://<worker>.<subdomain>.workers.dev/mcp`
- Protected resource metadata: `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`
- Authorization server metadata: `/.well-known/oauth-authorization-server`
- Flow: dynamic client registration, owner-password consent page, authorization code with PKCE S256, short-lived access token, rotating refresh token within a 30-day session family, revocation
- Supported MCP protocol versions: `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`
- Tools: `list_series`, `get_series`, `get_forecast`, `get_sync_status`

Browser access to `/mcp` is restricted by `ALLOWED_ORIGINS`; same-origin and requests without an `Origin` header are allowed. Login rate limiting locks repeated failed owner-password attempts per IP.

## Required secrets summary

| Secret | Where used | Notes |
| --- | --- | --- |
| Cloudflare API token | Desktop Settings / CI deployment | Not stored on disk by the desktop app |
| `SYNC_TOKEN` | Worker secret and OS credential vault | Generated by the app or `worker/.dev.vars`; Linux fallback is `secrets.json` mode `0600` |
| `OWNER_PASSWORD` | Worker secret and OS credential vault | Generated by the app; shown in Settings; same fallback as `SYNC_TOKEN` |
| BPS API key | OS credential vault only | Not sent to Cloudflare; Linux fallback is `secrets.json` mode `0600` |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | Release CI | Optional installer signing |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Release CI | Optional macOS signing and notarization |

Marketplace/affiliate credentials are not configured automatically. SKU scraping uses public product URLs with JSON-LD or price metadata and requires no key.

## Production checklist

- Rotate any API token shared in chat or logs.
- Verify the Worker responds on `/` and `/api/status`.
- Run an OAuth login and confirm `list_series` returns the expected snapshot counts.
- Confirm the daily cron cleanup runs.
- Keep `worker/.dev.vars`, local `config.json`, and `secrets.json` out of git.
