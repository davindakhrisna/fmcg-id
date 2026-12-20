# Data sources and ingestion

Open FMCG separates data into three lenses. Frequencies are stored per series and must not be mixed inside one series, chart, or forecast input.

| Lens | Scope | Frequencies |
| --- | --- | --- |
| A | Food prices, macro indicators, global commodities, USD/IDR | daily, monthly |
| B | IDX FMCG equities and quarterly financial statements | daily, quarterly |
| C | Retail and marketplace SKU watchlist | daily |

## Source policy

- Prefer primary or official Indonesian sources: BPS, Bank Indonesia, IDX/BEI, ministries, and issuer filings.
- Secondary sources are allowed only with clear provenance in the series `source` field.
- Synthetic or sample data must be labeled `(sample)` or `(seed demo)` and must never be presented as real data.
- Never invent values, URLs, or attributions. If a figure cannot be verified, leave it out or label it as sample.
- Every series stores source, unit, frequency, category, and update timestamp.

Real data is never created automatically on first launch. The schema starts empty.

## Supported sources and commands

Run commands from `sidecar/`.

| Lens | Source | Command | Notes |
| --- | --- | --- | --- |
| A | PIHPS Bank Indonesia | `uv run open-fmcg-ingest pihps` | Daily food prices from the public PIHPS historical grid endpoint, 8 commodities, history from 2017-03-27 |
| A | Google Trends Indonesia | `uv run open-fmcg-ingest trends` | Monthly search-interest index 0-100 for 28 FMCG keywords, 2016 to present. This is a search proxy, not sales or GMV |
| A, B | Yahoo Finance | `uv run open-fmcg-ingest yahoo --range 10y` | IDX FMCG stock prices, global commodities, and USD/IDR. Secondary market-data source |
| B | IDNFinancials | `uv run open-fmcg-ingest financials` | Scrapes quarterly revenue and net profit summaries for ICBP, INDF, UNVR, MYOR, KLBF. Secondary source because idx.co.id blocks automated access with Cloudflare |
| A, B, C | Official CSV or vendor export | `uv run open-fmcg-ingest csv --file data.csv ...` | Requires explicit honest `--source` |
| C | Public product pages with JSON-LD | `uv run open-fmcg-ingest sku --watchlist watchlist.json` | Current price snapshot per run; history builds from repeated runs |

### PIHPS Bank Indonesia

The connector fetches the public PIHPS chart/history endpoints on `bi.go.id`. The national row (`Semua Provinsi`) is used. Price history is stored as daily observations in lens A. Verify availability if the upstream endpoint changes.

### Google Trends

The keyword set covers food and beverage, beauty, health, and mother and baby categories. Values are relative search interest 0-100, not transaction data. The series ID format is:

`a:trends:<category>:<theme>:<keyword>`

### IDNFinancials quarterly financials

The `financials` connector fetches public company pages on `idnfinancials.com`, parses the `table-financial` table, converts million IDR to billion IDR, and upserts two lens B series per ticker:

- `b:<TICKER>:pendapatan`
- `b:<TICKER>:laba-bersih`

Use `--tickers ICBP,INDF` to limit the run. The current public page shows a limited window of recent quarters (six at the time of implementation); upserts accumulate history over repeated runs. Source strings are recorded as `IDNFinancials | laporan keuangan emiten kuartalan`.

The official IDX site is protected by Cloudflare and returned HTTP 403 to automated requests, including a headless browser. If official primary filings are required, import them through the CSV connector.

### Yahoo Finance

The connector uses public Yahoo Finance chart endpoints for:

- IDX FMCG equities: ICBP, INDF, UNVR, MYOR, KLBF
- USD/IDR
- Global commodities: wheat, raw sugar, arabica coffee, and CPO proxy

Yahoo Finance is a secondary source. Provenance is recorded as `Yahoo Finance (<symbol>)`.

### CSV import

CSV files must contain `ts` (`YYYY-MM-DD`) and `value` columns. Series IDs must start with the lens prefix (`a:`, `b:`, or `c:`). Use `--calendar trading` for exchange-day series and `--calendar calendar` for calendar-day series. Existing series are replaced atomically; sample data is removed when real data is imported.

### SKU watchlist

`open-fmcg-ingest sku` reads a JSON array:

```json
[
  {
    "series_id": "c:sku:indomie-goreng-85g",
    "title": "Indomie Goreng 85g",
    "unit": "IDR/pcs",
    "url": "https://toko.example.id/produk/indomie-goreng-85g",
    "category": "makanan & minuman"
  }
]
```

Requirements:

- Public product detail page, not a search page, with no login or subscription
- HTML contains JSON-LD `schema.org/Product` with `offers.price` or `price`
- `series_id` starts with `c:sku:` and the watchlist has at most 100 entries
- Consistent unit per URL: `IDR/pcs`, `IDR/botol`, `IDR/pack`, `IDR/karton`, `IDR/kg`, or `IDR/liter`
- One snapshot per run. Historical prices require repeated ingestion; sold counts or GMV are not available from ordinary product pages

## Demand analysis signals

The Demand workspace derives:

- period growth by comparing the selected monthly start/end period with the preceding equal-length period
- category summaries for food and beverage, beauty, health, and mother and baby
- theme signals such as home cooking vs eating out, lipstick effect, value packs/down trading, essentials vs large categories
- FMCG revenue and net profit composite from lens B quarterly financials
- food price pressure from PIHPS commodities

Google Trends is always labeled as a search-interest proxy. It is not e-commerce sales or GMV.

## BPS Web API key

A free BPS Web API key can be saved from Settings. It is stored in local `config.json` with mode `0600` on Unix and is not sent to Cloudflare. Automatic BPS ingest does not consume this key yet; check official BPS data availability and import CSV data in the meantime.

## Backup and restore

```bash
cd sidecar
uv run open-fmcg-backup export --out ../.cache/backup
uv run open-fmcg-backup import --input ../.cache/backup
```

Backups use Parquet with atomic staging and rollback behavior. Database files and `.cache` are ignored by git.
