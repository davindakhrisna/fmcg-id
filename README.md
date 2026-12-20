<img src="docs/assets/logo.svg" width="72" height="72" alt="Logo Open FMCG" align="right" />

# Open FMCG

Aplikasi desktop untuk melihat harga pangan, tren permintaan, saham FMCG, laporan keuangan emiten, dan harga produk ritel di Indonesia.

Semua data tersimpan di komputer kamu sendiri. Jika mau, data bisa disalin ke Cloudflare agar bisa dibaca ChatGPT.

**Dokumentasi lengkap (English):** [Semua dokumen](docs/README.md) | [Panduan setup](docs/GUIDE.md) | [Pengembangan](docs/DEVELOPMENT.md) | [Data](docs/DATA.md)

## Yang bisa dilakukan

- Melihat harga pangan harian dari Bank Indonesia.
- Melihat tren pencarian Google untuk makanan, minuman, kecantikan, kesehatan, dan ibu & bayi.
- Melihat harga saham dan laporan keuangan emiten FMCG.
- Membuat forecast atau perkiraan harga dengan model lokal.
- Menyimpan daftar produk sendiri untuk dipantau harganya.
- Mengekspor data ke CSV.
- Menghubungkan data ke ChatGPT lewat konektor Cloudflare.

## Cara membuka aplikasi

Pilih salah satu:

1. **Pakai installer**: buka halaman rilis di `https://github.com/davindakhrisna/open-fmcg/releases`, unduh installer sesuai sistem operasi (Windows, macOS, atau Linux), lalu pasang seperti aplikasi biasa.
2. **Jalankan dari kode**: buka terminal di folder proyek, lalu jalankan:

```bash
nix develop -c bash scripts/dev.sh tauri
```

Kalau tidak memakai Nix:

```bash
node scripts/dev.mjs tauri
```

Saat pertama dibuka, database masih kosong. Itu normal.

## Mengisi data

Buka terminal di folder `sidecar`, lalu jalankan perintah yang diinginkan:

```bash
cd sidecar
uv run open-fmcg-ingest pihps
uv run open-fmcg-ingest trends
uv run open-fmcg-ingest yahoo --range 10y
uv run open-fmcg-ingest financials
```

Artinya:

- `pihps`: mengambil harga pangan dari Bank Indonesia.
- `trends`: mengambil tren pencarian Google.
- `yahoo`: mengambil harga saham dan kurs.
- `financials`: mengambil pendapatan dan laba emiten FMCG.

Data bisa diisi ulang kapan saja. Cara lain lewat file CSV ada di [docs/DATA.md](docs/DATA.md).

## Menggunakan aplikasi

- **Harga**: pilih seri di sebelah kiri untuk melihat grafik. Tombol ekspor menyimpan CSV.
- **Heatmap**: ada di atas pilihan Food & Macro. Lihat seri mana yang sedang naik atau turun paling kuat, lalu filter Semua, A, B, atau C. Klik kotak untuk membuka grafiknya.
- **Permintaan**: lihat ringkasan permintaan per kategori dan bandingkan periode bulanan.
- **Lintas seri**: lihat semua data sekaligus, bandingkan, dan cek margin emiten.
- **Panduan**: instruksi langkah demi langkah untuk orang awam, dari Cloudflare sampai ChatGPT.
- **Pengaturan**: tempat mengatur kunci API, update aplikasi, kebersihan penyimpanan, dan daftar produk SKU.

## Setup Cloudflare untuk ChatGPT

Bagian ini hanya perlu jika kamu ingin ChatGPT membaca data Open FMCG. Kamu butuh akun Cloudflare gratis.

1. Buka halaman `https://dash.cloudflare.com/profile/api-tokens`.
2. Klik **Create Token**, lalu pilih **Create Custom Token**.
3. Beri nama bebas, misalnya `open-fmcg`.
4. Tambahkan tiga izin:
   - **Workers Scripts: Edit**
   - **D1: Edit**
   - **Account Settings: Read**
5. Pilih akun Cloudflare kamu, klik **Continue to summary**, lalu **Create Token**.
6. Salin kunci yang muncul, lalu buka aplikasi di halaman **Pengaturan** > **Layanan serverless**.
7. Tempel kunci tadi, lalu klik **Deploy Worker ke Cloudflare**. Tunggu sampai selesai.
8. Kalau berhasil, akan muncul **MCP URL** yang diawali `https://` dan **Owner password**. Simpan Owner password.

