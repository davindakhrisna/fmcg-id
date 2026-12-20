# Open FMCG

Aplikasi desktop analitik FMCG Indonesia untuk pemakaian pribadi. Data tersimpan lokal di DuckDB, forecast berjalan lokal dengan TimesFM 3.0 ONNX, dan snapshot ringkas bisa dicerminkan ke Cloudflare Worker read-only lewat MCP untuk dipakai di ChatGPT.

Aplikasi tersedia untuk Windows, macOS, dan Linux.

## Fitur utama

- Tiga lensa data terpisah:
  - Lensa A: harga pangan, makro, komoditas global, dan USD/IDR.
  - Lensa B: emiten FMCG IDX dan laporan keuangan kuartalan.
  - Lensa C: watchlist harga SKU ritel dan marketplace.
- Halaman Price untuk price analysis per seri, halaman Demand untuk analisis permintaan, halaman Cross-series untuk analisis lintas seri, dan halaman Settings.
- Frekuensi daily, monthly, dan quarterly tidak dicampur dalam satu seri, chart, tabel, atau input forecast.
- Forecast lokal TimesFM 3.0 dengan 9 kuantil (`q10` sampai `q90`) dan horizon per frekuensi.
- Demand analysis menampilkan sinyal permintaan rumah tangga, kategori makanan & minuman, kecantikan, kesehatan, ibu & bayi, sinyal tema seperti masak di rumah vs makan di luar dan lipstick effect, pendapatan emiten FMCG, keranjang harga ritel, serta tekanan harga pangan.
- Analisis periode di halaman Demand bisa membandingkan periode bulanan pilihan (misalnya 2026-01 sampai 2026-04) terhadap periode sebelumnya dengan panjang sama.
- Sumber Google Trends publik gratis tanpa key menyediakan indeks minat pencarian bulanan 2016 sampai sekarang untuk 28 kata kunci FMCG Indonesia. Angka ini proksi minat pencarian, bukan data penjualan.
- Analisis lintas seri: perubahan window, perubahan 1 tahun, volatilitas tahunan dengan metadata kalender eksplisit, cakupan forecast, ringkasan per lensa, dan margin emiten.
- Tabel Series dan FMCG ticker margins di halaman Cross-series memakai area gulir dengan header lengket saat baris lebih dari sekitar 10 item.
- Ekspor CSV: ringkasan, observasi, forecast, margin emiten, serta observasi dan forecast per seri. Pemisah CSV bisa dipilih koma atau titik koma.
- Di desktop Tauri, ekspor seluruh observasi dan forecast ditulis streaming langsung dari DuckDB lewat backend Rust.
- Setup Cloudflare Worker, D1, OAuth, dan MCP langsung dari halaman Settings tanpa wrangler CLI.
- Bahasa antarmuka Indonesia dan English.

## Data nyata, bukan data dummy

Aplikasi tidak lagi mengisi dataset sampel secara otomatis. Saat pertama dibuka atau saat bootstrap dijalankan, schema DuckDB dibuat kosong dan seri sampel lama dengan penanda `(sample)` atau `(seed demo)` dibersihkan otomatis.

Sumber data nyata yang sudah tersedia di sidecar:

| Lensa | Sumber | Perintah ingest | Catatan |
| --- | --- | --- | --- |
| A | PIHPS Bank Indonesia | `uv run open-fmcg-ingest pihps` | Histori harga harian komoditas pangan utama dari endpoint tabel PIHPS, tersedia sejak 2017 sampai hari ini |
| A | Google Trends Indonesia | `uv run open-fmcg-ingest trends` | Indeks minat pencarian bulanan publik 0-100 untuk kategori makanan & minuman, kecantikan, kesehatan, dan ibu & bayi. Gratis, publik, tanpa paywall dan tanpa API key. Bukan data penjualan |
| B | IDNFinancials (laporan keuangan emiten) | `uv run open-fmcg-ingest financials` | Scrape ringkasan pendapatan dan laba bersih kuartalan emiten FMCG dari halaman publik IDNFinancials. Sumber sekunder karena situs resmi IDX memblokir akses otomatis; provenance dicatat per seri. Data kuartal yang tersedia di-upsert sehingga riwayat bertambah tiap ingest |
| A, B | Yahoo Finance | `uv run open-fmcg-ingest yahoo --range 10y` | Harga saham IDX FMCG, komoditas global, dan kurs USD/IDR. Bukan sumber primer BEI, provenance dicatat per seri |
| A, B, C | CSV resmi atau ekspor vendor | `uv run open-fmcg-ingest csv --file data.csv --series-id ... --calendar trading` | Wajib mencatat `--source` yang jujur; dipakai untuk data BPS, BI, BEI, atau data permintaan |
| C | Halaman produk publik berformat JSON-LD | `uv run open-fmcg-ingest sku --watchlist watchlist.json` | Scrape harga satu titik per hari dari URL watchlist yang kamu tentukan. Untuk volume penjualan atau realtime penuh dibutuhkan API resmi marketplace atau layanan scraping berbayar |

