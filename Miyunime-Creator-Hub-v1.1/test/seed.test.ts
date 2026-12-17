import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, fstatSync, mkdtempSync, openSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CleanEnv } from '../scripts/clean-env.mjs';
import { OpenDatabase } from '../src/db.ts';
import { VerifyPassword } from '../src/auth.ts';

/** Menjalankan skrip seed persis seperti `npm run seed` / `fly ssh console -C "node src/seed.ts"`. */
function RunSeed(file: string, password = 'SandiUji-123') {
  return spawnSync(process.execPath, ['src/seed.ts'], {
    env: CleanEnv(process.env, { DATABASE_FILE: file, DEMO_PASSWORD: password }),
    encoding: 'utf8',
  });
}
const Count = (db: ReturnType<typeof OpenDatabase>, table: string) => (db.prepare(`SELECT COUNT(*) AS C FROM ${table}`).get() as { C: number }).C;

describe('BUG-001: seed harus tetap terlihat oleh server yang sedang berjalan', () => {
  test('BUG-001a: koneksi yang sudah terbuka (server) langsung melihat akun hasil seed tanpa restart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'seed-')), 'miyunime.db');
    const server = OpenDatabase(file); // meniru server yang sudah berjalan dengan database kosong
    assert.equal(Count(server, 'User'), 0);
    const run = RunSeed(file);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(Count(server, 'User'), 5, 'server harus melihat 5 akun (1 admin + 4 creator) tanpa dibuka ulang');
    server.close();
  });

  test('BUG-001b: seed tidak menghapus (unlink) berkas database yang sedang dipegang proses lain', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'seed-')), 'miyunime.db');
    OpenDatabase(file).close();
    const fd = openSync(file, 'r'); // meniru server yang memegang berkas
    assert.equal(fstatSync(fd).nlink, 1);
    assert.equal(RunSeed(file).status, 0);
    assert.equal(fstatSync(fd).nlink, 1, 'berkas yang dihapus akan berjumlah 0 link: server tertinggal di berkas lama');
    closeSync(fd);
  });

  test('BUG-001c: sandi dari DEMO_PASSWORD berlaku untuk semua akun demo', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'seed-')), 'miyunime.db');
    const server = OpenDatabase(file);
    RunSeed(file, 'SandiBaru-777');
    const rows = server.prepare('SELECT Email, PasswordHash FROM User ORDER BY Id').all() as { Email: string; PasswordHash: string }[];
    assert.deepEqual(rows.map(r => r.Email), ['admin@miyunime.id', 'aiko@miyunime.id', 'raka@miyunime.id', 'sari@miyunime.id', 'dewi@miyunime.id']);
    for (const r of rows) {
      assert.equal(VerifyPassword('SandiBaru-777', r.PasswordHash), true, r.Email);
      assert.equal(VerifyPassword('miyunime123', r.PasswordHash), false, r.Email);
    }
    server.close();
  });

  test('BUG-001d: seed bisa diulang (idempoten): jumlah data tetap sama dan ID kembali mulai dari 1', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'seed-')), 'miyunime.db');
    const server = OpenDatabase(file);
    RunSeed(file);
    const first = { users: Count(server, 'User'), contents: Count(server, 'Content'), quotas: Count(server, 'Quota') };
    RunSeed(file);
    assert.deepEqual({ users: Count(server, 'User'), contents: Count(server, 'Content'), quotas: Count(server, 'Quota') }, first);
    assert.equal((server.prepare("SELECT Id FROM User WHERE Email = 'admin@miyunime.id'").get() as { Id: number }).Id, 1);
    server.close();
  });

  test('BUG-001e: seed menghapus sesi lama dan log lama (tidak ada token yatim milik pengguna yang sudah dihapus)', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'seed-')), 'miyunime.db');
    const server = OpenDatabase(file);
    RunSeed(file);
    server.prepare("INSERT INTO Session (Token, UserId, ExpiresAt) VALUES ('tokenlama', 2, '2999-01-01T00:00:00.000Z')").run();
    server.prepare("INSERT INTO ActivityLog (UserId, Action, Target, CreatedAt) VALUES (2, 'LOGIN', 'x', '2026-01-01T00:00:00.000Z')").run();
    RunSeed(file);
    assert.equal(Count(server, 'Session'), 0);
    assert.equal(Count(server, 'ActivityLog'), 0);
    server.close();
  });

  test('BUG-001f: pesan seed menyebut lokasi berkas yang sebenarnya, bukan teks tetap', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'seed-')), 'lokasi-khusus.db');
    const run = RunSeed(file);
    assert.ok(run.stdout.includes(file), run.stdout);
  });
});
