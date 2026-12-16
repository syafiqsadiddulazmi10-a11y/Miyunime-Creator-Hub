import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Db } from './database.ts';
import { Fail, Ok, type Context, type Result, type Route, type User } from './http.ts';
import { LogActivity } from './activity.ts';
import { MaskEmail } from './logger.ts';

const SessionHours = 12;
/** Batas percobaan login gagal: 5 kali per 15 menit untuk setiap pasangan alamat IP dan email. */
export const MaxLoginFailures = 5;
export const LoginWindowMs = 15 * 60_000;
const HourMs = 3_600_000;
// Hash tiruan agar waktu respons email tidak dikenal sama dengan email dikenal (mencegah enumerasi akun lewat waktu).
const DummyHash = `${'0'.repeat(32)}:${scryptSync('tidak-dipakai', '0'.repeat(32), 32).toString('hex')}`;

export function HashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function VerifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Mengembalikan pengguna pemilik token yang masih berlaku, atau undefined. */
export async function UserFromToken(db: Db, token: string | undefined, now: Date): Promise<User | undefined> {
  if (!token) return undefined;
  return await db.get<User>(
    `SELECT u.Id, u.Name, u.Role FROM Session s JOIN User u ON u.Id = s.UserId
     WHERE s.Token = ? AND s.ExpiresAt > ?`,
    token, now.toISOString(),
  );
}

export async function CreateSession(db: Db, userId: number, now: Date): Promise<string> {
  const token = randomBytes(24).toString('hex');
  await db.run('INSERT INTO Session (Token, UserId, ExpiresAt) VALUES (?, ?, ?)', token, userId, new Date(now.getTime() + SessionHours * HourMs).toISOString());
  return token;
}

export async function Login(ctx: Context): Promise<Result> {
  const { Email, Password } = ctx.Body;
  if (typeof Email !== 'string' || !Email.trim() || typeof Password !== 'string' || !Password) {
    return Fail(400, 'Email dan kata sandi wajib diisi');
  }
  if (Password.length > 200) return Fail(400, 'Kata sandi terlalu panjang');
  // Hitungan gagal disimpan di database: di Vercel setiap permintaan bisa dilayani instance berbeda, memori tidak bisa dipercaya.
  const key = `${ctx.Ip ?? '-'}|${Email.trim().toLowerCase()}`.slice(0, 200);
  const nowMs = ctx.Now.getTime();
  let attempt = await ctx.Db.get<{ Count: number; Since: number }>('SELECT Count, Since FROM LoginAttempt WHERE Key = ?', key);
  if (attempt && nowMs - attempt.Since >= LoginWindowMs) {
    await ctx.Db.run('DELETE FROM LoginAttempt WHERE Key = ?', key);
    attempt = undefined;
  }
  if (attempt && attempt.Count >= MaxLoginFailures) {
    const retry = Math.max(1, Math.ceil((attempt.Since + LoginWindowMs - nowMs) / 1000));
    ctx.Log?.({ Level: 'warn', Event: 'LOGIN_BLOCKED', Email: MaskEmail(Email), Ip: ctx.Ip });
    return { Status: 429, Body: { Message: 'Terlalu banyak percobaan masuk yang gagal. Coba lagi beberapa menit lagi.' }, Headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(retry) } };
  }
  const row = await ctx.Db.get<User & { PasswordHash: string | null }>('SELECT Id, Name, Role, PasswordHash FROM User WHERE lower(Email) = lower(?)', Email.trim());
  // Pesan sama untuk email salah dan sandi salah supaya keberadaan akun tidak bocor.
  const valid = VerifyPassword(Password, row?.PasswordHash ?? DummyHash) && !!row?.PasswordHash;
  if (!row || !valid) {
    await ctx.Db.run(
      'INSERT INTO LoginAttempt (Key, Count, Since) VALUES (?, 1, ?) ON CONFLICT(Key) DO UPDATE SET Count = Count + 1',
      key, nowMs,
    );
    ctx.Log?.({ Level: 'warn', Event: 'LOGIN_FAILED', Email: MaskEmail(Email), Ip: ctx.Ip, Attempt: (attempt?.Count ?? 0) + 1 });
    return Fail(401, 'Email atau kata sandi salah');
  }
  await ctx.Db.run('DELETE FROM LoginAttempt WHERE Key = ?', key);
  await ctx.Db.run('DELETE FROM Session WHERE ExpiresAt <= ?', ctx.Now.toISOString());
  const token = await CreateSession(ctx.Db, row.Id, ctx.Now);
  await LogActivity(ctx.Db, ctx.Now, row.Id, 'LOGIN', `Masuk sebagai ${row.Name}`);
  ctx.Log?.({ Event: 'LOGIN_OK', UserId: row.Id, Role: row.Role });
  return Ok({ Token: token, User: { Id: row.Id, Name: row.Name, Role: row.Role } });
}

export async function Logout(ctx: Context): Promise<Result> {
  const header = String(ctx.Headers?.authorization ?? '');
  const token = header.replace(/^Bearer\s+/i, '');
  await ctx.Db.run('DELETE FROM Session WHERE Token = ?', token);
  return Ok({ LoggedOut: true });
}

export const AuthRoutes: Route[] = [
  { Method: 'POST', Pattern: /^\/api\/login$/, Public: true, Handler: Login },
  { Method: 'POST', Pattern: /^\/api\/logout$/, Handler: Logout },
];
