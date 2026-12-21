# Open FMCG Feature Map

Personal, single-user FMCG Indonesia analytics app: local desktop data hub + local TimesFM forecasting sidecar + Cloudflare Worker MCP mirror for ChatGPT with SKU watchlist management.

## Runtime

```text
Desktop (Tauri v2 + Svelte 5 + ECharts 6)
  ├─ Rust backend ── reads DuckDB (read-only) ── app data open-fmcg.duckdb
  │      ├─ run_forecast ── uv run open-fmcg-forecast ── TimesFM 3.0 ONNX (CPU, on-demand)
  │      ├─ push_snapshot ── compact snapshot ── HTTPS chunked upload ── Worker
  │      ├─ get_cloud_status ── GET /api/status
  │      └─ save_export ── CSV/JSON export to Downloads
  └─ Browser preview mode (vite dev) ── /dashboard.json + Vite /api proxy

Cloudflare Worker (Hono, D1 + Drizzle, free-tier sized)
  ├─ /api/sync/*       chunked snapshot uploads (Bearer SYNC_TOKEN)
  ├─ /oauth/*          single-user OAuth 2.1: DCR, PKCE S256, refresh families, revoke
  ├─ /mcp              MCP Streamable HTTP (snapshot reads + SKU watchlist management)
  └─ scheduled()       daily cleanup of expired sessions/tokens/codes/stale generations

Python sidecar (sidecar/, uv)
  ├─ open-fmcg-forecast     ONNX quantile forecasts into DuckDB
  ├─ open-fmcg-seed         deterministic 3-lens sample dataset (development only)
  ├─ open-fmcg-init         schema creation + real seed snapshot import
  ├─ open-fmcg-snapshot     compact cloud snapshot / full dashboard JSON
  ├─ open-fmcg-ingest       PIHPS, Google Trends, Yahoo Finance, IDNFinancials financials, CSV import, SKU watchlist
  ├─ open-fmcg-fetch-model  pinned download + SHA-256 verification
  └─ open-fmcg-backup       Parquet export/import with atomic staging swap
```

## Repo map

