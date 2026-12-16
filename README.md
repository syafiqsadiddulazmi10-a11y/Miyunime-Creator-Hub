# Miyunime-Creator-Hub

Aplikasi web untuk mengelola para **content creator Miyunime** (media Instagram). Creator menginput rencana konten **sebelum diupload** dan melengkapi data **setelah diupload**, sehingga tim dapat memastikan setiap creator memenuhi **kuota postingan** yang telah ditetapkan.

Status: **MVP lengkap, siap deploy ke Vercel (v1.0.2)**. 475 tes otomatis lulus (gerbang minimal 200), 32 pemeriksaan UI di browser lulus. Rincian di [`checklist_mvp.md`](miyunime-creator-hub/checklist_mvp.md).

## Daftar Isi

- [Mulai cepat (fresh clone)](#mulai-cepat-fresh-clone)
- [Akses aplikasi dan akun demo](#akses-aplikasi-dan-akun-demo)
- [Konfigurasi](#konfigurasi)
- [Deploy ke Vercel](#deploy-ke-vercel)
- [Memastikan semuanya jalan dari nol](#memastikan-semuanya-jalan-dari-nol)
- [Kontribusi dan pull request](#kontribusi-dan-pull-request)
- [Dokumen lain](#dokumen-lain)
- [Latar belakang, fitur, peran, alur, kuota, struktur data](#latar-belakang)
- [Tech stack dan struktur folder](#tech-stack)

---

## Mulai cepat (fresh clone)

Prasyarat: **Node.js 22.18 atau lebih baru** (`node -v`) dan Git. Secara lokal tidak perlu database terpisah dan tidak perlu `.env`: tanpa variabel Turso, data disimpan di berkas SQLite `data/miyunime.db`.

```bash
git clone https://github.com/<username>/Miyunime-Creator-Hub.git
cd Miyunime-Creator-Hub/miyunime-creator-hub

npm install       # memasang @libsql/client (hanya dipakai saat TURSO_DATABASE_URL diatur, mis. di Vercel)
npm run build     # periksa sintaks UI, muat semua modul, susun paket dist/
npm test          # 475 tes, harapannya: pass 475, fail 0
npm run seed      # buat data demo + akun
npm start         # jalankan di http://localhost:3000
```

Satu perintah untuk build dan semua tes: `npm run verify`.

> Ganti `<username>` dengan akun GitHub pemilik repo. Langkah di atas sudah dijalankan dari clone bersih, hasilnya di [`docs/bukti/fresh-clone.txt`](miyunime-creator-hub/docs/bukti/fresh-clone.txt) bila berkas itu ada pada rilis Anda.

## Akses aplikasi dan akun demo

Buka **http://localhost:3000**. Kata sandi semua akun demo: `miyunime123`

| Peran | Email | Kondisi data demo |
|-------|-------|-------------------|
| Admin | `admin@miyunime.id` | Melihat semua creator, review, atur kuota, laporan, log aktivitas |
| Creator | `aiko@miyunime.id` | Kuota 3 dari 4, dalam progres |
| Creator | `raka@miyunime.id` | Kuota terpenuhi, 1 konten menunggu review |
| Creator | `sari@miyunime.id` | Terlambat, 1 konten perlu revisi |
| Creator | `dewi@miyunime.id` | Belum punya kuota |

Skenario demo 5 menit: [`HowToRun.md`](miyunime-creator-hub/HowToRun.md) bagian 4. **Jangan memakai kata sandi demo di produksi** (lihat bagian Deploy).

## Konfigurasi

Semua lewat variabel lingkungan, tidak ada berkas konfigurasi.

| Variabel | Bawaan | Fungsi |
|----------|--------|--------|
| `PORT` | `3000` | Port HTTP (1 sampai 65535) |
| `HOST` | `127.0.0.1` | Alamat yang didengarkan `npm start`. Pakai `0.0.0.0` agar bisa diakses dari mesin lain |
| `DATABASE_FILE` | `data/miyunime.db` | Lokasi berkas SQLite untuk lokal/tes (folder dibuat otomatis) |
| `TURSO_DATABASE_URL` | (kosong) | Bila diisi, database memakai Turso/libSQL, bukan SQLite berkas. **Wajib di Vercel** |
| `TURSO_AUTH_TOKEN` | (kosong) | Token akses Turso (rahasia) |
| `CONFIRM_SEED` | (kosong) | Harus `yes` agar `npm run seed` mau menimpa database **remote** |
| `TRUST_PROXY` | (kosong) | Isi bila di belakang proxy tepercaya agar IP klien dibaca dari `X-Forwarded-For` (otomatis aktif di Vercel) |
| `DEMO_PASSWORD` | `miyunime123` | Kata sandi akun yang dibuat `npm run seed` |

Contoh Windows PowerShell: `$env:PORT=4000; npm start`

## Deploy ke Vercel

Arsitektur: halaman statis dilayani CDN Vercel, seluruh API berjalan sebagai satu fungsi serverless, dan data disimpan di **Turso** (SQLite terkelola). SQLite berkas tidak bisa dipakai di Vercel karena disk fungsinya tidak permanen. Aplikasi sengaja gagal keras bila variabel Turso belum diatur.

Ringkasan langkah (panduan lengkap, pemecahan masalah, dan daftar apa yang sudah/belum diuji: [`docs/VERCEL.md`](miyunime-creator-hub/docs/VERCEL.md)):

1. Buat database Turso, simpan URL dan tokennya.
2. `cd miyunime-creator-hub && npm install`, lalu commit `package-lock.json`.
3. Vercel → Add New Project → impor repo → **Root Directory `miyunime-creator-hub`** → isi `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN` → Deploy. Atur **Production Branch** ke `v1.0_dev`.
4. Isi data awal sekali dari komputer Anda: `CONFIRM_SEED=yes TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... DEMO_PASSWORD=... npm run seed`.
5. Cek `https://<proyek>.vercel.app/healthz` lalu login.

**Gerbang tes di build.** Perintah build Vercel (`npm run vercel-build`) menjalankan semua tes lebih dulu. Tes merah atau jumlah tes kurang dari 200 membuat build gagal, dan versi produksi sebelumnya tetap melayani pengguna.

> **Status verifikasi:** semua jalur kode Vercel/Turso diuji otomatis dengan simulasi (klien libSQL tiruan dan pemanggil gaya Vercel). Deploy sungguhan di Vercel dan koneksi ke Turso sungguhan **belum pernah dijalankan** dari lingkungan pengembangan karena tidak ada akses jaringan dan akun.

### Alternatif: server Node sendiri
`npm start` (atau `node src/server-main.ts` dari `dist/` hasil `npm run build`) di server Linux dengan SQLite berkas, di belakang reverse proxy HTTPS. Atur `TRUST_PROXY=1` bila IP klien dibaca dari proxy. Folder `data/` harus dicadangkan.

### Checklist produksi
- [ ] HTTPS aktif (otomatis di Vercel)
- [ ] `DEMO_PASSWORD` kuat saat seed, atau ganti sandi akun demo (belum ada fitur ganti sandi)
- [ ] Token Turso hanya di Environment Variables Vercel, tidak pernah di repo
- [ ] Database Turso terpisah untuk Preview Deployment
- [ ] Pembatas laju tambahan untuk rute selain login (risiko R5 di [`docs/SECURITY.md`](miyunime-creator-hub/docs/SECURITY.md))

## Memastikan semuanya jalan dari nol

Skrip berikut melakukan clone bersih ke folder sementara, lalu install, build, tes, jalankan dari sumber dan dari `dist/`, build fungsi Vercel, dan memeriksa health, login, dashboard, serta header keamanan. Exit code 0 berarti semua lulus.

```bash
bash miyunime-creator-hub/scripts/verify-fresh-clone.sh https://github.com/<username>/Miyunime-Creator-Hub.git main
# opsional: E2E=1 untuk uji UI Playwright
```

CI GitHub Actions (`.github/workflows/ci-cd.yml`) menjalankan install, build, build fungsi Vercel, dan unit test (gerbang minimal 200 tes) pada setiap push dan pull request, sebagai umpan balik cepat di GitHub. Deploy dilakukan oleh integrasi Git Vercel, dengan gerbang tes di dalam build-nya. Penjelasan strategi branch dan efek kegagalan: [`docs/CICD-P11.md`](miyunime-creator-hub/docs/CICD-P11.md).

## Kontribusi dan pull request

```bash
git checkout -b fitur/nama-fitur
# ...ubah kode...
cd miyunime-creator-hub && npm run verify      # build + semua tes harus hijau
git add -A && git commit -m "feat: deskripsi singkat"
git push origin fitur/nama-fitur
```

Buka Pull Request ke `main`; templat checklist akan muncul otomatis (`.github/pull_request_template.md`). Merge hanya bila CI hijau.

## Dokumen lain

| Dokumen | Isi |
|---------|-----|
| [`HowToRun.md`](miyunime-creator-hub/HowToRun.md) | Petunjuk menjalankan, skenario demo, pemecahan masalah |
| [`checklist_mvp.md`](miyunime-creator-hub/checklist_mvp.md) | Checklist seluruh fitur MVP dan status pengujiannya |
| [`docs/SECURITY.md`](miyunime-creator-hub/docs/SECURITY.md) | Hasil uji keamanan, temuan, risiko sisa, catatan perubahan |
| [`docs/LOG-DAN-GALAT.md`](miyunime-creator-hub/docs/LOG-DAN-GALAT.md) | Contoh log aman, penyebab galat, tindakan perbaikan |
| [`docs/VERCEL.md`](miyunime-creator-hub/docs/VERCEL.md) | Deploy ke Vercel + Turso, pemecahan masalah, status pengujian |
| [`docs/CICD-P11.md`](miyunime-creator-hub/docs/CICD-P11.md) | Strategi branch, pipeline, efek kegagalan, daftar screenshot |
| [`docs/BUGS-P11.md`](miyunime-creator-hub/docs/BUGS-P11.md) | Laporan BUG-001..003 dengan bukti merah ke hijau |
| [`docs/PR-MVP.md`](miyunime-creator-hub/docs/PR-MVP.md) | Deskripsi pull request MVP final |

---

## Latar Belakang

Miyunime memiliki banyak content creator yang memposting konten di Instagram. Pemantauan kuota posting secara manual (lewat chat atau spreadsheet terpisah) sulit dilacak dan rawan terlewat. Aplikasi ini menyatukan seluruh proses dalam satu tempat.

## Tujuan

- Menyediakan satu tempat bagi creator untuk mencatat konten **pra-upload** dan **pasca-upload**.
- Memudahkan admin memantau progres kuota tiap creator secara real-time.
- Mengurangi kelalaian posting dan mempermudah evaluasi kinerja periodik.

## Fitur Utama

**Untuk Creator**
- Input rencana konten (judul/topik, caption, format, jadwal upload, tautan aset/draft).
- Update status konten setelah diupload (tautan postingan Instagram, tanggal & jam upload).
- Dashboard progres kuota pribadi (terpenuhi / tersisa / terlambat).
- Riwayat konten per periode.

**Untuk Admin / Editor**
- Dashboard ringkasan seluruh creator (siapa yang sudah, belum, atau hampir memenuhi kuota).
- Review dan persetujuan konten pra-upload (opsional).
- Pengaturan kuota per creator atau per periode (mingguan/bulanan).
- Filter dan pencarian konten berdasarkan creator, status, format, dan tanggal.
- Ekspor laporan (CSV/Excel).

**Umum**
- Autentikasi dan otorisasi berbasis peran.
- Notifikasi/pengingat mendekati tenggat kuota.
- Log aktivitas perubahan status konten.

## Peran Pengguna

| Peran | Hak Akses |
|-------|-----------|
| **Super Admin** | Kelola seluruh data, pengguna, dan pengaturan kuota |
| **Admin / Editor** | Pantau kuota, review konten, buat laporan |
| **Creator** | Input dan update konten miliknya sendiri, lihat progres kuota pribadi |

## Alur Kerja Konten

```
[Draft] → [Diajukan] → [Disetujui] → [Terjadwal] → [Sudah Diupload]
                ↓
            [Revisi]
```

1. **Draft** – Creator mulai mencatat ide/rencana konten.
2. **Diajukan** – Creator mengirim konten untuk direview (jika review diaktifkan).
3. **Revisi / Disetujui** – Admin memberi masukan atau menyetujui.
4. **Terjadwal** – Konten siap dengan tanggal upload.
5. **Sudah Diupload** – Creator mengisi tautan postingan Instagram dan waktu upload aktual.

> Hanya konten berstatus **Sudah Diupload** yang dihitung untuk pemenuhan kuota.

## Aturan Kuota

- Kuota ditentukan per creator dan per periode (contoh: 5 postingan/minggu).
- Konten dihitung terpenuhi jika status **Sudah Diupload** dan tautan postingan valid.
- Status kuota: `Terpenuhi`, `Dalam Progres`, `Terlambat`.
- Aturan detail (jenis konten yang dihitung, toleransi keterlambatan, dll.) dapat disesuaikan oleh admin.

## Struktur Data

Gambaran entitas utama (dapat disesuaikan):

- **users** – id, nama, email, password_hash, role, instagram_handle
- **quotas** – id, user_id, periode (mingguan/bulanan), jumlah_target, tanggal_mulai, tanggal_selesai
- **contents** – id, user_id, judul, caption, format (feed/reels/story/carousel), status, jadwal_upload, link_draft, link_instagram, uploaded_at, catatan
- **content_reviews** – id, content_id, reviewer_id, status, komentar, created_at
- **activity_logs** – id, user_id, aksi, target, created_at

## Tech Stack

- **Frontend:** HTML, CSS, dan JavaScript biasa (tanpa build), panel per peran
- **Backend:** Node.js 22.x (`node:http`), TypeScript dijalankan langsung oleh Node (lokal/tes) dan dikonversi ke JavaScript saat build untuk Vercel
- **Database:** akses selalu async lewat adapter `Db`: SQLite berkas (`node:sqlite`) untuk lokal/tes, **Turso/libSQL** untuk Vercel (dialek SQL sama)
- **Autentikasi:** email dan kata sandi (hash scrypt), token sesi 12 jam, otorisasi per peran, pembatas brute force
- **Pengujian:** `node:test` (475 tes: unit, integrasi, 15 tes keamanan, matriks otorisasi, adapter Turso tiruan, fungsi Vercel) dan uji UI Playwright (32 pemeriksaan)
- **Deployment:** Vercel (CDN statis + 1 fungsi serverless) + Turso; alternatif server Node sendiri

## Struktur Folder

```
Miyunime-Creator-Hub/
├── .github/            CI/CD (ci-cd.yml) dan templat pull request
└── miyunime-creator-hub/
    ├── api/            fungsi serverless Vercel ([...path].js)
    ├── src/            server, aturan bisnis, adapter database, logger, seed
    ├── public/         UI (index.html, panel per fitur)
    ├── test/           pengujian otomatis (node:test)
    ├── test-e2e/       uji UI Playwright
    ├── scripts/        build.mjs, build-vercel.mjs, test-gate.mjs, verify-fresh-clone.sh, log-samples.sh
    ├── vercel.json     konfigurasi Vercel (build, header keamanan, rewrite)
    ├── docs/           brief fitur, keamanan, log, bukti verifikasi
    ├── HowToRun.md
    └── checklist_mvp.md
```

## Roadmap

- [x] Autentikasi dan manajemen peran (Admin, Creator)
- [x] CRUD konten pra-upload dan pasca-upload
- [x] Pengaturan kuota per creator/periode
- [x] Dashboard progres kuota (creator & admin)
- [x] Alur review dan persetujuan konten
- [x] Pengingat kuota (di dalam aplikasi) dan log aktivitas
- [x] Ekspor laporan CSV (dibuka di Excel/Sheets)
- [x] Hardening keamanan (header, CSP, pembatas login, log aman)
- [ ] Pengingat lewat email/push, ekspor `.xlsx`, peran Super Admin dan manajemen pengguna _(pasca-MVP)_
- [ ] Cookie `HttpOnly` untuk sesi, ganti kata sandi _(pasca-MVP)_
- [ ] Integrasi Instagram Graph API untuk verifikasi postingan otomatis _(opsional)_

## Lisensi

Proyek ini bersifat internal untuk **Miyunime**.