> [!IMPORTANT]
> Kalau **MCP URL** masih berisi `127.0.0.1` atau `localhost`, artinya aplikasi masih memakai server lokal dan belum terhubung ke Cloudflare. ChatGPT tidak bisa membuka alamat lokal. Ulangi setup sampai alamatnya berubah menjadi `https://...workers.dev/mcp`.

> [!WARNING]
> Jangan berikan kunci Cloudflare atau file pengaturan ke siapa pun. Jangan pernah commit ke git. Kalau kunci pernah terlihat di chat atau screenshot, buat kunci baru dan hapus yang lama.

Penjelasan lebih lengkap dan sederhana ada di halaman **Panduan** di dalam aplikasi atau di [docs/GUIDE.md](docs/GUIDE.md).

## Menghubungkan ke ChatGPT

1. Salin **MCP URL** dari halaman **Pengaturan**. Pastikan diawali `https://` dan diakhiri `/mcp`.
2. Buka ChatGPT, lalu masuk ke **Settings** > **Connectors** atau **Apps** > **Advanced settings** > **Add custom connector**.
3. Tempel MCP URL.
4. Kalau diminta login, browser akan membuka halaman Open FMCG. Masukkan **Owner password** dari Pengaturan, lalu setujui.
5. Aktifkan konektor. Coba minta ChatGPT: "Tampilkan status data Open FMCG dan daftar serinya."

ChatGPT hanya bisa membaca salinan data di Cloudflare. ChatGPT tidak bisa mengubah data di komputer kamu.

## Setup BPS Web API

Ini opsional untuk mengambil data resmi BPS secara langsung di masa depan.

1. Ambil kunci gratis di `https://webapi.bps.go.id/developer/`.
2. Buka aplikasi di **Pengaturan** > **BPS Web API key**.
3. Tempel kunci, lalu klik **Simpan BPS key**.

Kunci disimpan di komputer kamu dan tidak dikirim ke Cloudflare. Untuk sekarang data BPS masih bisa diimpor lewat CSV.

## Menambah produk ke SKU Watchlist

1. Buka **Pengaturan** > **SKU Watchlist**.
2. Isi nama produk.
3. Tempel link halaman produk publik yang menampilkan harga.
4. Pilih satuan dan kategori.
5. Klik **Tambah SKU**.
6. Klik **Ambil harga SKU** untuk mengambil harga terbaru.

Sudah ada contoh awal untuk empat kategori: makanan & minuman, kecantikan, kesehatan, dan ibu & bayi. Semua contoh bisa diubah atau dihapus.

## Update aplikasi

1. Buka **Pengaturan** > **Update aplikasi**.
2. Klik **Cek update**.
3. Kalau ada versi baru, unduh installer dan pasang di atas aplikasi lama.
4. Data dan pengaturan lama tetap aman. Saat aplikasi baru dibuka, datanya disesuaikan otomatis.

## Membersihkan penyimpanan

Buka **Pengaturan** > **Cache dan penyimpanan**.

- **Bersihkan cache dan log**: menghapus file sementara tanpa menghapus data utama.
- **Hapus model**: membebaskan sekitar 509 MB. Model bisa diunduh ulang nanti.
- **Rapikan database**: merapikan file database agar lebih hemat ruang.

## Kalau ada masalah

- **Aplikasi tidak mau terbuka karena port 1420 dipakai**: tutup aplikasi atau proses lama, lalu buka lagi.
- **Layar hitam di Linux Wayland**: aplikasi otomatis memakai mode X11 jika tersedia. Kalau masih hitam, jalankan dengan `GDK_BACKEND=x11`.
- **Model forecast belum ada**: unduh dari halaman **Pengaturan**.
- **Gagal setup Cloudflare**: pastikan ketiga izin token sudah dicentang dan akun Cloudflare sudah dipilih.
- **ChatGPT tidak bisa membaca data**: pastikan MCP URL diawali `https://`, bukan `localhost`, lalu klik **Push snapshot** dan coba sambungkan ulang.

## Dokumentasi lain

- [docs/README.md](docs/README.md): daftar semua dokumentasi English
- [docs/GUIDE.md](docs/GUIDE.md): panduan Cloudflare dan ChatGPT
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): panduan pengembang
- [docs/CLOUD.md](docs/CLOUD.md): detail layanan Cloudflare
- [docs/DATA.md](docs/DATA.md): sumber data dan format impor
- [docs/FEATURE.md](docs/FEATURE.md): peta fitur aplikasi
- [DESIGN.md](DESIGN.md): aturan tampilan aplikasi
- [AGENTS.md](AGENTS.md): prinsip kontribusi
