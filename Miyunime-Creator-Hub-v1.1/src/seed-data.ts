import type { Db, Statement } from './database.ts';
import { HashPassword } from './auth.ts';

export const SeedAccounts = ['admin@miyunime.id', 'aiko@miyunime.id', 'raka@miyunime.id', 'sari@miyunime.id', 'dewi@miyunime.id'];

/**
 * Mengganti seluruh isi database dengan data demo, DI DALAM database yang sama (tanpa menghapus berkas/database).
 * Berkas yang dihapus lalu dibuat ulang membuat server yang sedang berjalan tetap memakai berkas lama yang sudah terhapus
 * (BUG-001: login di Fly gagal setelah seed karena server tidak melihat akun baru). Semua perubahan satu batch atomik:
 * bila gagal di tengah jalan, data lama tetap utuh. Berlaku sama untuk SQLite dan Turso.
 */
export async function SeedDemoData(db: Db, now: Date, password: string): Promise<void> {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 1);
  const prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevEnd = new Date(monthStart.getTime() - 1);
  const at = (base: Date, hours: number) => new Date(base.getTime() + hours * 3_600_000).toISOString();
  const demoHash = HashPassword(password);
  const nowIso = now.toISOString();

  // Urutan anak ke induk. sqlite_sequence direset agar ID kembali mulai dari 1 (admin selalu ID 1).
  const steps: Statement[] = ['ActivityLog', 'Session', 'LoginAttempt', 'ContentReview', 'Content', 'Quota', 'User'].map(t => ({ sql: `DELETE FROM ${t}` }));
  steps.push({ sql: "DELETE FROM sqlite_sequence WHERE name IN ('ActivityLog', 'ContentReview', 'Content', 'Quota', 'User')" });

  const users: [number, string, string, string | null][] = [
    [1, 'Admin Miyunime', 'ADMIN', null], [2, 'Aiko', 'CREATOR', '@aiko.draws'], [3, 'Raka', 'CREATOR', '@raka.otaku'],
    [4, 'Sari', 'CREATOR', '@sari.recap'], [5, 'Dewi', 'CREATOR', '@dewi.anime'],
  ];
  for (const [id, name, role, handle] of users) {
    steps.push({
      sql: 'INSERT INTO User (Id, Name, Role, InstagramHandle, Email, PasswordHash) VALUES (?, ?, ?, ?, ?, ?)',
      args: [id, name, role, handle, `${name.split(' ')[0].toLowerCase()}@miyunime.id`, demoHash],
    });
  }
  const [aiko, raka, sari] = [2, 3, 4];

  const quota = (user: number, target: number, start: Date, end: Date) =>
    steps.push({ sql: 'INSERT INTO Quota (UserId, PeriodType, TargetCount, StartDate, EndDate) VALUES (?, ?, ?, ?, ?)', args: [user, 'MONTHLY', target, start.toISOString(), end.toISOString()] });
  quota(aiko, 4, monthStart, monthEnd);
  quota(raka, 3, monthStart, monthEnd);
  quota(sari, 5, prevStart, prevEnd);

  const content = (user: number, title: string, format: string, status: string, scheduledAt: string | null, link: string | null, uploadedAt: string | null, createdAt: string) =>
    steps.push({
      sql: 'INSERT INTO Content (UserId, Title, Format, Status, ScheduledAt, InstagramLink, UploadedAt, CreatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      args: [user, title, format, status, scheduledAt, link, uploadedAt, createdAt],
    });
  const uploaded = (user: number, title: string, format: string, base: Date, hours: number, handle: string) =>
    content(user, title, format, 'UPLOADED', null, `https://www.instagram.com/p/${handle}/`, at(base, hours), at(base, hours - 24));

  uploaded(aiko, 'Rekomendasi anime musim gugur', 'REELS', monthStart, 2, 'DemoAiko1');
  uploaded(aiko, 'Fanart karakter favorit', 'FEED', monthStart, 3, 'DemoAiko2');
  uploaded(aiko, 'Tier list opening', 'CAROUSEL', monthStart, 4, 'DemoAiko3');
  content(aiko, 'Rekap episode minggu ini', 'REELS', 'SCHEDULED', at(now, 48), null, null, nowIso);
  content(aiko, 'Ide thumbnail baru', 'FEED', 'DRAFT', null, null, null, nowIso);
  uploaded(raka, 'Review film layar lebar', 'REELS', monthStart, 2, 'DemoRaka1');
  uploaded(raka, 'Fakta unik studio animasi', 'CAROUSEL', monthStart, 3, 'DemoRaka2');
  uploaded(raka, 'Cosplay meet-up', 'FEED', monthStart, 4, 'DemoRaka3');
  uploaded(sari, 'Recap episode akhir', 'REELS', prevStart, 2, 'DemoSari1');
  uploaded(sari, 'Soundtrack terbaik', 'FEED', prevStart, 3, 'DemoSari2');
  content(sari, 'Daftar tonton akhir pekan', 'CAROUSEL', 'DRAFT', null, null, null, nowIso);

  // Fitur 4: satu konten menunggu review (Raka) dan satu dikembalikan untuk revisi (Sari).
  content(raka, 'Ulasan manga baru', 'CAROUSEL', 'SUBMITTED', null, null, null, nowIso);
  content(sari, 'Tebak opening anime', 'REELS', 'REVISION', null, null, null, nowIso);
  steps.push({
    sql: "INSERT INTO ContentReview (ContentId, ReviewerId, Decision, Comment, CreatedAt) VALUES ((SELECT Id FROM Content WHERE Title = ?), 1, 'REVISION', ?, ?)",
    args: ['Tebak opening anime', 'Judul kurang jelas, tambahkan nama anime yang dibahas', nowIso],
  });

  await db.batch(steps);
}
