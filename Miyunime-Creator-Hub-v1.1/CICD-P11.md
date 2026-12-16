# P11: Branch, Pipeline CI/CD, dan Efek Kegagalan

## 1. Strategi branch

```
v1.0 ──●────────────────────────●── tag v1.0.1 ──────┐   stabil / release
        \                      /                      \
v1.0_dev ●─●─●─●─●─●─●─●─●────●   (bug fix + fitur)     \
          merah→hijau per bug   │                         \
                                └─ push = build → test → deploy Live      v1.1 ──●──  versi berikutnya (dipotong dari v1.0)
```

| Branch | Fungsi | Aturan | Pipeline |
|--------|--------|--------|----------|
| `v1.0` | Versi stabil yang dirilis | Hanya menerima merge dari `v1.0_dev` lewat Pull Request yang **hijau**. Diberi tag `v1.0.x` | Build + test |
| `v1.0_dev` | Tempat menambah fitur dan **memperbaiki bug tertentu** (kondisi "on running, under testing"). Diatur sebagai *Production Branch* di Vercel | Satu commit fokus pada satu bug. Tulis tes yang gagal dulu, baru perbaiki. Semua tes harus hijau | Build + test (CI) dan **deploy otomatis ke Live oleh Vercel** dengan gerbang tes di dalam build |
| `v1.1` | Versi berikutnya, dipotong dari `v1.0` setelah rilis | Versi `1.1.0`, rencana di `CHANGELOG.md` | Build + test (deploy menyusul bila diperlukan) |

## 2. Alur pipeline

```
push ke v1.0_dev
   │
   ├──► GitHub Actions (ci-cd.yml): npm install → build → build:vercel → test:gate     (tanda centang/silang di commit dan PR)
   │
   └──► Vercel (Git integration): npm install → "npm run vercel-build"
                                                       │  = test:gate (minimal 200 tes) lalu build:vercel
                                          semua lulus? │
                                       ┌───────────────┴────────────────┐
                                      YA                               TIDAK
                                       ▼                                ▼
                            Deployment Ready → dipromosikan      Deployment ERROR (build gagal)
                            ke Production (LIVE)                 versi Production sebelumnya TETAP live
                                       ▼
                            cek /healthz → siap dites
```

Gerbang tes (`npm run test:gate`, `scripts/test-gate.mjs`) menolak jika:
1. ada tes yang **gagal, dibatalkan, atau dilewati**, atau
2. jumlah tes **kurang dari 200** (supaya tes tidak bisa dikurangi agar tampak hijau).

Gerbang berada **di dalam build Vercel** (bukan hanya di GitHub), jadi tidak ada jalan untuk men-deploy kode yang tesnya merah, termasuk lewat tombol Redeploy. Saat ini ada **475 tes** (259 unit table-driven, 79 matriks otorisasi, 54 tes adapter Turso dan fungsi Vercel, 77 tes integrasi dan keamanan, 6 regresi bug).

## 3. Kalau pipeline gagal: apa efeknya?

Diperagakan dengan `scripts/pipeline-local.sh`, yang menjalankan tahapan yang sama di komputer lokal dan "men-deploy" ke folder live simulasi.

| Skenario | Yang terjadi | Versi live | Bukti |
|----------|--------------|------------|-------|
| **A. Semua hijau** (421 lulus) | Install, build, test, deploy, smoke test semuanya OK | Berubah ke versi baru (`(belum ada)` menjadi `762bc08`) | [pipeline-A-hijau.txt](bukti/p11/pipeline-A-hijau.txt) |
| **B. Bug disisipkan** (aturan keterlambatan kuota sengaja diubah `<` menjadi `<=`) | Tahap "Unit test" **MERAH**: **2 tes gagal**, dari tes lama dan tes unit baru. Tahap deploy dan smoke test **DILEWATI** | **Tidak berubah** (`762bc08`). Pengguna tetap memakai versi hijau terakhir | [pipeline-B-merah-bug.txt](bukti/p11/pipeline-B-merah-bug.txt) |
| **C. Tes dikurangi** (tiga berkas tes dihapus, sisa tes semua lulus) | Tahap "Unit test" **MERAH** meski tidak ada tes yang gagal, karena jumlah tes di bawah 200 | **Tidak berubah** | [pipeline-C-merah-kurang-tes.txt](bukti/p11/pipeline-C-merah-kurang-tes.txt) |

Di GitHub, efek yang sama terlihat sebagai job `build-test` merah (tanda silang) pada commit dan PR; jika branch protection aktif, tombol **Merge diblokir**. Di Vercel, deployment commit itu berstatus **Error** dan Production tetap menunjuk deployment hijau sebelumnya. Peragaan di tabel ini memakai `scripts/pipeline-local.sh` (simulasi lokal tahapan yang sama).

Efek pada tim: bug tidak sampai ke pengguna, pelakunya langsung tahu tes mana yang gagal (log dan artefak `test-results`), dan memperbaikinya cukup dengan commit baru yang membuat pipeline hijau lagi.