Format `watchlist.json` untuk SKU ritel:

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

Syarat URL SKU:

- halaman detail produk publik, bukan halaman pencarian, tidak butuh login atau langganan
- HTML menyertakan JSON-LD `schema.org/Product` dengan `offers.price` atau `price`
- satu URL untuk satu SKU dan satuan harga yang konsisten (`IDR/pcs`, `IDR/botol`, `IDR/pack`, `IDR/karton`, `IDR/kg`, `IDR/liter`)
- `series_id` wajib diawali `c:sku:`, maksimal 100 entri per watchlist
- scrape hanya mengambil harga saat ini. Riwayat terbentuk dari ingest berulang tiap hari; URL tidak memberi harga historis atau jumlah terjual.

Data demo tetap bisa dibuat hanya lewat perintah eksplisit `uv run open-fmcg-seed` dan selalu ditandai `(sample)` atau `(seed demo)`.

### Menambah seri demand

Halaman Demand mengenali seri lensa A dengan salah satu kriteria:

- `category` bernilai `permintaan` atau `demand`
- `series_id` diawali `a:demand:` atau `a:permintaan:`
- ID atau judul makro `indeks-penjualan-riil`, `penjualan riil`, `survei-konsumen`, atau `survei konsumen`

Contoh impor seri demand dari CSV resmi BPS atau BI:

```bash
cd sidecar
uv run open-fmcg-ingest csv \
  --file volume-ritel.csv \
  --series-id a:demand:volume-ritel \
  --lens A \
  --frequency monthly \
  --title "Volume ritel" \
  --unit indeks \
  --source "BPS | data resmi" \
  --category permintaan \
  --calendar calendar
```

Selain CSV, kata kunci Google Trends sudah tersedia lewat:

```bash
cd sidecar
uv run open-fmcg-ingest trends
```

Default geo `ID`, periode mulai 2016-01-01 sampai hari ini, dan disimpan sebagai seri monthly lensa A dengan kategori `makanan & minuman`, `kecantikan`, `kesehatan`, atau `ibu & bayi`.

Setelah seri diimpor, buka halaman Demand atau jalankan ulang snapshot web preview.

## Menjalankan aplikasi

### Prasyarat

Cara yang disarankan memakai Nix flake dan direnv:

```bash
direnv allow
# atau
nix develop
```

Jika tidak memakai Nix, siapkan secara manual:

- Rust stable dan Cargo
- Node.js 22 atau lebih baru
- `uv` untuk Python sidecar
- Python 3.12 sampai 3.13 melalui `uv`
- Dependensi sistem Tauri:
  - Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libsoup-3.0-dev`, `libssl-dev`, `libxdo-dev`, `libxcb1-dev`, `patchelf`, `build-essential`
  - macOS: Xcode Command Line Tools
  - Windows: MSVC build tools dan WebView2

### Satu perintah development

```bash
# Aplikasi desktop Tauri, disarankan
node scripts/dev.mjs tauri
# atau di Unix/Nix
nix develop -c bash scripts/dev.sh tauri

