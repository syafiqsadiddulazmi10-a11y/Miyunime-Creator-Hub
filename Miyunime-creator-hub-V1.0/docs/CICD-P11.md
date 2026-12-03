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
| `v1.0_dev` | Tempat menambah fitur dan **memperbaiki bug tertentu** (kondisi "on running, under testing") | Satu commit fokus pada satu bug. Tulis tes yang gagal dulu, baru perbaiki. Semua tes harus hijau | Build + test + **deploy otomatis ke Live** + smoke test |
| `v1.1` | Versi berikutnya, dipotong dari `v1.0` setelah rilis | Versi `1.1.0`, rencana di `CHANGELOG.md` | Build + test (deploy menyusul bila diperlukan) |

## 2. Alur pipeline (`.github/workflows/ci-cd.yml`)

```
push ke v1.0_dev
   │
   ▼
[1 Install: npm ci] → [2 Build: npm run build] → [3 Unit test: gerbang minimal 200 tes]
                                                         │ semua lulus?
                                              ┌──────────┴───────────┐
                                             YA                     TIDAK
                                              ▼                       ▼
                            [4 Deploy ke Fly.io (live)]        pipeline MERAH
                                              ▼                deploy DILEWATI
                            [5 Smoke test /healthz]            versi live TIDAK berubah
                                              ▼
                                   LIVE, siap dites
```

Gerbang tes (`npm run test:gate`, `scripts/test-gate.mjs`) menolak jika:
1. ada tes yang **gagal, dibatalkan, atau dilewati**, atau
2. jumlah tes **kurang dari 200** (supaya tes tidak bisa dikurangi agar tampak hijau).

Saat ini ada **421 tes** (259 unit table-driven, 79 matriks otorisasi, 77 tes integrasi dan keamanan, 6 regresi bug).

## 3. Kalau pipeline gagal: apa efeknya?

Diperagakan dengan `scripts/pipeline-local.sh`, yang menjalankan tahapan yang sama di komputer lokal dan "men-deploy" ke folder live simulasi.

| Skenario | Yang terjadi | Versi live | Bukti |
|----------|--------------|------------|-------|
| **A. Semua hijau** (421 lulus) | Install, build, test, deploy, smoke test semuanya OK | Berubah ke versi baru (`(belum ada)` menjadi `762bc08`) | [pipeline-A-hijau.txt](bukti/p11/pipeline-A-hijau.txt) |
| **B. Bug disisipkan** (aturan keterlambatan kuota sengaja diubah `<` menjadi `<=`) | Tahap "Unit test" **MERAH**: **2 tes gagal**, dari tes lama dan tes unit baru. Tahap deploy dan smoke test **DILEWATI** | **Tidak berubah** (`762bc08`). Pengguna tetap memakai versi hijau terakhir | [pipeline-B-merah-bug.txt](bukti/p11/pipeline-B-merah-bug.txt) |
| **C. Tes dikurangi** (tiga berkas tes dihapus, sisa tes semua lulus) | Tahap "Unit test" **MERAH** meski tidak ada tes yang gagal, karena jumlah tes di bawah 200 | **Tidak berubah** | [pipeline-C-merah-kurang-tes.txt](bukti/p11/pipeline-C-merah-kurang-tes.txt) |

Di GitHub Actions, efek yang sama terlihat sebagai: job `build-test` berstatus merah (tanda silang), job `deploy` berstatus **Skipped** (abu-abu), dan commit/PR menampilkan tanda silang merah. Jika Pull Request ke `v1.0` dibuat dan branch protection aktif, tombol **Merge diblokir**.

Efek pada tim: bug tidak sampai ke pengguna, pelakunya langsung tahu tes mana yang gagal (log dan artefak `test-results`), dan memperbaikinya cukup dengan commit baru yang membuat pipeline hijau lagi.

## 4. Menyiapkan di GitHub dan Fly.io

**Catatan jujur:** workflow ini **belum pernah dijalankan di GitHub** dari lingkungan saya, dan deploy via Actions ke Fly belum diuji. Struktur dan skrip pendukungnya sudah diuji secara lokal (lihat bagian 3). Jika ada langkah yang merah pertama kali, kirim teks lognya.

