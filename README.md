<p align="left">
  <img src="docs/assets/logo.svg" alt="Logo Open FMCG" width="64" height="64" />
</p>

# Open FMCG

Aplikasi desktop analitik harga, permintaan, dan laporan keuangan FMCG Indonesia. Data tersimpan lokal di DuckDB, forecast berjalan lokal dengan TimesFM, dan snapshot read-only bisa diakses lewat MCP Cloudflare Worker.

**Dokumentasi pengembangan (English):** [docs/README.md](docs/README.md) | [Development](docs/DEVELOPMENT.md) | [Cloud services](docs/CLOUD.md) | [Data sources](docs/DATA.md) | [Feature map](docs/FEATURE.md)

## Prasyarat

- Nix dengan flake dan direnv (disarankan), atau Rust, Node.js 22+, `uv`, dan dependensi sistem Tauri
- Model TimesFM diunduh dari aplikasi lewat Settings atau `uv run open-fmcg-fetch-model`

## Menjalankan aplikasi

```bash
direnv allow
nix develop -c bash scripts/dev.sh tauri
```

Atau tanpa wrapper Unix:

```bash
node scripts/dev.mjs tauri
```

Pratinjau web di browser:

```bash
node scripts/dev.mjs web
```

## Penggunaan singkat

1. Pilih lensa di panel kiri: `A` (harga pangan, makro, global), `B` (emiten FMCG), atau `C` (watchlist SKU ritel).
2. Buka halaman `Harga` untuk chart, forecast, dan ekspor CSV seri terpilih.
3. Buka `Permintaan` untuk sinyal demand, kategori, tema, dan perbandingan periode bulanan.
4. Buka `Lintas seri` untuk perbandingan seri, ringkasan lensa, dan margin emiten.
5. Buka `Pengaturan` untuk model, sinkronisasi cloud, BPS key, dan info runtime lokal.

Database lokal dan konfigurasi tersimpan di folder proyek dan tidak ikut git. Snapshot lokal hanya dikirim ke Cloudflare jika kamu menjalankan setup Worker atau menekan `Push snapshot`.

Database baru selalu kosong. Isi data nyata dari folder `sidecar`:

```bash
cd sidecar
uv run open-fmcg-ingest pihps
uv run open-fmcg-ingest trends
uv run open-fmcg-ingest yahoo --range 10y
uv run open-fmcg-ingest financials
```

Format CSV, watchlist SKU, sumber data, dan batasan tiap konektor ada di [docs/DATA.md](docs/DATA.md).

## Setup API keys

### Cloudflare Worker dan D1

Fitur ini opsional untuk sinkronisasi snapshot, OAuth, dan MCP.

1. Buat API token di `https://dash.cloudflare.com/profile/api-tokens` dengan izin `Workers Scripts:Edit`, `D1:Edit`, dan `Account Settings:Read`.
2. Buka `Pengaturan` > `Layanan serverless`.
3. Isi `Cloudflare API token`. `Account ID` dan `workers.dev subdomain` boleh dikosongkan bila token hanya mengakses satu akun.
4. Klik `Deploy Worker ke Cloudflare`. Aplikasi membuat/migrasi D1, mengunggah Worker, menyiapkan secret, dan mengirim snapshot awal.
5. Setelah selesai, bagikan `MCP URL` dan `OAuth URL` ke klien MCP. Owner password ditampilkan di panel yang sama.

Token Cloudflare tidak disimpan ke disk. Jangan pernah commit token atau file config lokal. Jika token pernah dibagikan lewat chat, rotasi token setelah setup. Detail arsitektur, izin, dan troubleshooting ada di [docs/CLOUD.md](docs/CLOUD.md).

### BPS Web API

1. Ambil key gratis di `https://webapi.bps.go.id/developer/`.
2. Buka `Pengaturan` > `BPS Web API key`.
3. Tempel key lalu klik `Simpan BPS key`.

Key disimpan di `config.json` lokal dengan mode `0600` di Unix dan tidak dikirim ke Cloudflare. Konektor ingest BPS otomatis belum tersedia. Gunakan `open-fmcg-ingest csv` dengan data resmi BPS sementara. Detail ada di [docs/DATA.md](docs/DATA.md).

### Marketplace dan signing release

- Harga SKU publik dengan JSON-LD tidak membutuhkan key. Format watchlist ada di [docs/DATA.md](docs/DATA.md).
- Sertifikat signing Windows dan macOS bersifat opsional. Daftar secret CI ada di [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Troubleshooting singkat

- `Port 1420 sudah dipakai`: hentikan proses Vite lama, lalu jalankan ulang dev runner.
- `Model ONNX belum ada`: unduh dari `Pengaturan` atau jalankan `uv run open-fmcg-fetch-model` dari `sidecar`.
- `Worker lokal gagal start`: cek `.cache/worker.log` dan pastikan port 8787 bebas.
- Panduan lengkap ada di [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