| Path | Purpose |
| --- | --- |
| `desktop/src/App.svelte` | App shell: Price/Demand/Cross-series/Settings views, lazy-loaded heavy views and chart, lens tabs, series selection, cloud state, forecast/push/export actions |
| `desktop/src/lib/AnalysisBoard.svelte` | Cross-series table, lens summaries, ticker margins, CSV export controls |
| `desktop/src/lib/analysis.ts` | Derived 1Y change, annualized volatility, lens medians, ticker margin/YoY, sorting |
| `desktop/src/lib/export.ts` | RFC 4180 CSV builders with BOM + formula guard, safe export filenames |
| `desktop/src/lib/SettingsPage.svelte` | Serverless service status, native Cloudflare Worker management, BPS key, updates, and storage cleanup |
| `desktop/src/lib/PriceChart.svelte` | ECharts 10y chart, zoom chips, forecast bands, event marks |
| `desktop/src/lib/SeriesList.svelte` | Lens-scoped series list with sparklines and change |
| `desktop/src/lib/ForecastCard.svelte` | Quantile ladder, model/time, horizon calendar events |
| `desktop/src/lib/SyncCard.svelte` | Local DB stats, forecast coverage, cloud status, actions |
| `desktop/src/lib/Skeleton.svelte` | Ruled loading skeletons for initial workspace, lazy views, guide, and chart |
| `desktop/src/lib/Select.svelte` | Shared accessible custom listbox dropdown used across all views |
| `desktop/src/lib/GuidePage.svelte` | Detailed setup guide from Cloudflare token to ChatGPT MCP |
| `desktop/src/lib/HeatmapBoard.svelte` | Market heatmap of all series with All/A/B/C lens filter and heat intensity by recent change |
| `desktop/src/lib/DataPage.svelte` | In-app data center: run sidecar ingest tasks, import CSV files, and manage SKU watchlist |
| `desktop/src/lib/chart.ts` | Pure chart option builder + event bucketing |
| `desktop/src/lib/data.ts` | Bundle builder, series summary, sparkline, horizon event helper |
| `desktop/src/lib/format.ts`, `cloud.ts` | Formatting, period math, cloud freshness state |
| `desktop/src/lib/i18n.ts` | Indonesian/English copy, locale persistence, document title |
| `desktop/src/lib/backend-error.ts`, `backend-messages.ts` | Structured backend error decoding and Indonesian/English localization |
| `desktop/src-tauri/src/main.rs` | Tauri commands, DuckDB queries, process-group timeout, chunked push |
| `desktop/src-tauri/src/errors.rs` | Structured error tokens shared by Tauri commands and sidecar failures |
| `desktop/src-tauri/src/secrets.rs` | OS credential vault storage with Linux file fallback |
| `desktop/src-tauri/src/cloudflare.rs` | Native Cloudflare setup: token validation, D1, Worker upload, secrets |
| `desktop/src-tauri/src/maintenance.rs` | App update check, safe storage cleanup, and SKU watchlist management |
| `desktop/src-tauri/tauri.conf.json` | Window config, strict CSP; release overrides in `tauri.release.conf.json` |
| `sidecar/open_fmcg_forecast/model.py` | Pinned TimesFM 3.0 ONNX adapter (min 128 context) |
| `sidecar/open_fmcg_forecast/forecast.py` | Short RO read, inference, short-RW transactional write, skip reasons |
| `sidecar/open_fmcg_forecast/ingest.py` | Rate-limited PIHPS, Google Trends, Yahoo, IDNFinancials financials, CSV and SKU ingestion with provenance rules |
| `sidecar/open_fmcg_forecast/snapshot.py` | Compact cloud snapshot contract + preflight validation |
| `sidecar/open_fmcg_forecast/seed.py` | Schema init, real seed snapshot import, sample data generator (`--force` guarded) + calendar events |
| `sidecar/open_fmcg_forecast/calendar_id.py` | Indonesian calendar events + daily event pressure |
| `sidecar/open_fmcg_forecast/backup.py` | Full Parquet backup/restore |
| `sidecar/open_fmcg_forecast/db.py` | DuckDB lock-retry connection helpers |
| `sidecar/open_fmcg_forecast/entry.py` | Bundled sidecar command multiplexer |
| `scripts/build-worker.mjs`, `build-sidecar.mjs` | Release asset builders for Worker bundle and sidecar binary |
| `scripts/make-release-config.mjs`, `collect-artifacts.mjs` | Release Tauri config and artifact collector |
| `worker/src/index.ts` | Hono routing, status CORS, error envelope, scheduled cleanup export |
| `worker/src/sync.ts` | Chunked generation sync, atomic commit, token revoke-all |
| `worker/src/oauth.ts` | OAuth server, DCR, HTML consent, tokens/revoke, rate limits |
| `worker/src/mcp.ts` | MCP JSON-RPC, tools, Origin/protocol/body validation |
| `worker/src/snapshot.ts` | Strict chunk/start validators and limits |
| `worker/src/security.ts` | Hashing, bearer auth, atomic rate limiting, limited body reader |
| `worker/src/cleanup.ts` | Daily stale generation/client/session cleanup |
| `worker/migrations/0001_init.sql` | D1 schema (generations, sessions, OAuth, rate limits) |
| `worker/scripts/e2e.mjs` | Full local Worker E2E suite with isolated D1 |
| `scripts/dev.sh` | One-command local runner (Tauri or web), local/remote Worker aware |
| `scripts/push-snapshot.mjs` | Chunked snapshot push helper |
| `data/watchlist.example.json` | SKU watchlist shape for `open-fmcg-ingest sku` |
| `data/sku-watchlist.default.json` | 12 verified real SKU products across four categories |
| `data/seed-dashboard.json` | Bundled real dashboard snapshot (PIHPS, Trends, Yahoo, IDNFinancials, BPS, SKU prices, TimesFM forecasts) |
| `docs/FEATURE.md` | This feature map |

## Data lenses & frequencies

