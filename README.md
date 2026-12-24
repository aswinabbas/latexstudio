# LaTeX Studio (versi satu pengguna)

Editor LaTeX ala Overleaf: kode di kiri, PDF di kanan. Dokumen dan gambar disimpan di **Google Sheets** Anda. Aman untuk pemakaian pribadi di komputer sendiri atau di Vercel.

Versi banyak pengguna (login Google, spreadsheet masing-masing) ada terpisah di paket MLS.

## Fitur

- Editor CodeMirror, auto-save, deteksi konflik (dua tab/perangkat), cadangan lokal bila koneksi putus
- **Sidebar ala Overleaf**: *Berkas* (pohon file + unggah gambar), *Outline* (bab/subbab, klik untuk lompat), *Cari* (teks, huruf besar/kecil, regex, kata utuh; klik hasil untuk lompat)
- **Gambar**: unggah PNG/JPG/PDF per dokumen, panggil dengan `\includegraphics{nama.png}`. Tombol "Sisipkan" memasukkan kode figure ke posisi kursor. Gambar > 1 MB dikecilkan otomatis di browser. Bisa diberi folder lewat Ganti nama (`gambar/logo.png`)
- Impor file `.tex` (tombol atau seret ke daftar)
- Compile: pdfLaTeX/XeLaTeX/LuaLaTeX

## Jalankan di komputer sendiri

```bash
cp .env.example .env.local   # isi APP_PASSWORD, SHEET_ID, GOOGLE_CLIENT_EMAIL, GOOGLE_PRIVATE_KEY
npm install
npm run dev                  # atau: npm run lite (lebih hemat RAM)
```

Jika sebelumnya memakai versi lama: `rm -rf .next` lebih dulu. Untuk compile tanpa batas di komputer sendiri, pasang BasicTeX/MacTeX dan tambah `COMPILE_MODE=local`.

Penyiapan Google (sekali): buat service account, aktifkan **Google Sheets API**, unduh kunci JSON, bagikan spreadsheet ke email service account sebagai **Editor**. Spreadsheet lama tetap terbaca; tab baru `assets` dibuat otomatis untuk gambar.

## Mengapa dokumen 10 ribu baris gagal (504) di Vercel, dan perbaikannya

Compile lewat Vercel melewati dua pembatas: fungsi hanya hidup 60 detik, dan compiler publik gratis (ytotech) lambat/ber-batas untuk dokumen besar. PDF ratusan halaman juga bisa melewati batas respons 4,5 MB Vercel.

Perbaikannya: **compiler sendiri**. Dokumen di atas `COMPILE_MAX_LINES` (default 3000 baris), atau compile publik yang gagal, dikirim **langsung dari browser** ke compiler Anda, tanpa lewat Vercel. Server Vercel hanya memberi tiket 5 menit (ditandatangani HMAC) setelah Anda login, sehingga compiler tidak terbuka untuk umum.

Langkah: lihat `compiler-server/README.md` (Hugging Face Spaces gratis), lalu isi `COMPILER_URL` dan `COMPILER_TOKEN` di Vercel dan Redeploy.

Uji saya dengan TeX asli: dokumen 9.417 baris (324 halaman, daftar isi + referensi silang) selesai dalam ±2 detik di compiler ini pada mesin uji. Di Space gratis (CPU bersama) lebih lambat, tetapi batasnya 5 menit, bukan 60 detik. Image Docker belum saya build di sini; `server.mjs` sudah saya jalankan langsung.

Tanpa compiler sendiri, dokumen pendek tetap jalan lewat compiler publik; yang besar akan gagal dengan pesan yang menjelaskan.

## Batas

- Satu dokumen maks ±1 juta karakter; satu file `main.tex` (belum ada `\input` ke file .tex lain).
- Gambar: maks ±1 MB per file setelah dikecilkan, 60 per dokumen. Disimpan sebagai base64 di Sheets, jadi memakai kuota sel Sheets (batas 10 juta sel per spreadsheet).
- Kuota Sheets API ±60 permintaan/menit; auto-save memakai 2 permintaan per simpan.
- Compiler publik tidak berjaminan dan membatasi laju.

## Keamanan

- Login password; cookie bertanda tangan (HttpOnly, 30 hari). Isi `APP_PASSWORD` dengan nilai panjang. Percobaan login dibatasi 8/menit per IP (per instance).
- Kunci service account tersebar (mis. ditempel di chat) harus dibuat ulang di Google Cloud → Service Accounts → Keys.
- Jangan commit `.env.local`.

## Struktur

```
src/app/                 halaman (daftar, editor) dan API (/api/files, /api/assets, /api/compile, /api/compile-ticket, ...)
src/components/Sidebar   berkas, outline, cari
src/lib/sheetsStore      dokumen di Sheets (chunk 48.000 karakter/sel, konflik)
src/lib/assetsStore      gambar di Sheets (tab assets)
src/lib/compileClient    memilih jalur compile (publik / langsung ke compiler sendiri)
compiler-server/         compiler sendiri (Docker, untuk Hugging Face Spaces)
```