# Pratinjau web di browser
node scripts/dev.mjs web
```

`scripts/dev.mjs` berjalan lintas platform dan `scripts/dev.sh` tetap tersedia untuk Unix/Nix. Keduanya akan:

1. membuat `worker/.dev.vars` berisi `SYNC_TOKEN`, `OWNER_PASSWORD`, dan `ALLOWED_ORIGINS` jika belum ada
2. memasang dependency worker dan desktop jika belum ada
3. menyiapkan schema DuckDB kosong dan membersihkan seri sampel lama
4. mengunduh model TimesFM jika belum ada, kecuali `OPEN_FMCG_SKIP_MODEL=1`
5. menjalankan forecast lokal jika model tersedia
6. menjalankan migrasi D1 lokal dan Cloudflare Worker lokal
7. mengirim snapshot awal jika memungkinkan
8. menjalankan Tauri atau Vite

### Kenapa Local Runtime menampilkan nilai kosong atau `uv dev`

- **App version, DuckDB path, desktop ID kosong atau `-`**: biasanya kamu membuka pratinjau web lewat `npm run dev` atau Vite di browser. Pratinjau web tidak punya runtime Tauri sehingga `get_app_info` tidak tersedia. Jalankan `node scripts/dev.mjs tauri` atau `nix develop -c bash scripts/dev.sh tauri` untuk membuka aplikasi desktop sungguhan.
- **Sidecar mode `uv dev`**: di mode development sidecar dijalankan lewat `uv`. Build rilis memakai binary sidecar bawaan sehingga baris ini menampilkan `Binary bawaan` atau `Bundled binary`.
- **Model TimesFM belum diunduh**: file model 509 MB tidak dibundel di aplikasi. Klik tombol unduh di Settings, atau jalankan `uv run open-fmcg-fetch-model` dari folder `sidecar`. Unduhan memakai cache persisten sehingga bisa dilanjutkan, menampilkan progres persen di Settings, dan mencoba ulang otomatis hingga tiga kali.
- **DuckDB belum ada**: aplikasi membuat schema kosong otomatis saat pertama dibuka. Tidak ada lagi data sampel otomatis. Isi data nyata dengan perintah ingest di atas.
- **Desktop ID**: dibuat otomatis dan persisten di config aplikasi saat pertama kali dibutuhkan. Override lewat `OPEN_FMCG_DESKTOP_ID` jika perlu.
- **Masih ada kata Indonesia saat bahasa English**: data mentah seperti nama komoditas dan judul seri dari sumber resmi tetap ditampilkan apa adanya. Label UI, kategori, sumber sampel, label lokal runtime, dan pesan status utama sudah dilokalkan. Pesan error mentah dari command backend Rust/Python masih dapat muncul dalam Bahasa Indonesia pada kondisi gagal tertentu (issue #5).

### Variabel environment

| Variabel | Default | Fungsi |
| --- | --- | --- |
| `OPEN_FMCG_SYNC_URL` | `http://127.0.0.1:8787` | URL Worker lokal atau remote |
| `OPEN_FMCG_SYNC_TOKEN` | dari `worker/.dev.vars` atau config | Override token sync |
| `OPEN_FMCG_AUTO_PUSH` | `0` | Aktifkan auto-push saat Worker remote |
| `OPEN_FMCG_SKIP_MODEL` | `0` | Lewati unduhan model saat dev script |
| `OPEN_FMCG_SKIP_FORECAST` | `0` | Lewati forecast saat startup development |
| `OPEN_FMCG_SKIP_PUSH` | `0` | Lewati push snapshot saat startup development |
| `OPEN_FMCG_DB_PATH` | `desktop/data/open-fmcg.duckdb` | Path database DuckDB |
| `OPEN_FMCG_ONNX_MODEL` | `.cache/models/...onnx` | Path model TimesFM |
| `OPEN_FMCG_SIDECAR_BIN` | binary bawaan atau `uv` | Override binary sidecar |
| `OPEN_FMCG_DESKTOP_ID` | dibuat otomatis | Override desktop ID |
| `OPEN_FMCG_CLOUDFLARE_API_TOKEN` | tidak disimpan | Token Cloudflare sementara untuk redeploy tanpa menyimpan ke disk |

## Layanan eksternal dan secrets yang dibutuhkan

### Cloudflare Worker, D1, OAuth, dan MCP

Dibutuhkan jika kamu ingin sinkronisasi cloud dan akses MCP:

- `Cloudflare API token` dengan izin:
  - `Workers Scripts:Edit`
  - `D1:Edit`
  - `Account Settings:Read` untuk deteksi Account ID otomatis
- `Account ID` opsional jika token hanya punya satu akun
- `workers.dev subdomain` opsional

Token Cloudflare tidak lagi disimpan ke `config.json`. Token hanya disimpan di memori proses selama aplikasi berjalan, sehingga setelah restart tombol redeploy meminta `Setup ulang` untuk memasukkan token lagi. `SYNC_TOKEN` dan `OWNER_PASSWORD` dibuat otomatis oleh aplikasi dan disimpan di config lokal dengan mode 0600 di Unix. Nama database D1 baru diturunkan dari nama Worker dan desktop ID agar tidak bentrok dengan database lain bernama sama.

