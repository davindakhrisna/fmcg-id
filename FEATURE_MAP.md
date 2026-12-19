# FMCG ID Feature Map

Personal, single-user FMCG Indonesia analytics app: local desktop data hub + local TimesFM forecasting sidecar + Cloudflare Worker read-only MCP mirror for ChatGPT.

## Runtime

```text
Desktop (Tauri v2 + Svelte 5 + ECharts 6)
  ├─ Rust backend ── reads DuckDB (read-only) ── desktop/data/fmcg.duckdb
  │      ├─ run_forecast ── uv run fmcg-forecast ── TimesFM 3.0 ONNX (CPU, on-demand)
  │      ├─ push_snapshot ── compact snapshot ── HTTPS chunked upload ── Worker
  │      └─ get_cloud_status ── GET /api/status
  └─ Browser preview mode (vite dev) ── /dashboard.json + Vite /api proxy

Cloudflare Worker (Hono, D1 + Drizzle, free-tier sized)
  ├─ /api/sync/*       chunked snapshot uploads (Bearer SYNC_TOKEN)
  ├─ /oauth/*          single-user OAuth 2.1: DCR, PKCE S256, refresh families, revoke
  ├─ /mcp              read-only MCP Streamable HTTP (Bearer access token)
  └─ scheduled()       daily cleanup of expired sessions/tokens/codes/stale generations

Python sidecar (sidecar/, uv)
  ├─ fmcg-forecast     ONNX quantile forecasts into DuckDB
  ├─ fmcg-seed         deterministic 3-lens sample dataset
  ├─ fmcg-snapshot     compact cloud snapshot / full dashboard JSON
  ├─ fmcg-ingest       Yahoo Finance, CSV import, JSON-LD SKU watchlist
  ├─ fmcg-fetch-model  pinned download + SHA-256 verification
  └─ fmcg-backup       Parquet export/import with atomic staging swap
```

## Repo map

| Path | Purpose |
| --- | --- |
| `desktop/src/App.svelte` | App shell: lens tabs, series selection, cloud state, forecast/push actions |
| `desktop/src/lib/PriceChart.svelte` | ECharts 10y chart, zoom chips, forecast bands, event marks |
| `desktop/src/lib/SeriesList.svelte` | Lens-scoped series list with sparklines and change |
| `desktop/src/lib/ForecastCard.svelte` | Quantile ladder, model/time, horizon calendar events |
| `desktop/src/lib/SyncCard.svelte` | Local DB stats, forecast coverage, cloud status, actions |
| `desktop/src/lib/chart.ts` | Pure chart option builder + event bucketing |
| `desktop/src/lib/data.ts` | Bundle builder, series summary, sparkline, horizon event helper |
| `desktop/src/lib/format.ts`, `cloud.ts` | Formatting, period math, cloud freshness state |
| `desktop/src-tauri/src/main.rs` | Tauri commands, DuckDB queries, process-group timeout, chunked push |
| `desktop/src-tauri/tauri.conf.json` | Window config, strict CSP, no installer bundle yet |
| `sidecar/fmcg_forecast/model.py` | Pinned TimesFM 3.0 ONNX adapter (min 128 context) |
| `sidecar/fmcg_forecast/forecast.py` | Short RO read, inference, short-RW transactional write, skip reasons |
| `sidecar/fmcg_forecast/ingest.py` | Rate-limited Yahoo/CSV/SKU ingestion, provenance rules |
| `sidecar/fmcg_forecast/snapshot.py` | Compact cloud snapshot contract + preflight validation |
| `sidecar/fmcg_forecast/seed.py` | Sample data generator + calendar events (`--force` guarded) |
| `sidecar/fmcg_forecast/calendar_id.py` | Indonesian calendar events + daily event pressure |
| `sidecar/fmcg_forecast/backup.py` | Full Parquet backup/restore |
| `sidecar/fmcg_forecast/db.py` | DuckDB lock-retry connection helpers |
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
| `data/watchlist.example.json` | SKU watchlist shape for `fmcg-ingest sku` |
| `FEATURE_MAP.md` | This document |

## Data lenses & frequencies

| Lens | Scope | Frequencies |
| --- | --- | --- |
| A | Food prices (PIHPS sample), macro (inflation/IPR/consumer), global commodities & USD/IDR | daily + monthly |
| B | IDX FMCG stocks (`ICBP`, `INDF`, `UNVR`, `MYOR`, `KLBF`) + quarterly financials | daily + quarterly |
| C | Marketplace/retail SKU price watchlist | daily |

Frequencies are never mixed in one series, chart, or forecast input.

## Local storage & snapshot contract

