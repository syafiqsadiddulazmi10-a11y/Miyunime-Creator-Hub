# Deploy ke Vercel (dengan Turso)

## 1. Arsitektur

```
Browser ──► Vercel CDN: public/ (HTML, CSS, JS statis, header keamanan dari vercel.json)
   │
   └─ /api/*, /healthz ──► 1 fungsi serverless: api/[...path].js ──► lib/*.js ──► Turso (SQLite terkelola, lewat HTTPS)
```

- **Mengapa Turso, bukan SQLite berkas?** Disk fungsi Vercel tidak permanen dan terpisah per instance, jadi SQLite berkas akan menghilangkan data atau membuatnya berbeda-beda. Turso memakai dialek SQL yang sama dengan SQLite, sehingga query aplikasi tidak berubah. Di Vercel tanpa variabel Turso, aplikasi **sengaja gagal keras** dengan pesan yang jelas, bukan diam-diam memakai disk sementara.
- **Fungsi dan build.** `npm run build:vercel` mengubah `src/*.ts` menjadi JavaScript biasa di `lib/` (Vercel tidak perlu mengompilasi TypeScript). `lib/` dihasilkan saat build dan tidak di-commit.
- **Gerbang tes ada di dalam build.** Perintah build Vercel adalah `npm run vercel-build` = `test:gate` lalu `build:vercel`. Tes merah atau jumlah tes < 200 berarti build gagal, deployment berstatus Error, dan **versi produksi sebelumnya tetap melayani pengguna**.
- Data (akun, konten, kuota, sesi, hitungan login gagal) semuanya di Turso, sehingga instance fungsi mana pun melihat data yang sama.

## 2. Langkah deploy

### A. Buat database Turso
Lewat dashboard web Turso, atau CLI (macOS/Linux/WSL):
```bash
turso auth login
turso db locations                                   # pilih lokasi terdekat dengan region fungsi (vercel.json: sin1 = Singapura)
turso db create miyunime --location sin
turso db show miyunime --url                         # contoh: libsql://miyunime-akun.turso.io
turso db tokens create miyunime                      # salin token yang tampil
```
Simpan URL dan token. **Token ini rahasia**: jangan di-commit dan jangan ditempel di chat atau issue.

### B. Siapkan repo
```bash
cd miyunime-creator-hub
npm install                       # memasang @libsql/client dan membuat package-lock.json
git add package-lock.json && git commit -m "chore: lockfile" && git push
```
Lockfile belum ada di paket ini (tidak bisa dibuat tanpa internet), jadi langkah ini wajib sekali.

### C. Buat proyek di Vercel
1. Vercel → **Add New → Project** → impor repo GitHub Anda.
2. **Root Directory:** `miyunime-creator-hub`. **Framework Preset:** Other. Perintah install, build, dan output sudah diatur di `vercel.json`.
3. **Environment Variables** (centang Production dan Preview):
   - `TURSO_DATABASE_URL` = URL dari langkah A
   - `TURSO_AUTH_TOKEN` = token dari langkah A
4. **Deploy.**
5. **Settings → Git → Production Branch:** isi `v1.0_dev` agar push ke branch itu menjadi versi live (bawaannya `main`). Branch lain menghasilkan Preview Deployment.

### D. Isi data awal (sekali, dari komputer Anda)
PowerShell:
```powershell
$env:TURSO_DATABASE_URL='libsql://miyunime-akun.turso.io'
$env:TURSO_AUTH_TOKEN='token-anda'
$env:CONFIRM_SEED='yes'                 # pengaman: seed MENGHAPUS semua data di database itu
$env:DEMO_PASSWORD='sandi-kuat-anda'
npm run seed
```
Bash/macOS/Linux: awali perintah dengan `TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... CONFIRM_SEED=yes DEMO_PASSWORD=... npm run seed`.
Seed tidak perlu restart apa pun: aplikasi di Vercel langsung melihat akun barunya. Tanpa `CONFIRM_SEED=yes`, seed ke database remote menolak berjalan.

### E. Verifikasi
1. Buka `https://<nama-proyek>.vercel.app/healthz`: harus `{"Status":"ok"}`.
2. Buka halaman utama, login `admin@miyunime.id` dengan sandi dari langkah D.