### Data resmi BPS, BI, BEI, dan marketplace

- **BPS Web API**: key gratis dari `https://webapi.bps.go.id/developer/`. Buka Settings, bagian `BPS Web API key`, tempel key, lalu klik `Simpan BPS key`. Key disimpan di `config.json` lokal dengan mode 0600 di Unix dan dibersihkan oleh tombol `Hapus BPS key`. Konektor ingest BPS otomatis belum memakai key ini; sementara gunakan `open-fmcg-ingest csv` dengan data resmi BPS/BI.
- **Laporan keuangan emiten BEI**: situs resmi IDX memblokir akses otomatis dengan Cloudflare, sehingga `open-fmcg-ingest financials` mengambil ringkasan pendapatan dan laba bersih kuartalan dari halaman publik IDNFinancials untuk ICBP, INDF, UNVR, MYOR, dan KLBF. Sumber adalah sekunder dan dicatat eksplisit sebagai `IDNFinancials | laporan keuangan emiten kuartalan`; angka IDR juta dikonversi ke IDR miliar. Gunakan `--tickers ICBP,INDF` untuk sebagian emiten. Untuk data resmi penuh, tetap bisa memakai CSV dari laporan BEI.
- **Marketplace (Shopee, Tokopedia, dan lainnya)**: scrape JSON-LD publik tidak membutuhkan key untuk halaman yang mengizinkan, tetapi harga realtime, riwayat historis, dan volume penjualan membutuhkan API resmi partner/affiliate atau layanan scraping berbayar. Secrets yang perlu disiapkan bila konektor tersebut diaktifkan:
  - `SHOPEE_AFFILIATE_APP_ID`, `SHOPEE_AFFILIATE_APP_SECRET`
  - `TOKOPEDIA_CLIENT_ID`, `TOKOPEDIA_CLIENT_SECRET`
  - atau `SCRAPER_API_KEY` / proxy residensial berlisensi
- **Yahoo Finance**: tidak membutuhkan secret. Gunakan hanya untuk harga pasar sekunder dengan provenance yang tercatat.
- **Hugging Face / TimesFM**: tidak membutuhkan secret. Model publik pinned revision diunduh dan diverifikasi SHA-256.

### Penandatanganan release

Installer Windows dan macOS saat ini belum ditandatangani. Jika sertifikat tersedia, secrets CI yang dibutuhkan:

