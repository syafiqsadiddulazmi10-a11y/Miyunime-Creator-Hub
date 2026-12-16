import { OpenDbFromEnv } from './database.ts';
import { SeedAccounts, SeedDemoData } from './seed-data.ts';

const password = process.env.DEMO_PASSWORD ?? 'miyunime123';
const remote = Boolean(process.env.TURSO_DATABASE_URL?.trim());

// Seed MENGHAPUS semua data. Pada database remote (Turso) minta konfirmasi eksplisit agar tidak menimpa data nyata secara tidak sengaja.
if (remote && process.env.CONFIRM_SEED !== 'yes') {
  console.error('Seed akan MENGHAPUS SEMUA DATA di database Turso. Jika memang itu yang diinginkan, jalankan ulang dengan CONFIRM_SEED=yes');
  process.exit(1);
}

// Database/berkas TIDAK dihapus: aplikasi yang sedang berjalan memakai database yang sama dan langsung melihat hasil seed (lihat BUG-001).
const handle = await OpenDbFromEnv();
await SeedDemoData(handle.Db, new Date(), password);
await handle.Close();

console.log(`Data demo dibuat di ${handle.Description}: 1 admin dan 4 creator (Aiko, Raka, Sari, Dewi)`);
console.log(`Akun demo (kata sandi semua: ${password}): ${SeedAccounts.join(', ')}`);
console.log('Semua sesi login lama dihapus: pengguna perlu masuk lagi.');
