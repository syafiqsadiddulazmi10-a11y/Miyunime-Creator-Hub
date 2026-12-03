import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { OpenDatabase } from './db.ts';
import { SeedAccounts, SeedDemoData } from './seed-data.ts';

const file = process.env.DATABASE_FILE ?? 'data/miyunime.db';
const password = process.env.DEMO_PASSWORD ?? 'miyunime123';

mkdirSync(dirname(file), { recursive: true });
// Berkas TIDAK dihapus: server yang sedang berjalan memakai berkas yang sama dan langsung melihat hasil seed (lihat BUG-001).
const db = OpenDatabase(file);
SeedDemoData(db, new Date(), password);
db.close();

console.log(`Data demo dibuat di ${file}: 1 admin dan 4 creator (Aiko, Raka, Sari, Dewi)`);
console.log(`Akun demo (kata sandi semua: ${password}): ${SeedAccounts.join(', ')}`);
console.log('Semua sesi login lama dihapus: pengguna perlu masuk lagi.');
