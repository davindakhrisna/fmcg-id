# Development guide

This document covers local development, testing, release builds, and maintenance for the Open FMCG desktop app.

## Architecture at a glance

```text
Desktop (Tauri v2, Rust, Svelte 5, ECharts 6)
  |-- DuckDB local database: desktop/data/open-fmcg.duckdb
  |-- Python sidecar (uv): ingestion, forecasting, snapshots, backup
  `-- Native Cloudflare provisioning from Settings

Cloudflare Worker (Hono, D1, Drizzle)
  |-- /api/sync/*   chunked snapshot upload
  |-- /oauth/*      OAuth 2.1 for MCP clients
  `-- /mcp          read-only MCP over Streamable HTTP
```

The desktop app is the source of truth. The Worker mirrors a compact read-only snapshot for MCP clients such as ChatGPT. See [CLOUD.md](CLOUD.md) and [DATA.md](DATA.md) for details.

## Prerequisites

The recommended setup uses Nix and direnv:

```bash
direnv allow
# or
nix develop
```

Without Nix, install:

- Rust stable and Cargo
- Node.js 22 or newer
- `uv` and Python 3.12 to 3.13 (managed by `uv`)
- Tauri system dependencies:
  - Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libsoup-3.0-dev`, `libssl-dev`, `libxdo-dev`, `libxcb1-dev`, `patchelf`, `build-essential`
  - macOS: Xcode Command Line Tools
  - Windows: MSVC build tools and WebView2

## Running locally

Cross-platform development runner:

```bash
# Native desktop app (recommended)
node scripts/dev.mjs tauri

# Web preview in a browser
node scripts/dev.mjs web
```

Unix/Nix wrapper:

```bash
nix develop -c bash scripts/dev.sh tauri
```

Both runners:

1. Create `worker/.dev.vars` with `SYNC_TOKEN`, `OWNER_PASSWORD`, and `ALLOWED_ORIGINS` when missing.
2. Install worker and desktop dependencies when missing.
3. Prepare the empty DuckDB schema and purge old sample series.
4. Download the TimesFM model when missing, unless `OPEN_FMCG_SKIP_MODEL=1`.
5. Run local forecasting when the model is present, unless `OPEN_FMCG_SKIP_FORECAST=1`.
6. Apply local D1 migrations and start the local Cloudflare Worker.
7. Push an initial compact snapshot when possible, unless `OPEN_FMCG_SKIP_PUSH=1`.
8. Start Tauri or Vite.

The web preview uses `desktop/public/dashboard.json` and Vite's `/api` proxy to `http://127.0.0.1:8787`. Native features such as model download, Cloudflare setup, and local runtime details require Tauri.

## Repository layout

| Path | Purpose |
| --- | --- |
| `desktop/src/App.svelte` | App shell, navigation, lazy-loaded views, dashboard bootstrap, cloud and forecast actions |
| `desktop/src/lib/*.svelte` | Price chart, series rail, forecast card, demand board, cross-series board, settings, sync card, skeleton loaders |
| `desktop/src/lib/*.ts` | Analysis, demand, formatting, i18n, chart options, backend bindings, CSV export |
| `desktop/src-tauri/src/main.rs` | Tauri commands, DuckDB queries, sidecar runner, exports, snapshot push |
| `desktop/src-tauri/src/cloudflare.rs` | Native Cloudflare token validation, D1 creation, migrations, Worker upload, secrets |
| `sidecar/open_fmcg_forecast/` | Ingestion, forecasting, snapshots, backup, calendar, DB helpers |
| `worker/src/` | Sync API, OAuth server, MCP server, security, cleanup |
| `worker/migrations/` | D1 schema |
| `scripts/` | Cross-platform dev runner, build scripts, snapshot push, release helpers |
| `docs/` | English development and maintenance documentation |

## Automatic startup refresh

On every desktop launch after local data migration, the Tauri app runs the startup pipeline: PIHPS, Google Trends, Yahoo Finance, IDNFinancials, and BPS inflation when the BPS key is saved; reloads local data; runs TimesFM forecast when the model is present; pulls remote SKU watchlist changes; and pushes a compact snapshot when Cloudflare is configured. Progress is shown in a non-blocking banner. Web preview skips this pipeline. Fresh installs seed DuckDB from `data/seed-dashboard.json` through `init --seed-json` before the pipeline runs.

## Frontend loading behavior

- The initial shell shows the top bar and a ruled price-workspace skeleton while the local snapshot loads.
- Demand, Cross-series, Settings, and the ECharts price chart are lazy-loaded as separate chunks.
- Each lazy view has its own skeleton and retry state if chunk loading fails.
- Loading placeholders use solid tokens and a subtle opacity pulse. They do not use gradients, entrance animations, or card shadows.
- `prefers-reduced-motion: reduce` disables the skeleton pulse.

## Sidecar commands

Run from `sidecar/`:

```bash
uv run open-fmcg-init --db ../desktop/data/open-fmcg.duckdb --purge-sample
uv run open-fmcg-ingest pihps
uv run open-fmcg-ingest trends
uv run open-fmcg-ingest yahoo --range 10y
uv run open-fmcg-ingest financials
uv run open-fmcg-fetch-model
uv run open-fmcg-forecast
uv run open-fmcg-snapshot --dashboard --out ../desktop/public/dashboard.json
uv run open-fmcg-snapshot --out ../.cache/cloud-snapshot.json
uv run open-fmcg-backup export --out ../.cache/backup
```

Ingest formats and source caveats are documented in [DATA.md](DATA.md).

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPEN_FMCG_SYNC_URL` | `http://127.0.0.1:8787` | Local or remote Worker URL |
| `OPEN_FMCG_SYNC_TOKEN` | from `worker/.dev.vars` or config | Override sync token |
| `OPEN_FMCG_AUTO_PUSH` | `0` | Enable auto-push for a remote Worker |
| `OPEN_FMCG_SKIP_MODEL` | `0` | Skip model download in dev runner |
| `OPEN_FMCG_SKIP_FORECAST` | `0` | Skip forecast at dev startup |
| `OPEN_FMCG_SKIP_PUSH` | `0` | Skip initial snapshot push |
| `OPEN_FMCG_DB_PATH` | `desktop/data/open-fmcg.duckdb` | DuckDB path |
| `OPEN_FMCG_ONNX_MODEL` | `.cache/models/...onnx` | TimesFM ONNX path |
| `OPEN_FMCG_SIDECAR_BIN` | bundled binary or `uv` | Override sidecar process |
| `OPEN_FMCG_DESKTOP_ID` | generated and persisted | Override desktop ID |
| `OPEN_FMCG_CONFIG_PATH` | `.cache/config.json` or data dir | Override local config path (fallback secrets use sibling `secrets.json`) |
| `OPEN_FMCG_DATA_DIR` | none | Store config and DB under a custom directory |
| `OPEN_FMCG_CLOUDFLARE_API_TOKEN` | not persisted | Temporary token for redeploy |

## Desktop features for maintenance

- Settings includes an App update panel that checks GitHub releases and links to the platform installer. Existing data is preserved; the Rust startup path runs idempotent data initialization when the configured last app version differs from the running version.
- Cache and storage reports sizes for DuckDB, TimesFM model, logs, snapshots, temporary files, and corrupt database backups. Safe cleanup targets use fixed allowlisted paths; database vacuum runs DuckDB `VACUUM`.
- SKU Watchlist in the Data page manages product URLs with JSON-LD or price metadata in local `sku-watchlist.json`. The default seed covers mother and baby, food and beverage, health, and beauty categories. Ingest runs through the bundled or development sidecar.
- All dropdowns use the shared custom `Select.svelte` listbox instead of native platform selects.
- On Linux Wayland sessions with XWayland available, the Rust entry point sets `GDK_BACKEND=x11` when `GDK_BACKEND` is unset. This avoids negative WebKitGTK device scale factors that collapse the page to a black screen.

## Tests and checks

```bash
# Desktop frontend
cd desktop
npm run check
npm run typecheck
npm test
npm run build

# Rust backend
cd desktop/src-tauri
cargo test
cargo clippy -- -D warnings

# Python sidecar
cd sidecar
uv run pytest -q

# Worker typecheck and local E2E
cd worker
npm run typecheck
npm test
```

The worker E2E test starts a local Wrangler server with an isolated D1 state, exercises OAuth, MCP, sync validation, CORS, and rate limiting, and always stops its process group.

## Release builds

GitHub Actions workflow `.github/workflows/release.yml` builds:

- Linux x86_64: deb and AppImage
- Windows x86_64: NSIS installer
- macOS arm64: DMG
- macOS x86_64: DMG

The release version is derived from a `vX.Y.Z` tag or from `0.0.<run_number>` for snapshot pushes to `main`. Build steps run `scripts/build-worker.mjs` and `scripts/build-sidecar.mjs`, then Tauri uses `desktop/src-tauri/.release-config.json`.

### Signing secrets

- Windows: `WINDOWS_CERTIFICATE` (base64 of a `.pfx`), `WINDOWS_CERTIFICATE_PASSWORD`.
- macOS: `APPLE_CERTIFICATE` (base64 of a `.p12`), `APPLE_CERTIFICATE_PASSWORD`, optional `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`.

When signing secrets are empty, the workflow produces unsigned installers. The macOS build explicitly unsets empty Apple signing variables so Tauri does not try to import an empty certificate. Missing or partial certificate pairs fail clearly.

### macOS Intel note

`onnxruntime` stopped publishing macOS x86_64 wheels after 1.23.2. `sidecar/pyproject.toml` therefore pins `onnxruntime==1.23.2` only for `darwin` + `x86_64`, while other platforms use `>=1.24`. The pinned version was verified against the bundled TimesFM ONNX model.

## Troubleshooting

- **Vite refuses to start with an existing process on port 1420**: stop the old Vite process shown in the error, then rerun the dev runner. Tauri dev expects port 1420 to be free.
- **Cargo waits on a build directory lock**: stop the other `cargo` or `tauri dev` process using `desktop/src-tauri/target`, then retry.
- **Model missing**: download it from Settings or run `uv run open-fmcg-fetch-model` from `sidecar`.
- **DuckDB missing**: open the app to create the empty schema, then ingest real data. Sample data is not created automatically.
- **Local Worker fails to start**: check `.cache/worker.log` and ensure port 8787 is free.
- **Cloudflare setup fails**: verify token permissions and Account ID. See [CLOUD.md](CLOUD.md).
- **Initial push after deploy fails**: the app retries with exponential backoff for about 60 seconds. Click `Push snapshot` again after the `workers.dev` DNS entry is active.
- **Linux Tauri build lacks system libraries**: use `nix develop` or install the packages listed under prerequisites.
