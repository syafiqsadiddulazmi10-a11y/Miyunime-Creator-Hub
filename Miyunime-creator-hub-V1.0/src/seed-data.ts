import type { DatabaseSync } from 'node:sqlite';
import { HashPassword } from './auth.ts';

export const SeedAccounts = ['admin@miyunime.id', 'aiko@miyunime.id', 'raka@miyunime.id', 'sari@miyunime.id', 'dewi@miyunime.id'];

/**
 * Mengganti seluruh isi database dengan data demo, DI DALAM berkas yang sama (tanpa menghapus berkas).
 * Berkas yang dihapus lalu dibuat ulang membuat server yang sedang berjalan tetap memakai berkas lama yang sudah terhapus
 * (BUG-001: login di Fly gagal setelah seed karena server tidak melihat akun baru). Semua perubahan satu transaksi:
 * bila gagal di tengah jalan, data lama tetap utuh.
 */
export function SeedDemoData(db: DatabaseSync, now: Date, password: string): void {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 1);
  const prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevEnd = new Date(monthStart.getTime() - 1);
  const at = (base: Date, hours: number) => new Date(base.getTime() + hours * 3_600_000).toISOString();
  const demoHash = HashPassword(password);

  db.exec('BEGIN IMMEDIATE');
  try {
    // Urutan anak ke induk. sqlite_sequence direset agar ID kembali mulai dari 1 (admin selalu ID 1).
    for (const table of ['ActivityLog', 'Session', 'ContentReview', 'Content', 'Quota', 'User']) db.exec(`DELETE FROM ${table}`);
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('ActivityLog', 'ContentReview', 'Content', 'Quota', 'User')");

    const addUserRow = db.prepare('INSERT INTO User (Name, Role, InstagramHandle, Email, PasswordHash) VALUES (?, ?, ?, ?, ?)');
    const addUser = (name: string, role: string, handle: string | null) =>
      Number(addUserRow.run(name, role, handle, `${name.split(' ')[0].toLowerCase()}@miyunime.id`, demoHash).lastInsertRowid);
    const addQuota = db.prepare('INSERT INTO Quota (UserId, PeriodType, TargetCount, StartDate, EndDate) VALUES (?, ?, ?, ?, ?)');
    const addContent = db.prepare(
      'INSERT INTO Content (UserId, Title, Format, Status, ScheduledAt, InstagramLink, UploadedAt, CreatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );

    addUser('Admin Miyunime', 'ADMIN', null);
    const aiko = addUser('Aiko', 'CREATOR', '@aiko.draws');
    const raka = addUser('Raka', 'CREATOR', '@raka.otaku');
    const sari = addUser('Sari', 'CREATOR', '@sari.recap');
    addUser('Dewi', 'CREATOR', '@dewi.anime');

    const period = (start: Date, end: Date) => [start.toISOString(), end.toISOString()] as const;
    addQuota.run(aiko, 'MONTHLY', 4, ...period(monthStart, monthEnd));
    addQuota.run(raka, 'MONTHLY', 3, ...period(monthStart, monthEnd));
    addQuota.run(sari, 'MONTHLY', 5, ...period(prevStart, prevEnd));

    const uploaded = (user: number, title: string, format: string, base: Date, hours: number, handle: string) =>
      addContent.run(user, title, format, 'UPLOADED', null, `https://www.instagram.com/p/${handle}/`, at(base, hours), at(base, hours - 24));
    uploaded(aiko, 'Rekomendasi anime musim gugur', 'REELS', monthStart, 2, 'DemoAiko1');
    uploaded(aiko, 'Fanart karakter favorit', 'FEED', monthStart, 3, 'DemoAiko2');
    uploaded(aiko, 'Tier list opening', 'CAROUSEL', monthStart, 4, 'DemoAiko3');
    addContent.run(aiko, 'Rekap episode minggu ini', 'REELS', 'SCHEDULED', at(now, 48), null, null, now.toISOString());
    addContent.run(aiko, 'Ide thumbnail baru', 'FEED', 'DRAFT', null, null, null, now.toISOString());
    uploaded(raka, 'Review film layar lebar', 'REELS', monthStart, 2, 'DemoRaka1');
    uploaded(raka, 'Fakta unik studio animasi', 'CAROUSEL', monthStart, 3, 'DemoRaka2');
    uploaded(raka, 'Cosplay meet-up', 'FEED', monthStart, 4, 'DemoRaka3');
    uploaded(sari, 'Recap episode akhir', 'REELS', prevStart, 2, 'DemoSari1');
    uploaded(sari, 'Soundtrack terbaik', 'FEED', prevStart, 3, 'DemoSari2');
    addContent.run(sari, 'Daftar tonton akhir pekan', 'CAROUSEL', 'DRAFT', null, null, null, now.toISOString());

    // Fitur 4: satu konten menunggu review (Raka) dan satu dikembalikan untuk revisi (Sari).
    addContent.run(raka, 'Ulasan manga baru', 'CAROUSEL', 'SUBMITTED', null, null, null, now.toISOString());
    const revision = addContent.run(sari, 'Tebak opening anime', 'REELS', 'REVISION', null, null, null, now.toISOString());
    db.prepare("INSERT INTO ContentReview (ContentId, ReviewerId, Decision, Comment, CreatedAt) VALUES (?, 1, 'REVISION', ?, ?)")
      .run(Number(revision.lastInsertRowid), 'Judul kurang jelas, tambahkan nama anime yang dibahas', now.toISOString());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
