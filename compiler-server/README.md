# Compiler LaTeX sendiri

Server kecil (Node, tanpa dependensi npm) + TeX Live, dipakai LaTeX Studio untuk dokumen besar.
Hugging Face Docker Spaces sudah berbayar; berikut pilihan lain. Pilih salah satu.

Rahasia yang dipakai semuanya sama di mana pun Anda deploy:

| Variabel | Fungsi |
|---|---|
| `COMPILER_TOKEN` | Wajib. String acak panjang; samakan dengan `COMPILER_TOKEN` di Vercel |
| `ALLOWED_ORIGIN` | Alamat aplikasi Anda, mis. `https://minetex.vercel.app` (tanpa garis miring di akhir) |
| `COMPILE_TIMEOUT_MS` | Batas waktu compile (default 120000) |
| `MAX_PARALLEL` | Compile bersamaan maksimum (default 2); lebihnya dijawab 429 |

Setelah deploy, cek `https://<alamat-compiler>/health` → `{"ok":true}`, lalu di Vercel isi `COMPILER_URL=https://<alamat-compiler>` dan `COMPILER_TOKEN`, dan Redeploy.

## Pilihan A: Render (gratis, tanpa kartu menurut halaman harga mereka)

1. Push proyek ini ke GitHub.
2. render.com → New → **Web Service** → pilih repo → **Root Directory**: `compiler-server`, Language/Runtime: **Docker**, Instance type: **Free**.
3. Environment: tambahkan `COMPILER_TOKEN` dan `ALLOWED_ORIGIN`. Health Check Path: `/health`.
4. Deploy (build pertama beberapa menit; image TeX Live besar).

Batasan paket gratis: RAM 512 MB (dokumen sangat besar bisa kehabisan memori; jika compile gagal tanpa pesan LaTeX, itu kemungkinan penyebabnya), tidur setelah ±15 menit tanpa lalu lintas dan butuh ±1 menit untuk bangun, 750 jam per bulan. Aplikasi membangunkannya otomatis saat editor dibuka.

## Pilihan B: Google Cloud Run (paling andal, butuh kartu untuk membuat billing account)

Ada kuota gratis bulanan (±180.000 vCPU-detik, 360.000 GiB-detik, 2 juta permintaan); lebih dari itu ditagih. Satu compile dokumen besar memakai beberapa detik sampai puluhan detik, jadi untuk pemakaian pribadi biasanya di dalam kuota. Penyimpanan image di Artifact Registry bisa menimbulkan biaya kecil. Cek halaman harga Cloud Run dan wilayah yang mendapat kuota gratis sebelum memilih region; saya belum memverifikasi ini.

```bash
gcloud run deploy latex-compiler --source compiler-server --region us-central1 \
  --memory 2Gi --cpu 2 --timeout 300 --concurrency 2 --max-instances 1 \
  --allow-unauthenticated \
  --set-env-vars COMPILER_TOKEN=<acak-panjang>,ALLOWED_ORIGIN=https://minetex.vercel.app
```

`--max-instances 1` membatasi biaya. `--allow-unauthenticated` aman karena compiler sendiri meminta tiket/token.

## Pilihan C: Komputer sendiri (gratis, tanpa kartu; hanya aktif saat komputer menyala)

Jika Mac Anda sudah punya TeX (MacTeX/BasicTeX), jalankan langsung tanpa Docker:

```bash
COMPILER_TOKEN=<acak-panjang> ALLOWED_ORIGIN=https://minetex.vercel.app PORT=8080 node compiler-server/server.mjs
```

lalu buka ke internet dengan terowongan gratis, mis. `cloudflared tunnel --url http://localhost:8080` (alamat `https://....trycloudflare.com` berubah tiap dijalankan, sehingga `COMPILER_URL` di Vercel harus diganti tiap kali) atau Cloudflare Tunnel bernama bila Anda punya domain. Cocok untuk sesi kerja, bukan untuk selalu aktif.

## Pilihan D: VM gratis (Oracle Cloud Always Free)

Selalu menyala dan RAM lega, tetapi Anda mengelola server sendiri (Docker, HTTPS lewat reverse proxy, pembaruan). Build image dengan `docker build -t latex-compiler compiler-server`, jalankan dengan `-p 8080:8080 -e COMPILER_TOKEN=... -e ALLOWED_ORIGIN=...`, dan beri alamat HTTPS.