- DuckDB tables: `series`, `observations`, `forecasts`, `calendar_events`.
- Local seed state: 32 series, 57,057 observations, 456 forecast points across 17 series; 15 short series skipped (`<128` observations).
- Cloud snapshot is compact: latest **365 daily observations per series**, full monthly/quarterly observations, latest forecasts; max 300 series / 15,000 observations / 4,000 forecasts.
- Snapshot upload protocol: `POST /api/sync/start` → `POST /api/sync/chunk` (max 500 obs / 200 forecasts) → `POST /api/sync/commit` (atomic `sync_meta` swap), optional `/abort`.
- Worker reads only the active generation; stale generations are removed by daily cron (or on clean local reset).

## Forecasting

- Model: pinned `yasserrmd/timesfm-3.0-onnx` revision, default `timesfm3-mixed_int8_16of20-c128-h64.onnx` (~509 MB, SHA-256 verified on download and load).
- Input: last 128 observations per series. Shorter series are skipped with explicit `insufficient_history` reason (no padding).
- Output: 9 quantiles (`q10`–`q90`, median `q50`); horizons daily 30, monthly 12, quarterly 8.
- Trading-day daily series (weekday-only history) advance forecasts on weekdays only.
- Known limitation: ONNX export accepts only `target` (no covariates), so Indonesian calendar events are desktop annotations, not model inputs. Full INT8 benchmark accuracy degrades heavily; mixed INT8 is the default. See surface limitations in UI/MCP.

## Ingestion

- `fmcg-ingest yahoo`: 10y daily adjusted close for 9 default symbols (5 IDX tickers, USD/IDR, wheat, sugar, coffee). Full replacement per series; removes sample rows and stale forecasts.
- `fmcg-ingest csv`: columns `ts,value`; validates period alignment and limits; full replacement per series.
- `fmcg-ingest sku`: JSON-LD `Product/offers` price extraction from a watchlist JSON (max 100 entries, `c:sku:` prefix); rate-limited per host; partial failures reported and exit 1.
- Series metadata validation mirrors Worker limits; lens prefixes (`a:`, `b:`, `c:`) and existing lens/frequency are enforced.

## OAuth & MCP

- Discovery: `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp` (canonical resource `<origin>/mcp`).
- Flow: dynamic client registration → consent page (shows redirect URI, owner password required, CSP/frame protection) → authorization code + PKCE S256 → access token (1h) + refresh token (absolute 30-day session, rotation, family revocation on reuse) → `/oauth/revoke`.
- Limits: login 8/15m per IP, register 20/h, token 300/15m, auth-code expiry 5m, client cap 100 with unused-client pruning.
- MCP protocol versions supported: `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`; batch cap 10; body cap 64KB; Origin allowlist via `ALLOWED_ORIGINS`.
- Tools (all read-only): `list_series`, `get_series`, `get_forecast`, `get_sync_status` (includes forecast coverage + known limitations).

## Developer commands

```bash
# run whole app locally
nix develop -c bash scripts/dev.sh [tauri|web]

# Worker
cd worker && npm run typecheck && npm test        # E2E on isolated local D1
npx wrangler deploy --dry-run --outdir .wrangler/dry-run

# Sidecar
nix develop -c bash -c 'cd sidecar && uv run pytest -q'
cd sidecar && uv run fmcg-seed --force && uv run fmcg-forecast
cd sidecar && uv run fmcg-ingest yahoo
cd sidecar && uv run fmcg-backup export --out ../.cache/backup

# Desktop
cd desktop && npm run check && npm run typecheck && npm test && npm run build
cd desktop/src-tauri && cargo test && cargo clippy -- -D warnings
nix develop -c bash -c 'cd desktop && npx tauri build --debug --no-bundle'
```

## Tests

- `worker/scripts/e2e.mjs`: chunked sync/validation/isolation/supersede, OAuth PKCE/resource/scope/revocation/family reuse, MCP tools/protocol/origin/body limits, CORS, login lockout.
- `sidecar/tests/`: 52 pytest tests covering model integrity/real ONNX, forecast dates/trading days/short series, seed rollback/force, snapshot compaction/preflight, ingestion, calendar, backup restore/rollback, DB retries, CLI.
- `desktop/src/lib/*.test.ts`: vitest coverage for chart event bucketing, horizon events, period math, series summary, sparklines, cloud freshness states.
- `desktop/src-tauri/src/main.rs` tests: DuckDB queries, payload contract, cloud compaction, timeout + descendant kill, single-flight guard.

## Not yet done / user-side

- Cloudflare production deploy requires user `wrangler login`, real D1 `database_id`, remote migrations, production secrets, deploy, and remote OAuth/MCP smoke test.
- Desktop is repo/dev-run bound (no installer bundle; requires `uv`, sidecar project, model cache).
- Real domestic food/macro/financial ingestion uses CSV imports; SKU scraping requires pages exposing JSON-LD and may fail on JS-rendered/anti-bot marketplaces.