## 3. Cara kerja gerbang tes di Vercel
| Kondisi | Yang terjadi | Versi live |
|---------|--------------|------------|
| Semua tes lulus (minimal 200) | Build selesai, deployment Ready, dipromosikan ke Production | Berubah |
| Ada tes gagal, atau tes < 200 | `vercel-build` berhenti di `test:gate`, deployment berstatus **Error** | **Tidak berubah** |

Untuk memperagakan: di branch `v1.0_dev`, ubah satu tes menjadi `assert.equal(1, 2)`, push, lihat deployment Error di tab Deployments (log build memuat tabel "GERBANG TES"), lalu revert commit itu.

## 4. Operasional
- **Rollback:** Vercel → Deployments → pilih deployment hijau sebelumnya → Promote/Instant Rollback.
- **Log:** Vercel → proyek → Logs, atau `vercel logs`. Formatnya JSON satu baris, arti tiap kejadian di [LOG-DAN-GALAT.md](LOG-DAN-GALAT.md). Galat 500 yang dilihat pengguna membawa `ErrorId` yang bisa dicari di log.
- **Preview Deployment:** gunakan database Turso terpisah untuk scope Preview agar uji coba tidak menyentuh data live.
- **Reset hitungan login gagal:** `turso db shell miyunime "DELETE FROM LoginAttempt"`.

## 5. Pemecahan masalah
| Gejala | Penyebab dan solusi |
|--------|---------------------|
| Build Error di tahap `test:gate` | Ada tes gagal atau jumlah tes < 200. Baca tabel "GERBANG TES" di log build |
| Build Error di `test:gate`: 6 tes `BUG-001a..f` gagal hanya di Vercel | Env deployment bocor ke tes (BUG-004). Pastikan `scripts/clean-env.mjs` ada dan dipakai `test-gate.mjs`. **Jangan** mengatur `CONFIRM_SEED` di Vercel |
| Build Error: `Cannot find module '@libsql/client'` atau lockfile tidak sinkron | Langkah B belum dijalankan. Jalankan `npm install` dan commit `package-lock.json` |
| `/healthz` menjawab 503 | `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` belum diatur, salah, atau terlewat di scope Production. Cek di Logs: cari `HEALTH_FAILED` |
| Login 500 dengan ErrorId | Cari ErrorId di Logs. Penyebab umum: variabel Turso salah atau token kedaluwarsa |
| Login selalu "Email atau kata sandi salah" | Seed (langkah D) belum dijalankan ke database yang sama dengan yang diatur di Vercel |
| "Terlalu banyak percobaan masuk yang gagal" | Batas 5 gagal per 15 menit per IP dan email. Tunggu, atau reset (bagian 4) |
| Halaman tampil tetapi tombol tidak berfungsi dan konsol menampilkan pelanggaran CSP | Jangan menambah skrip atau gaya inline. Semua skrip harus berkas di `public/` |

## 6. Yang sudah dan belum diuji
**Sudah diuji (lokal, otomatis, 475 tes):**
- Seluruh aplikasi di atas adapter `LibsqlDb` memakai **klien libSQL tiruan** di atas SQLite: login, konten, review, kuota, laporan, seed atomik, pembatas login yang dibagi antar instance, galat 500 aman.
- Fungsi Vercel yang dipanggil seperti runtime Vercel (server HTTP yang meneruskan `req, res`): koneksi dibuka sekali per instance, gagal lalu mencoba lagi, body yang sudah di-parse (`req.body`), IP dari header proxy.
- Hasil `build:vercel` berjalan sebagai JavaScript biasa (`--no-experimental-strip-types`) dan tidak memuat `node:sqlite`.
- Konsistensi `vercel.json` (header keamanan sama dengan yang dikirim fungsi, rewrite, entri fungsi).

**Belum diuji (butuh akun dan jaringan yang tidak tersedia di lingkungan pengembangan):**
- Deploy sungguhan di Vercel, termasuk: perilaku `req.url` pada fungsi catch-all `api/[...path].js`, rewrite `/healthz`, dan penerapan header di CDN.
- Koneksi ke Turso sungguhan memakai `@libsql/client/web` (versi `^0.14.0`). Tiruan saya mengikuti bentuk API yang didokumentasikan, tetapi bukan klien asli.
- Latensi: setiap query adalah satu permintaan HTTPS ke Turso, dan dashboard admin menjalankan beberapa query per creator. Cold start juga menjalankan pembuatan skema satu kali.

Jika deploy pertama gagal, kirim **teks** log build atau log fungsi dari Vercel (bukan tangkapan layar) supaya penyebabnya bisa ditentukan dari bukti.
