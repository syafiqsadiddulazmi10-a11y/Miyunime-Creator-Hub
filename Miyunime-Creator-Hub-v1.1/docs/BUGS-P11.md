# Laporan Bug P11 (branch v1.0_dev)

Fokus branch `v1.0_dev`: memperbaiki bug tertentu, setiap bug dibuktikan dengan **tes yang gagal dulu (merah)**, lalu perbaikan membuatnya lulus (hijau).
Hash commit di bawah berasal dari repo simulasi lokal; di repo GitHub Anda hash-nya akan berbeda tetapi urutannya sama (lihat [bukti/p11/riwayat-commit.txt](bukti/p11/riwayat-commit.txt)).

| ID | Ringkasan | Tingkat | Commit merah (tes) | Commit hijau (perbaikan) | Tes regresi |
|----|-----------|---------|--------------------|--------------------------|-------------|
| BUG-001 | Setelah seed, server yang sedang berjalan tidak melihat akun baru, login gagal | Tinggi | `e421df6` (6 gagal) | `c04cc55` | `seed.test.ts` BUG-001a..f |
| BUG-002 | Tombol "Keluar" tampil di halaman login | Rendah | `7646d63` (2 gagal) | `894b698` | `unit-support.test.ts` BUG-002 (4 tes) |
| BUG-003 | Tanggal mulai kuota `2026-10-01Txyz` dianggap valid | Rendah | `106914c` (1 gagal) | `ee0305b` | `unit-quota.test.ts` ParseStartDate |
| BUG-004 | Build Vercel gagal: 6 tes seed (BUG-001a..f) merah hanya di Vercel, hijau di laptop dan GitHub Actions | Tinggi | commit `test(BUG-004)` (1 gagal) | commit `fix(BUG-004)` | `hermetic.test.ts` BUG-004a..f |

## BUG-001: seed menghapus berkas database di bawah server yang sedang berjalan

- **Gejala (dialami nyata di Fly.io):** `fly ssh console -C "node src/seed.ts"` selesai tanpa galat, tetapi login `admin@miyunime.id` tetap "Email atau kata sandi salah".
- **Penyebab:** `seed.ts` memanggil `rmSync(file)` lalu membuat berkas baru di jalur yang sama. Server yang sudah berjalan masih memegang berkas lama yang sudah terhapus, sehingga tidak pernah melihat akun baru sampai di-restart.
- **Reproduksi:** koneksi database dibuka (meniru server), seed dijalankan, lalu jumlah akun dihitung dari koneksi yang sama. Hasil sebelum perbaikan: `actual: 0, expected: 5` ([bukti merah](bukti/p11/bug001-1-MERAH-sebelum-perbaikan.txt)).
- **Perbaikan:** logika seed dipindah ke `src/seed-data.ts` (`SeedDemoData`). Seed kini mengosongkan tabel dan mengisi ulang **di dalam satu transaksi pada berkas yang sama**, tanpa menghapus berkas. Bila gagal di tengah jalan, data lama tetap utuh (ROLLBACK). Ditambah `PRAGMA busy_timeout = 5000` agar seed dan server tidak saling mengunci. Pesan seed kini menyebut lokasi berkas yang sebenarnya.
- **Hasil:** 6 dari 6 tes hijau ([bukti hijau](bukti/p11/bug001-2-HIJAU-setelah-perbaikan.txt)).
- **Efek bagi operasional:** setelah versi ini ter-deploy, seed **tidak lagi membutuhkan restart**. Perbaikan yang sama berlaku untuk Turso (seed berupa satu batch atomik pada database yang sama). Semua sesi login lama dihapus oleh seed, jadi pengguna perlu masuk lagi.

## BUG-002: tombol "Keluar" muncul sebelum login

- **Penyebab:** aturan CSS `.who { display: flex }` mengalahkan atribut HTML `hidden`.
- **Perbaikan:** `[hidden] { display: none !important; }` di `public/style.css`.
- **Tes:** memeriksa aturan CSS dan bahwa elemen `who` dan `login` bertanda `hidden` sejak awal. Tes sebelumnya tidak memeriksa kondisi sebelum login, sehingga bug ini lolos.

## BUG-003: validasi tanggal mulai kuota terlalu longgar

- **Gejala:** `ParseStartDate("2026-10-01Txyz")` mengembalikan tanggal, karena regex `(?:T.*)?` menerima teks apa pun setelah huruf `T`.
- **Ditemukan oleh:** tes table-driven (16 kasus tanggal), bukan oleh tinjauan manual ([bukti merah](bukti/p11/bug003-1-MERAH-sebelum-perbaikan.txt)).
- **Perbaikan:** setelah tanggal hanya boleh bagian waktu ISO yang bentuknya benar (`THH:MM[:SS[.fff]][Z|+hh:mm]`) ([bukti hijau](bukti/p11/bug003-2-HIJAU-setelah-perbaikan.txt)).

## BUG-004: tes seed gagal di build Vercel karena env deployment bocor ke tes

- **Gejala:** log build Vercel menampilkan `Gagal 6` dari 475 tes (BUG-001a..f), deployment berstatus Error. Di laptop dan GitHub Actions semua 475 tes hijau.
- **Penyebab:** build Vercel mewarisi variabel `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, dan `VERCEL=1`. `test-gate.mjs` menjalankan tes dengan env itu, dan `seed.test.ts` menjalankan `src/seed.ts` sebagai proses anak dengan `...process.env`. `seed.ts` melihat `TURSO_DATABASE_URL` dan menganggap targetnya database remote, lalu berhenti (exit 1) karena `CONFIRM_SEED` tidak `yes`. Di GitHub Actions tidak ada variabel itu, sehingga lolos.
- **Risiko yang lebih besar:** bila `CONFIRM_SEED=yes` ikut diatur di Vercel, tes seed akan menjalankan seed ke Turso sungguhan dan **menghapus data live pada setiap build**. Pengaman `CONFIRM_SEED` itulah yang mencegah kerugian ini terjadi.
- **Perbaikan:** `scripts/clean-env.mjs` (`CleanEnv`) membuang `TURSO_*`, `VERCEL*`, `CONFIRM_SEED`, `DATABASE_FILE`, dan `DEMO_PASSWORD`. Dipakai di dua lapis: `test-gate.mjs` (seluruh tes berjalan hermetik) dan `RunSeed` di `seed.test.ts` (tes tetap aman walau dijalankan lewat `npm test`). Log build mencetak **nama** variabel yang diabaikan (bukan nilainya).
- **Tes regresi:** `hermetic.test.ts` BUG-004a..f. BUG-004a menjalankan `seed.test.ts` dengan env ala Vercel dan menjadi merah sebelum perbaikan.
- **Catatan:** variabel Vercel tidak bisa dibatasi hanya untuk runtime, jadi tes harus menolak env itu sendiri.

## Bukti bahwa tes benar-benar bisa gagal (uji mutasi)

Kode sengaja dirusak 12 kali (batas keterlambatan, cek host Instagram, perlindungan CSV injection, otorisasi laporan, verifikasi sandi, dan mengembalikan ketiga bug). **Semua 12 mutasi tertangkap** oleh minimal satu tes ([bukti/p11/uji-mutasi.txt](bukti/p11/uji-mutasi.txt)).

## Temuan yang ternyata bukan bug

Tes matriks otorisasi awalnya gagal di `GET /api/quotas` karena saya mengira creator seharusnya mendapat 403. Kode benar: creator mendapat 200 berisi **kuotanya sendiri** saja. Yang salah adalah ekspektasi tes, dan kini ada tes isolasi data yang membuktikannya.