| Lens | Scope | Frequencies |
| --- | --- | --- |
| A | PIHPS Bank Indonesia food prices, Google Trends search proxies, macro (BPS CSV, inflation/IPR/consumer), global commodities and USD/IDR | daily + monthly |
| B | IDX FMCG stocks (`ICBP`, `INDF`, `UNVR`, `MYOR`, `KLBF`) + quarterly financials from IDNFinancials | daily + quarterly |
| C | Marketplace/retail SKU watchlist from public product pages with JSON-LD or price metadata | daily |

Frequencies are never mixed in one series, chart, or forecast input.

## Local storage & snapshot contract

- DuckDB tables: `series`, `observations`, `forecasts`, `calendar_events`.
- Fresh installs seed DuckDB from `data/seed-dashboard.json` through `init --seed-json` (69 real series, 46k observations, TimesFM forecasts); the startup pipeline then refreshes online sources. An explicit `open-fmcg-seed --force` creates 32 deterministic sample series for development only; real ingest replaces sample rows and removes stale forecasts.
- Cloud snapshot is compact: latest **365 daily observations per series**, full monthly/quarterly observations, latest forecasts; max 300 series / 15,000 observations / 4,000 forecasts.
- Snapshot upload protocol: `POST /api/sync/start` → `POST /api/sync/chunk` (max 500 obs / 200 forecasts) → `POST /api/sync/commit` (atomic `sync_meta` swap), optional `/abort`.
- Worker reads only the active generation; stale generations are removed by daily cron (or on clean local reset).

## Forecasting

- Model: pinned `yasserrmd/timesfm-3.0-onnx` revision, default `timesfm3-mixed_int8_16of20-c128-h64.onnx` (~509 MB, SHA-256 verified on download and load). CI runs a real-model daily 30-day backtest accuracy gate (17 real series; sMAPE thresholds mean <= 6%, median <= 5%, max <= 12%).
- Input: last 128 observations per series. Shorter series are skipped with explicit `insufficient_history` reason (no padding).
- Output: 9 quantiles (`q10`-`q90`, median `q50`); horizons daily 30, monthly 12, quarterly 8.
- Trading-day daily series (weekday-only history) advance forecasts on weekdays only.
- Known limitation: ONNX export accepts only `target` (no covariates), so Indonesian calendar events are desktop annotations, not model inputs. Full INT8 benchmark accuracy degrades heavily; mixed INT8 is the default. See surface limitations in UI/MCP.

## Automatic startup refresh

On every desktop launch the app runs PIHPS, Google Trends, Yahoo Finance, IDNFinancials, and BPS inflation (when a BPS key is saved), runs TimesFM forecast, pulls remote SKU watchlist changes, and pushes a compact snapshot when Cloudflare is configured. Progress is shown in a non-blocking startup banner.

## Ingestion

- Data page in the app can run PIHPS, Google Trends, Yahoo Finance, and IDNFinancials tasks, import CSV files, and manage SKU watchlist without opening a terminal.
- `open-fmcg-ingest pihps`: daily food prices from PIHPS Bank Indonesia (`Semua Provinsi`, history from 2017-03-27 to today).
- `open-fmcg-ingest trends`: monthly Google Trends Indonesia 0-100 relative search interest for 28 FMCG keywords across four categories. Search proxy only, not sales.
- `open-fmcg-ingest financials`: quarterly revenue and net profit for ICBP, INDF, UNVR, MYOR, KLBF from IDNFinancials. Secondary source; upserts recent quarters and converts million IDR to billion IDR.
- `open-fmcg-ingest yahoo`: 10y daily adjusted close for 9 default symbols (5 IDX tickers, USD/IDR, wheat, sugar, coffee, CPO proxy). Full replacement per series; removes sample rows and stale forecasts.
- `open-fmcg-ingest csv`: columns `ts,value`; validates period alignment and limits; full replacement per series.
- `open-fmcg-ingest sku`: JSON-LD `Product/offers` or product price metadata (`product:price:amount` / `og:price:amount`) extraction from a watchlist JSON (max 100 entries, `c:sku:` prefix); rate-limited per host; partial failures reported and exit 1.
- Series metadata validation mirrors Worker limits; lens prefixes (`a:`, `b:`, `c:`) and existing lens/frequency are enforced.

