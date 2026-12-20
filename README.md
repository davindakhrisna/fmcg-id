<p align="center">
  <img src="docs/assets/logo.svg" width="96" height="96" alt="Logo Open FMCG" />
</p>

<h1 align="center">Open FMCG</h1>

<p align="center">
  <strong>Lensa pasar FMCG Indonesia</strong><br />
  Harga pangan, tren permintaan, emiten, dan produk ritel dalam satu aplikasi desktop.
</p>

<p align="center">
  <a href="docs/README.md">English docs</a> |
  <a href="docs/GUIDE.md">Setup guide</a> |
  <a href="docs/DEVELOPMENT.md">Development</a> |
  <a href="docs/DATA.md">Data sources</a>
</p>

<p align="center">
  <img src="docs/assets/app-screenshot.png" alt="Screenshot aplikasi Open FMCG" width="100%" />
</p>

## Fitur singkat

- **Harga**: chart, forecast, dan ekspor CSV untuk seri pilihan.
- **Permintaan**: sinyal demand, ringkasan kategori, dan perbandingan periode.
- **Lintas seri**: bandingkan semua data dan lihat margin emiten.
- **Heatmap**: lihat seri mana yang sedang panas atau dingin. Bisa difilter Semua, A, B, atau C.
- **Data**: data resmi sudah terisi saat pertama dibuka dan otomatis diperbarui, impor CSV, dan kelola SKU Watchlist tanpa terminal.
- **Panduan**: langkah sederhana setup Cloudflare sampai ChatGPT.
- **Pengaturan**: API key, update aplikasi, dan pembersihan penyimpanan.

## Cara membuka aplikasi

1. Unduh installer di `https://github.com/davindakhrisna/open-fmcg/releases`.
2. Pasang seperti aplikasi biasa.
3. Buka Open FMCG. Data resmi sudah terisi saat pertama dibuka dan otomatis diperbarui setiap aplikasi dibuka.

Installer belum ditandatangani secara komersial. Jika Windows menampilkan peringatan SmartScreen, pilih **More info** > **Run anyway**. Jika macOS menolak membuka aplikasi, klik kanan aplikasi lalu pilih **Open**.

Untuk pengembang yang menjalankan dari kode:

```bash
nix develop -c bash scripts/dev.sh tauri
```

## Halaman Data

Semua kebutuhan data ada di halaman **Data** di dalam aplikasi. Tidak perlu membuka terminal atau mengedit file.

- **Ambil data otomatis**: klik tombol untuk mengambil harga pangan Bank Indonesia, tren Google, saham dan kurs, laporan keuangan emiten, dan inflasi BPS.
- **Impor CSV**: pilih file CSV berisi kolom `ts` dan `value`, isi judul, satuan, dan sumber data, lalu klik **Impor CSV**.
- **SKU Watchlist**: tambah produk lewat nama, link halaman produk, satuan, dan kategori. Entri bisa dihapus atau direset. Klik **Ambil harga SKU** untuk mengambil harga terbaru.

Data awal SKU Watchlist berisi 12 produk nyata dari empat kategori: makanan & minuman, kecantikan, kesehatan, dan ibu & bayi.

## Setup Cloudflare

Dibutuhkan agar ChatGPT bisa membaca data.

1. Buka `https://dash.cloudflare.com/profile/api-tokens`.
2. Klik **Create Token** > **Create Custom Token**. Beri nama bebas.
3. Tambahkan izin **Workers Scripts: Edit**, **D1: Edit**, dan **Account Settings: Read**.
4. Pilih akun Cloudflare kamu, klik **Continue to summary**, lalu **Create Token**. Salin kuncinya.
5. Buka **Pengaturan** > **Layanan serverless**, tempel kunci, lalu klik **Deploy Worker ke Cloudflare**.
6. Setelah selesai, salin **MCP URL** yang diawali `https://` dan simpan **Owner password**.

> [!IMPORTANT]
> Kalau **MCP URL** masih berisi `127.0.0.1` atau `localhost`, ChatGPT belum bisa terhubung. Ulangi setup sampai alamatnya diawali `https://`.

> [!WARNING]
> Jangan pernah mengirim kunci Cloudflare, Owner password, atau file config ke orang lain atau ke git.

Penjelasan lebih sederhana ada di halaman **Panduan** di aplikasi.

## Menghubungkan ke ChatGPT

1. Di ChatGPT, buka **Settings** > **Connectors** atau **Apps** > **Add custom connector**.
2. Tempel **MCP URL** dari Pengaturan.
3. Saat browser terbuka, masukkan **Owner password** dari Pengaturan lalu setujui.
4. Aktifkan konektor dan coba minta ChatGPT menampilkan status data Open FMCG.

ChatGPT bisa membaca salinan data dan mengelola SKU Watchlist. Data utama di komputer tetap aman dan tidak bisa diubah ChatGPT.

## Setup BPS

1. Ambil kunci gratis di `https://webapi.bps.go.id/developer/`.
2. Buka **Pengaturan** > **BPS Web API key**, tempel kunci, lalu klik **Simpan BPS key**. Data inflasi BPS awal sudah tersedia; kunci ini dipakai untuk memperbarui otomatis saat aplikasi dibuka.

## Update dan penyimpanan

- **Update aplikasi**: buka **Pengaturan** > **Update aplikasi** > **Cek update**. Unduh installer baru dan pasang di atas versi lama. Data lama tetap aman dan disesuaikan otomatis.
- **Bersihkan cache**: buka **Pengaturan** > **Cache dan penyimpanan**. Tersedia bersihkan cache dan log, hapus model, dan rapikan database.

## Kalau ada masalah

- **Layar hitam di Linux Wayland**: aplikasi otomatis memakai mode X11 jika tersedia.
- **ChatGPT tidak bisa membaca data**: pastikan MCP URL diawali `https://`, klik **Push snapshot**, lalu sambungkan ulang.
- **Model forecast belum ada**: unduh dari halaman **Pengaturan**.

## Dokumentasi

- [docs/README.md](docs/README.md): indeks dokumentasi English
- [docs/GUIDE.md](docs/GUIDE.md): panduan Cloudflare dan ChatGPT
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): panduan pengembang
- [docs/CLOUD.md](docs/CLOUD.md): detail Cloudflare Worker dan D1
- [docs/DATA.md](docs/DATA.md): sumber data dan format impor
- [docs/FEATURE.md](docs/FEATURE.md): peta fitur
- [DESIGN.md](DESIGN.md): aturan tampilan
- [AGENTS.md](AGENTS.md): prinsip kontribusi

## Lisensi

Kode ini memakai [PolyForm Noncommercial 1.0.0](LICENSE). Bebas dipakai, dipelajari, diubah, dan dibagikan untuk tujuan non-komersial. Untuk penggunaan komersial, minta izin ke pemilik proyek.
