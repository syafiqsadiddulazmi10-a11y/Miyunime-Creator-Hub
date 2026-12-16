# Changelog

## [1.0.2] (Vercel)
### Diubah
- Akses database menjadi async lewat adapter `Db`: SQLite berkas (lokal/tes) dan Turso/libSQL (Vercel). Dialek SQL sama, query tidak berubah.
- Pembatas login pindah dari memori ke tabel `LoginAttempt` (instance serverless saling terpisah dan cepat berganti).
- Review konten, seed, dan skema memakai batch atomik (berlaku sama di SQLite dan Turso).
- IP klien dibaca dari header proxy hanya bila di Vercel atau `TRUST_PROXY` diatur.
- Body permintaan yang sudah di-parse runtime Vercel (`req.body`) didukung.
### Ditambah
- Fungsi serverless `api/[...path].js`, `vercel.json` (build, header keamanan, rewrite `/healthz`, region), `npm run build:vercel` (TypeScript menjadi JavaScript biasa).
- Gerbang tes di dalam build Vercel (`vercel-build`): tes merah berarti build gagal dan versi produksi lama tetap live.
- Seed ke database remote butuh `CONFIRM_SEED=yes`. Di Vercel tanpa variabel Turso aplikasi gagal keras (tidak diam-diam memakai disk sementara).
- 54 tes baru (total 475): adapter Turso tiruan, fungsi Vercel, konfigurasi, build JavaScript murni.
### Dihapus
- Konfigurasi Docker dan Fly.io (diganti Vercel).

## [1.1.0] (branch v1.1, dalam pengembangan)
- Cabang dipotong dari `v1.0` (setelah merge `v1.0_dev`). Belum ada fitur baru; daftar rencana diisi di sini sebelum dikerjakan.

## [1.0.1] (v1.0_dev digabung ke v1.0)
### Diperbaiki
- BUG-001: seed tidak lagi menghapus berkas database; server yang berjalan langsung melihat akun hasil seed (tanpa restart).
- BUG-002: tombol "Keluar" tidak lagi tampil di halaman login.
- BUG-003: tanggal mulai kuota dengan bagian waktu tidak valid (`2026-10-01Txyz`) kini ditolak.
### Ditambah
- `busy_timeout` 5 detik pada koneksi database.
- Gerbang tes (`npm run test:gate`): deploy diblokir bila ada tes gagal atau jumlah tes kurang dari 200.
- Workflow CI: build, unit test (gerbang 200 tes).
- 344 tes baru (total 421): unit table-driven, matriks otorisasi, regresi bug.

## [1.0.0]
- MVP: fitur 1 sampai 9 (konten, dashboard kuota, pengaturan kuota, review, laporan, autentikasi, log aktivitas dan pengingat, riwayat/filter, keamanan).