- Windows: `WINDOWS_CERTIFICATE` (base64 file `.pfx`), `WINDOWS_CERTIFICATE_PASSWORD`
- macOS: `APPLE_CERTIFICATE` (base64 file `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` opsional, `APPLE_ID`, `APPLE_PASSWORD` (app-specific password), `APPLE_TEAM_ID`

Workflow release sudah membaca secrets tersebut secara otomatis. Jika `WINDOWS_CERTIFICATE` diisi, workflow mengimpor sertifikat ke store Windows dan `make-release-config.mjs` menulis `certificateThumbprint`, `digestAlgorithm`, dan `timestampUrl` ke config Tauri. Jika secrets macOS diisi, Tauri menandatangani dan menotarize DMG. Tanpa secrets, installer tetap dibangun unsigned dan workflow mencetak bahwa signing dilewati. Sertifikat dan private key tidak boleh di-commit ke repo.

Status ini tercatat di issue #4.

## Sidecar CLI

Semua perintah sidecar dijalankan dari folder `sidecar`:

```bash
cd sidecar
uv run open-fmcg-init --db ../desktop/data/open-fmcg.duckdb --purge-sample
uv run open-fmcg-ingest pihps
uv run open-fmcg-ingest trends
uv run open-fmcg-ingest yahoo --range 10y
uv run open-fmcg-ingest financials
uv run open-fmcg-fetch-model
uv run open-fmcg-forecast
uv run open-fmcg-snapshot --dashboard --out ../desktop/public/dashboard.json
```

Format CSV untuk `open-fmcg-ingest csv` membutuhkan kolom `ts` (`YYYY-MM-DD`) dan `value`, dengan `--series-id` sesuai prefix lensa (`a:`, `b:`, `c:`). Gunakan `--calendar trading` untuk seri 252 hari bursa dan `--calendar calendar` untuk seri 365 hari kalender.

## Panduan pemakaian

### Price

- Pilih lensa A, B, atau C di panel kiri.
- Pilih seri dari daftar di panel kiri.
- Chart menampilkan observasi historis, pita forecast, dan anotasi kalender Indonesia.
- Kartu forecast menampilkan median, sebaran kuantil, horizon, dan unit seri.
- Tombol `Jalankan forecast` menghitung forecast lokal untuk seri dengan minimal 128 observasi.
- Tombol ekspor CSV di header chart menyimpan observasi atau forecast seri terpilih. Pilih pemisah koma atau titik koma di sebelah tombol ekspor.
- Tombol `Push snapshot` mengirim snapshot ringkas ke Cloudflare Worker.

### Demand

Halaman Demand merangkum:

- Sinyal penjualan riil (IPR), keyakinan konsumen (SK), inflasi IHK, median pendapatan emiten FMCG, dan median perubahan keranjang SKU ritel.
- Ringkasan kategori makanan & minuman, kecantikan, kesehatan, dan ibu & bayi dengan pemilih periode mulai dan sampai. Default memakai empat bulan terakhir; pilih 2026-01 sampai 2026-04 untuk membandingkan periode Januari-April 2026 terhadap periode sebelumnya.
- Sinyal tema: masak di rumah, makan di luar, lipstick effect, kebutuhan pokok, kemasan hemat, perawatan diri, konsumsi harian, kesehatan dasar, dan tumbuh kembang. Setiap tema menampilkan median perubahan periode, breadth, serta seri naik dan turun teratas.
- Tabel indikator permintaan yang bisa diklik untuk membuka chart di halaman Price.
- Tabel tekanan harga pangan dari seri lensa A kategori harga pangan.
- Tabel pendapatan emiten FMCG dari seri lensa B.
- Catatan di UI menegaskan bahwa indeks Google Trends adalah proksi minat pencarian publik, bukan angka penjualan.

Jika seri indikator belum diimpor, halaman menampilkan empty state yang menjelaskan cara menambah seri demand.

### Cross-series

- Tabel semua seri dengan filter lensa, kategori, frekuensi, pencarian, sorting kolom, dan unit pada sel nilai terakhir.
- Tabel Series dan FMCG ticker margins memiliki scrollbar internal saat isinya panjang, dengan header kolom tetap terlihat.
- Tabel margin menampilkan sumber seri pendapatan dan laba bersih, termasuk penanda `(sample)` bila ada.
- Tombol ekspor ringkasan, observasi, forecast, dan margin CSV mengikuti filter aktif dan pilihan pemisah koma atau titik koma.
- Di desktop Tauri, ekspor seluruh observasi dan forecast ditulis streaming dari DuckDB oleh backend Rust sehingga tidak membangun seluruh CSV di memori webview.

### Settings

- Mengelola Cloudflare Worker, D1, OAuth, MCP, push snapshot, redeploy, dan disconnect.
- Menampilkan runtime lokal: versi aplikasi, path DuckDB, path model TimesFM, status model, mode sidecar, desktop ID, dan bahasa.
- Menampilkan progres unduhan model, persen, dan ukuran MB.
- Di pratinjau web, panel Local Runtime menampilkan petunjuk cara menjalankan aplikasi desktop Tauri alih-alih nilai kosong.

## Troubleshooting

- `Model ONNX belum ada`: buka Settings dan klik `Unduh model forecast`, atau jalankan `uv run open-fmcg-fetch-model` dari `sidecar`.
- `DuckDB belum ada`: aplikasi membuat schema kosong otomatis saat pertama dibuka. Isi data nyata dengan `open-fmcg-ingest`.
- `Worker cloud belum dikonfigurasi`: siapkan Worker dari halaman Settings, atau jalankan lewat `scripts/dev.mjs`.
- Worker lokal gagal start: cek `.cache/worker.log` dan pastikan port 8787 tidak dipakai layanan lain.
- Setup Cloudflare gagal: pastikan token punya izin `Workers Scripts:Edit`, `D1:Edit`, dan `Account Settings:Read`.
- Push awal setelah deploy gagal: aplikasi sudah mencoba backoff eksponensial hingga sekitar 60 detik. Jika masih gagal, klik `Push snapshot` lagi setelah DNS `workers.dev` aktif.
- Build Linux gagal karena WebKitGTK/GTK: gunakan `nix develop` atau pasang dependensi sistem pada bagian prasyarat.

## Dokumen terkait

- `DESIGN.md`: aturan visual dan copy aplikasi.
- `AGENTS.md`: prinsip kontribusi repo.
- Issue tracker: https://github.com/davindakhrisna/open-fmcg/issues