## 4. Menyiapkan di GitHub dan Vercel

**Catatan jujur:** workflow dan integrasi Vercel **belum pernah dijalankan** dari lingkungan saya. Yang sudah diuji: seluruh perintahnya secara lokal, plus simulasi jalur Vercel/Turso (lihat [VERCEL.md](VERCEL.md) bagian 6). Jika ada langkah yang merah pertama kali, kirim teks lognya.

1. **Deploy ke Vercel** mengikuti [VERCEL.md](VERCEL.md) bagian 2 (Turso, `npm install` + commit lockfile, impor proyek dengan Root Directory `miyunime-creator-hub`, variabel lingkungan, **Production Branch = `v1.0_dev`**, seed).
2. **Buat branch** dari clone repo Anda:
   ```bash
   git checkout main                # atau branch utama Anda
   git checkout -b v1.0 && git push -u origin v1.0
   git checkout -b v1.0_dev
   # salin isi zip ke repo (timpa), lalu:
   cd miyunime-creator-hub && npm install && cd ..    # membuat package-lock.json
   git add -A && git commit -m "feat: siap Vercel (adapter Turso, fungsi serverless, gerbang tes)" && git push -u origin v1.0_dev
   ```
   Push ke `v1.0_dev` memicu CI di tab **Actions** dan build di Vercel.
3. **Branch protection** (Settings → Branches → Add rule) untuk `v1.0` dan `v1.1`: centang *Require a pull request before merging* dan *Require status checks to pass* (pilih `Build dan unit test (gerbang minimal 200 tes)`). Opsional: aktifkan juga pemeriksaan "Vercel" yang muncul di PR.
4. **Merge rilis dan buat v1.1** setelah `v1.0_dev` hijau dan sudah dites di live:
   ```bash
   git checkout v1.0 && git merge --no-ff v1.0_dev -m "release: v1.0.2" && git tag v1.0.2 && git push origin v1.0 --tags
   git checkout -b v1.1 && git push -u origin v1.1
   ```
   (Idealnya lewat Pull Request di GitHub agar pemeriksaan hijau tercatat.)

## 5. Screenshot yang perlu Anda ambil sendiri (bukti progres)

Gambar di `docs/bukti/p11/*.png` adalah **render dari keluaran terminal lokal**, bukan tangkapan layar GitHub atau Vercel. Untuk tugas, ambil tangkapan layar asli berikut, tiap gambar memperlihatkan **nama akun dan waktu** yang terlihat:

| No | Layar | Membuktikan |
|----|-------|-------------|
| 1 | GitHub → daftar branch (`v1.0`, `v1.0_dev`, `v1.1`) | Strategi branch dijalankan |
| 2 | Riwayat commit `v1.0_dev` (pesan `test(BUG-...)` lalu `fix(BUG-...)`) | Progres bug demi bug |
| 3 | Actions: run **hijau** untuk job `build-test`; dan di Vercel → Deployments: deployment **Ready** untuk commit yang sama | Auto build → deploy |
| 4 | Halaman ringkasan run (Summary) dengan hasil tes `tests 475, pass 475, fail 0` | Semua UT lulus |
| 5 | Vercel → Deployments: deployment berstatus **Error** (setelah Anda sengaja merusak satu tes) dengan log build memuat tabel "GERBANG TES", sementara Production tetap deployment sebelumnya; plus run Actions merah | Efek gagal |
| 6 | Browser di `https://<proyek>.vercel.app/healthz` menampilkan `{"Status":"ok"}`, dan layar login aplikasi | Aplikasi live |
| 7 | Vercel → Deployments menampilkan commit `v1.0_dev` sebagai Production Current | Deploy benar-benar terjadi |
| 8 | Pull Request ke `v1.0` dengan centang hijau "All checks have passed" | Gerbang sebelum merge |

Untuk gambar 5, buat branch percobaan (misalnya `v1.0_dev` dengan satu tes diubah menjadi `assert.equal(1, 2)`), push, ambil screenshot, lalu **revert** commit itu supaya live kembali hijau.

## 6. Batasan yang perlu diketahui

- Folder "live" pada `pipeline-local.sh` adalah **simulasi** (menyalin `dist/` dan menjalankan smoke test), bukan Vercel sungguhan. Bukti A, B, dan C di `docs/bukti/p11/` dibuat dengan skrip itu.
- Smoke test hanya memeriksa `/healthz`. Pengujian fungsional di live masih manual (itu tahap "siap dilakukan testing").
- Setiap query di Vercel berupa permintaan HTTPS ke Turso, sehingga halaman dengan banyak query (dashboard admin) lebih lambat daripada SQLite lokal. Belum diukur.
- Seed hanya dijalankan manual dan **menimpa seluruh data** di database yang ditunjuk. Preview Deployment sebaiknya memakai database Turso terpisah.