## OAuth & MCP

MCP tools include read-only snapshot tools plus SKU watchlist write tools: `get_sku_watchlist`, `add_sku_watchlist_item`, `remove_sku_watchlist_item`, and `reset_sku_watchlist`. Cloud snapshots can include up to 100 SKU watchlist items.

- Discovery: `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp` (canonical resource `<origin>/mcp`).
- Flow: dynamic client registration → consent page (shows redirect URI, owner password required, CSP/frame protection) → authorization code + PKCE S256 → access token (1h) + refresh token (absolute 30-day session, rotation, family revocation on reuse) → `/oauth/revoke`.
- Limits: login 8/15m per IP, register 20/h, token 300/15m, auth-code expiry 5m, client cap 100 with unused-client pruning.
- MCP protocol versions supported: `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`; batch cap 10; body cap 64KB; Origin allowlist via `ALLOWED_ORIGINS`.
- Tools: `list_series`, `get_series`, `get_forecast`, `get_sync_status` (includes forecast coverage + known limitations), plus `get_sku_watchlist`, `add_sku_watchlist_item`, `remove_sku_watchlist_item`, and `reset_sku_watchlist`.

## Developer commands

```bash
# run whole app locally
nix develop -c bash scripts/dev.sh [tauri|web]

# Worker
cd worker && npm run typecheck && npm test        # E2E on isolated local D1
npx wrangler deploy --dry-run --outdir .wrangler/dry-run

# Sidecar
nix develop -c bash -c 'cd sidecar && uv run pytest -q'
cd sidecar && uv run open-fmcg-seed --force && uv run open-fmcg-forecast
cd sidecar && uv run open-fmcg-ingest yahoo
cd sidecar && uv run open-fmcg-backup export --out ../.cache/backup

# Desktop
cd desktop && npm run check && npm run typecheck && npm test && npm run build
cd desktop/src-tauri && cargo test && cargo clippy -- -D warnings
nix develop -c bash -c 'cd desktop && npx tauri build --debug --no-bundle'
```

## Tests

- `worker/scripts/e2e.mjs`: chunked sync/validation/isolation/supersede, OAuth PKCE/resource/scope/revocation/family reuse, MCP tools/protocol/origin/body limits, CORS, login lockout.
- `sidecar/tests/`: 81 pytest tests covering model integrity/real ONNX accuracy, forecast validation ordering, dates/trading days/short series, seed import/rollback/force, real TimesFM accuracy gate, snapshot compaction/preflight, ingestion (PIHPS, BPS, Google Trends, Yahoo, IDNFinancials, CSV, SKU JSON-LD/metadata), calendar, backup restore/rollback, DB retries, CLI, structured error protocol, and design/branding/docs contract.
- `desktop/src/lib/*.test.ts`: 59 vitest tests covering chart event bucketing, horizon events, period math, series summary, sparklines, single-observation series list values, cloud freshness states, analysis metrics (1Y change, volatility, margins, sorting), demand categories/themes/period growth, CSV escaping/export builders, export naming, settings/data page rendering, page width and runtime layout contracts, skeleton loading states, custom Select behavior, and structured backend error localization.
- `desktop/src-tauri/src/main.rs`, `cloudflare.rs`, and `maintenance.rs` tests: 38 Rust tests covering DuckDB queries, payload contract, bundled seed validation, cloud compaction, timeout + descendant kill, single-flight guard, export filename validation/collision, script/subdomain validation, D1 SQL splitting, BPS key config, update version comparison, cleanup safety, SKU watchlist validation/seeding/reconciliation, data migration version checks, Linux X11 fallback selection, structured backend errors, and OS credential vault fallback.

## Not yet done / user-side

- Cross-platform release workflow builds unsigned installers; real signing certificates remain.
- BPS automatic ingest requires each user's own free BPS API key; the bundled seed already includes BPS inflation data fetched during build.
- Default SKU watchlist seed uses 12 verified public ASTRO product URLs; repeated SKU fetches build price history.
