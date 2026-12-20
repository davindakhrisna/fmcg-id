# AGENTS.md - Open FMCG

Prinsip kerja agen di repo ini. Enam fokus utama di bawah selalu berlaku untuk setiap perubahan kode, data, desain, maupun dokumentasi.

## 1. Data Kredibel & Mudah Diakses - FMCG Indonesia

- Prioritaskan sumber primer/resmi Indonesia: BPS, Bank Indonesia (PIHPS, JISDOR, IPR, SK), BEI/IDX, Kementerian Perdagangan/Kementerian Perindustrian, dan laporan keuangan emiten.
- Sumber sekunder (Yahoo Finance, CSV, scraping JSON-LD marketplace) hanya boleh dipakai jika provenance-nya jelas dan dicatat.
- Setiap series wajib menyimpan `source` yang jujur dan spesifik (institusi +dataset/nama laporan), satuan (`unit`), frekuensi, dan tanggal akses/revisi.
- Data sintetis/sample WAJIB ditandai eksplisit (`(sample)` / `(seed demo)`) di `source`, tidak boleh disamarkan sebagai data nyata, dan tidak boleh dipakai untuk klaim faktual.
- Data harus easy access: jalur ingest (`open-fmcg-ingest yahoo|csv|sku`) dan snapshot harus sederhana, terdokumentasi, dan tidak mengunci user pada satu vendor.
- Jangan menambah series baru tanpa sumber yang bisa diverifikasi dan tanpa memeriksa apakah datanya masih berlaku (lihat poin 5).

## 2. Desain Mengikuti DESIGN.md

- `DESIGN.md` adalah sumber kebenaran tunggal untuk UI/UX. Baca dan patuhi sebelum menyentuh `desktop/src`.
- Identitas wajib: palet black & amber (`#000000` / `#FFB000`), kontras tinggi, kepadatan tinggi yang terkurasi, tipografi editorial sans + mono untuk data.
- Dilarang melunakkan UI menjadi fintech minimalis generik, memakai palet low-contrast di area data, atau mendekorasi berlebihan.
- Perubahan visual harus konsisten dengan token, spacing scale, dan komponen di `DESIGN.md`. Jika butuh pola baru, perbarui `DESIGN.md` dulu/bersamaan, jangan menyimpang diam-diam.
- Dilarang pola AI slop: em dash atau en dash di copy, ikon sparkle/emoji dekoratif, separator atau status dot, bentuk pill (`border-radius: 999px`), radius di atas `4px`, gradient, glass blur, dan animasi masuk kartu.

## 3. Fungsi Bergaya Bloomberg Terminal

- Prinsip: **simple, concise, tegas, dan terbukti berguna** bagi orang yang benar-benar memakai datanya.
- Prioritaskan kecepatan scanning: angka penting, tren, dan peringatan langsung terlihat di atas; minim klik dan minim teks basa-basi.
- Setiap fitur harus menjawab kebutuhan kerja nyata (pantau harga FMCG, makro, emiten, forecast). Jika tidak menambah keputusan/aksi user, jangan tambahkan.
- Label, istilah, dan angka harus tegas dan tidak ambigu (satuan, periode, sumber, as-of date selalu jelas).
- Informasi padat tapi terstruktur; jangan mengorbankan keterbacaan demi dekorasi.

## 4. Setup Simplicity - Plug-and-Play Lintas Platform

- Target pengguna: Windows, macOS, dan Linux. Pengalaman harus mulus di ketiganya dengan friksi minimal.
- Fitur pairing MCP, serverless service (Cloudflare Worker), sinkronisasi, dan konfigurasi lain harus **out of the box di dalam aplikasi**: cukup klik, plug-and-play, tanpa user menginstal aplikasi/CLI eksternal (`wrangler`, `cloudflared`, dsb.) atau mengedit file konfigurasi manual.
- Hindari langkah manual yang bisa diotomatiskan. Jika langkah manual tak terhindarkan, sediakan panduan in-app yang jelas dan error yang actionable.
- Jangan menambah dependency runtime eksternal yang menaikkan setup friction tanpa alasan kuat. Utamakan bundling, sidecar, dan alur satu tombol/perintah.
- Uji alur setup dari kondisi bersih (fresh install) dan pastikan degradasi yang anggun saat offline/gagal jaringan.

## 5. Fact-Check Setiap `web_search` Terkait Data

- Setiap `web_search` yang menghasilkan data/fakta untuk software ini (harga FMCG, inflasi, kurs, tanggal libur, laporan emiten, regulasi, dsb.) WAJIB diverifikasi sebelum diimplementasikan.
- Cek faktualitas dan **kesegaran data**: pastikan bukan data usang, cek tanggal publikasi/update, bandingkan minimal dua sumber atau utamakan sumber resmi/primary.
- Jangan pernah mengarang angka, URL, atau atribusi. Jika tidak dapat diverifikasi, jangan ship sebagai fakta - tandai sebagai sample/TODO atau tinggalkan.
- Catat jejak verifikasi: sumber, URL, tanggal akses, dan periode data di kode/komentar/issue/commit yang relevan.
- Angka contoh di seed/konstanta harus konsisten dengan temuan terverifikasi atau jelas ditandai sebagai simulasi.

## 6. Tampung Semua Edge Case ke GitHub Issues

- Setiap edge case yang ditemukan atau berpotensi muncul (data anomali, tanggal/frekuensi, zona waktu, kegagalan jaringan, konflik lintas OS, input user aneh, error pairing, dll.) harus dicatat sebagai issue di repo ini.
- Gunakan `gh issue create --repo davindakhrisna/open-fmcg` dengan judul ringkas, konteks, langkah reproduksi, perilaku aktual vs harapan, dan dampaknya.
- Cek duplikat dulu dengan `gh issue list --state all --search "<kata kunci>"` sebelum membuat issue baru; jika sudah ada, tambahkan detail sebagai komentar.
- Gunakan label yang tersedia (mis. `bug`, `enhancement`, `accessibility`, `documentation`) bila relevan; jangan membuat label baru tanpa perlu.
- Edge case yang belum diperbaiki tidak boleh hilang diam-diam: cantumkan di issue dan, bila menyentuh perilaku saat ini, tambahkan test atau catatan eksplisit.