1. **Buat token deploy Fly** (di terminal yang sudah `fly auth login`):
   ```powershell
   fly tokens create deploy -a miyunime-creator-hub
   ```
   Salin seluruh keluaran tokennya.
2. **GitHub → repo → Settings → Secrets and variables → Actions → New repository secret:** nama `FLY_API_TOKEN`, isi token tadi.
3. **Settings → Environments → New environment:** nama `live` (opsional: tambahkan *required reviewers* bila ingin persetujuan manual sebelum deploy).
4. (Opsional) **Variables:** `FLY_APP` jika nama aplikasi Fly bukan `miyunime-creator-hub`.
5. **Buat branch** dari clone repo Anda:
   ```bash
   git checkout main                # atau branch utama Anda
   git checkout -b v1.0 && git push -u origin v1.0
   git checkout -b v1.0_dev
   # salin isi zip ke repo (timpa), lalu:
   git add -A && git commit -m "ci: gerbang 200 tes + workflow CI-CD" && git push -u origin v1.0_dev
   ```
   Push ke `v1.0_dev` memicu pipeline. Pantau di tab **Actions**.
6. **Branch protection** (Settings → Branches → Add rule) untuk `v1.0` dan `v1.1`: centang *Require a pull request before merging* dan *Require status checks to pass* (pilih `Build dan unit test (gerbang minimal 200 tes)`).
7. **Merge rilis dan buat v1.1** setelah `v1.0_dev` hijau dan sudah dites:
   ```bash
   git checkout v1.0 && git merge --no-ff v1.0_dev -m "release: v1.0.1" && git tag v1.0.1 && git push origin v1.0 --tags
   git checkout -b v1.1 && git push -u origin v1.1
   ```
   (Idealnya lewat Pull Request di GitHub agar pemeriksaan hijau tercatat.)

## 5. Screenshot yang perlu Anda ambil sendiri (bukti progres)

Gambar di `docs/bukti/p11/*.png` adalah **render dari keluaran terminal lokal**, bukan tangkapan layar GitHub atau Fly. Untuk tugas, ambil tangkapan layar asli berikut, tiap gambar memperlihatkan **nama akun dan waktu** yang terlihat:

| No | Layar | Membuktikan |
|----|-------|-------------|
| 1 | GitHub → daftar branch (`v1.0`, `v1.0_dev`, `v1.1`) | Strategi branch dijalankan |
| 2 | Riwayat commit `v1.0_dev` (pesan `test(BUG-...)` lalu `fix(BUG-...)`) | Progres bug demi bug |
| 3 | Actions: run **hijau** dengan job `build-test` dan `deploy` sama-sama centang hijau | Auto build → deploy |
| 4 | Halaman ringkasan run (Summary) dengan hasil tes `tests 421, pass 421, fail 0` | Semua UT lulus |
| 5 | Actions: run **merah** (setelah Anda sengaja merusak satu tes) dengan job `deploy` berstatus **Skipped** | Efek gagal |
| 6 | Browser di `https://miyunime-creator-hub.fly.dev/healthz` menampilkan `{"Status":"ok"}`, dan layar login aplikasi | Aplikasi live |
| 7 | Dashboard Fly → Monitoring/Machines menampilkan release baru | Deploy benar-benar terjadi |
| 8 | Pull Request ke `v1.0` dengan centang hijau "All checks have passed" | Gerbang sebelum merge |

Untuk gambar 5, buat branch percobaan (misalnya `v1.0_dev` dengan satu tes diubah menjadi `assert.equal(1, 2)`), push, ambil screenshot, lalu **revert** commit itu supaya live kembali hijau.

## 6. Batasan yang perlu diketahui

- Folder "live" pada `pipeline-local.sh` adalah **simulasi** (menyalin `dist/` dan menjalankan smoke test), bukan Fly.io sungguhan.
- Smoke test hanya memeriksa `/healthz`. Pengujian fungsional di live masih manual (itu tahap "siap dilakukan testing").
- Deploy Fly memakai satu mesin dengan volume SQLite, jadi tidak ada deploy tanpa downtime. Pengguna bisa terputus beberapa detik saat mesin diganti.
- Database di volume tidak diubah oleh deploy. Seed hanya dijalankan manual dan tidak otomatis (menimpa data).
