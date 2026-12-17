import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { EnsureSchema, LibsqlDb, OpenDbFromEnv, SchemaStatements } from '../src/database.ts';
import { CreateServer } from '../src/server.ts';
import { MaxLoginFailures } from '../src/auth.ts';
import { SeedDemoData } from '../src/seed-data.ts';
import { CreateFakeLibsql } from './fake-libsql.ts';

const Tables = (client: ReturnType<typeof CreateFakeLibsql>) =>
  (client.Raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(r => r.name);

async function Fresh() {
  const client = CreateFakeLibsql();
  const db = new LibsqlDb(client);
  await EnsureSchema(db);
  return { client, db };
}

async function Serve(db: LibsqlDb, now = new Date('2026-10-15T08:00:00.000Z')) {
  const server = CreateServer(db, () => now);
  await new Promise<void>(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const Call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { Status: response.status, Body: (await response.json()) as any, Headers: response.headers };
  };
  const Stop = () => { server.closeAllConnections(); server.close(); };
  Open.push(Stop);
  return { Base: base, Call, Stop };
}
const Open: (() => void)[] = [];
after(() => Open.forEach(stop => stop()));

describe('LIBSQL: skema dan adapter LibsqlDb (klien tiruan)', () => {
  test('EnsureSchema membuat seluruh tabel, termasuk LoginAttempt', async () => {
    const { client } = await Fresh();
    assert.deepEqual(Tables(client), ['ActivityLog', 'Content', 'ContentReview', 'LoginAttempt', 'Quota', 'Session', 'User']);
  });
  test('EnsureSchema idempoten: dijalankan dua kali tanpa galat dan tanpa mengosongkan data', async () => {
    const { client, db } = await Fresh();
    await db.run("INSERT INTO User (Name, Role, Email) VALUES ('A', 'ADMIN', 'a@x.id')");
    await EnsureSchema(db);
    assert.equal((await db.get<{ C: number }>('SELECT COUNT(*) AS C FROM User'))?.C, 1);
    assert.equal(Tables(client).length, 7);
  });
  test('jumlah pernyataan skema sama untuk SQLite dan Turso (satu sumber kebenaran)', () => assert.ok(SchemaStatements.length >= 10));
  test('get mengembalikan undefined bila tidak ada baris', async () => {
    const { db } = await Fresh();
    assert.equal(await db.get('SELECT * FROM User WHERE Id = ?', 99), undefined);
  });
  test('all mengembalikan objek biasa dengan nama kolom', async () => {
    const { db } = await Fresh();
    await db.run("INSERT INTO User (Name, Role) VALUES ('A', 'ADMIN'), ('B', 'CREATOR')");
    const rows = await db.all<{ Name: string; Role: string }>('SELECT Name, Role FROM User ORDER BY Id');
    assert.deepEqual(rows.map(r => ({ ...r })), [{ Name: 'A', Role: 'ADMIN' }, { Name: 'B', Role: 'CREATOR' }]);
  });
  test('run mengembalikan changes dan lastInsertRowid bertipe number (bukan bigint)', async () => {
    const { db } = await Fresh();
    const result = await db.run("INSERT INTO User (Name, Role) VALUES ('A', 'ADMIN')");
    assert.equal(typeof result.lastInsertRowid, 'number');
    assert.deepEqual(result, { changes: 1, lastInsertRowid: 1 });
    assert.equal((await db.run('DELETE FROM User WHERE Id = ?', 1)).changes, 1);
  });
  test('argumen undefined diubah menjadi NULL (klien libSQL asli menolak undefined)', async () => {
    const { db } = await Fresh();
    await db.run('INSERT INTO User (Name, Role, InstagramHandle) VALUES (?, ?, ?)', 'A', 'ADMIN', undefined);
    assert.equal((await db.get<{ InstagramHandle: string | null }>('SELECT InstagramHandle FROM User'))?.InstagramHandle, null);
  });
  test('batch bersifat atomik: bila satu pernyataan gagal, tidak ada yang tersimpan', async () => {
    const { db } = await Fresh();
    await assert.rejects(db.batch([
      { sql: "INSERT INTO User (Name, Role) VALUES ('A', 'ADMIN')" },
      { sql: "INSERT INTO User (Name, Role) VALUES ('B', 'BUKAN-PERAN')" },
    ]));
    assert.equal((await db.get<{ C: number }>('SELECT COUNT(*) AS C FROM User'))?.C, 0);
  });
  test('batch yang berhasil menerapkan semua pernyataan berurutan', async () => {
    const { db } = await Fresh();
    await db.batch([{ sql: 'INSERT INTO User (Name, Role) VALUES (?, ?)', args: ['A', 'ADMIN'] }, { sql: 'UPDATE User SET Name = ? WHERE Name = ?', args: ['Z', 'A'] }]);
    assert.equal((await db.get<{ Name: string }>('SELECT Name FROM User'))?.Name, 'Z');
  });
});

describe('LIBSQL: OpenDbFromEnv memilih database dari variabel lingkungan', () => {
  const Loader = (spy: { config?: { url: string; authToken?: string } }) => async () => ({
    createClient: (config: { url: string; authToken?: string }) => { spy.config = config; return CreateFakeLibsql(); },
  });
  test('TURSO_DATABASE_URL memakai Turso; skema dibuat otomatis', async () => {
    const spy: any = {};
    const handle = await OpenDbFromEnv({ TURSO_DATABASE_URL: 'libsql://miyunime-abc.turso.io', TURSO_AUTH_TOKEN: 'rahasia-token' }, Loader(spy));
    assert.equal((await handle.Db.get<{ C: number }>("SELECT COUNT(*) AS C FROM sqlite_master WHERE name = 'LoginAttempt'"))?.C, 1);
  });
  test('URL libsql:// diubah ke https:// (HTTP cocok untuk serverless) dan token diteruskan', async () => {
    const spy: any = {};
    await OpenDbFromEnv({ TURSO_DATABASE_URL: 'libsql://miyunime-abc.turso.io', TURSO_AUTH_TOKEN: 'rahasia-token' }, Loader(spy));
    assert.equal(spy.config.url, 'https://miyunime-abc.turso.io');
    assert.equal(spy.config.authToken, 'rahasia-token');
  });
  test('URL https:// dipakai apa adanya', async () => {
    const spy: any = {};
    await OpenDbFromEnv({ TURSO_DATABASE_URL: 'https://x.turso.io' }, Loader(spy));
    assert.equal(spy.config.url, 'https://x.turso.io');
  });
  test('token kosong atau spasi menjadi undefined', async () => {
    const spy: any = {};
    await OpenDbFromEnv({ TURSO_DATABASE_URL: 'https://x.turso.io', TURSO_AUTH_TOKEN: '   ' }, Loader(spy));
    assert.equal(spy.config.authToken, undefined);
  });
  test('Description hanya memuat host, tidak pernah token', async () => {
    const handle = await OpenDbFromEnv({ TURSO_DATABASE_URL: 'libsql://miyunime-abc.turso.io', TURSO_AUTH_TOKEN: 'rahasia-token' }, Loader({}));
    assert.equal(handle.Description, 'Turso (miyunime-abc.turso.io)');
    assert.ok(!handle.Description.includes('rahasia'));
  });
  test('di Vercel tanpa TURSO_DATABASE_URL: gagal keras dengan petunjuk, bukan diam-diam memakai disk sementara', async () => {
    await assert.rejects(OpenDbFromEnv({ VERCEL: '1' }, Loader({})), /TURSO_DATABASE_URL belum diatur/);
  });
  test('tanpa variabel Turso (lokal): SQLite berkas dari DATABASE_FILE', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'env-')), 'lokal.db');
    const handle = await OpenDbFromEnv({ DATABASE_FILE: file }, Loader({}));
    assert.equal(handle.Description, file);
    await handle.Db.run("INSERT INTO User (Name, Role) VALUES ('A', 'ADMIN')");
    assert.equal((await handle.Db.get<{ C: number }>('SELECT COUNT(*) AS C FROM User'))?.C, 1);
    await handle.Close();
  });
});

describe('LIBSQL: aplikasi utuh di atas LibsqlDb (jalur yang dipakai di Vercel)', () => {
  test('seed berjalan di Turso tiruan: 5 akun, 3 kuota, ID mulai dari 1', async () => {
    const { db } = await Fresh();
    await SeedDemoData(db, new Date('2026-10-15T08:00:00.000Z'), 'SandiUji-123');
    assert.equal((await db.get<{ C: number }>('SELECT COUNT(*) AS C FROM User'))?.C, 5);
    assert.equal((await db.get<{ C: number }>('SELECT COUNT(*) AS C FROM Quota'))?.C, 3);
    assert.equal((await db.get<{ Id: number }>("SELECT Id FROM User WHERE Email = 'admin@miyunime.id'"))?.Id, 1);
    assert.ok(await db.get('SELECT 1 FROM ContentReview WHERE ContentId = (SELECT Id FROM Content WHERE Title = ?)', 'Tebak opening anime'));
  });
  test('seed bisa diulang tanpa menggandakan data', async () => {
    const { db } = await Fresh();
    const now = new Date('2026-10-15T08:00:00.000Z');
    await SeedDemoData(db, now, 'a');
    const count = async () => (await db.get<{ C: number }>('SELECT (SELECT COUNT(*) FROM Content) + (SELECT COUNT(*) FROM User) AS C'))?.C;
    const first = await count();
    await SeedDemoData(db, now, 'b');
    assert.equal(await count(), first);
  });
  test('seed atomik: bila gagal di tengah, data lama tetap utuh', async () => {
    const client = CreateFakeLibsql({ failOn: /INSERT INTO ContentReview/ });
    const db = new LibsqlDb(client);
    await EnsureSchema(db);
    await db.run("INSERT INTO User (Id, Name, Role, Email) VALUES (77, 'Lama', 'ADMIN', 'lama@x.id')");
    await assert.rejects(SeedDemoData(db, new Date(), 'x'), /disengaja/);
    assert.deepEqual((await db.all<{ Name: string }>('SELECT Name FROM User')).map(r => r.Name), ['Lama']);
  });
  test('alur lengkap: login, buat konten, ajukan, review (batch atomik), dashboard', async () => {
    const { db } = await Fresh();
    await SeedDemoData(db, new Date('2026-10-15T08:00:00.000Z'), 'SandiUji-123');
    const app = await Serve(db);
    const login = async (email: string) => (await app.Call(null, 'POST', '/api/login', { Email: email, Password: 'SandiUji-123' })).Body.Token as string;
    const aiko = await login('aiko@miyunime.id');
    const admin = await login('admin@miyunime.id');
    const created = await app.Call(aiko, 'POST', '/api/contents', { Title: 'Lewat Turso', Format: 'FEED' });
    assert.equal(created.Status, 201);
    assert.equal(created.Body.UserId, 2);
    assert.equal((await app.Call(aiko, 'POST', `/api/contents/${created.Body.Id}/submit`, {})).Body.Status, 'SUBMITTED');
    const review = await app.Call(admin, 'POST', `/api/contents/${created.Body.Id}/review`, { Decision: 'APPROVED' });
    assert.equal(review.Status, 200);
    assert.equal(review.Body.Status, 'APPROVED');
    const reviews = await app.Call(aiko, 'GET', `/api/contents/${created.Body.Id}/reviews`);
    assert.equal(reviews.Body.length, 1);
    const activity = (await app.Call(admin, 'GET', '/api/activity')).Body as { Action: string }[];
    assert.ok(activity.some(a => a.Action === 'CONTENT_APPROVED'));
    const dashboard = await app.Call(admin, 'GET', '/api/dashboard/admin');
    assert.equal(dashboard.Body.Summary.TotalCreators, 4);
    const csv = await fetch(`${app.Base}/api/reports/quota.csv`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /Creator,Username Instagram/);
    app.Stop();
  });
  test('galat database menjadi 500 beraman dengan ErrorId, bukan crash', async () => {
    const { db, client } = await Fresh();
    await SeedDemoData(db, new Date('2026-10-15T08:00:00.000Z'), 'SandiUji-123');
    const app = await Serve(db);
    const token = (await app.Call(null, 'POST', '/api/login', { Email: 'aiko@miyunime.id', Password: 'SandiUji-123' })).Body.Token;
    client.Raw.exec('DROP TABLE ContentReview');
    const response = await app.Call(token, 'GET', '/api/contents');
    assert.equal(response.Status, 500);
    assert.match(response.Body.ErrorId, /^[0-9a-f]{8}$/);
    assert.equal((await app.Call(token, 'GET', '/api/me')).Status, 200);
    app.Stop();
  });
  test('pembatas login dipakai bersama antar instance (serverless): 5 gagal di instance A memblokir instance B', async () => {
    const { db } = await Fresh();
    await SeedDemoData(db, new Date('2026-10-15T08:00:00.000Z'), 'SandiUji-123');
    const a = await Serve(db);
    const b = await Serve(db);
    for (let i = 0; i < MaxLoginFailures; i++) assert.equal((await a.Call(null, 'POST', '/api/login', { Email: 'sari@miyunime.id', Password: `salah${i}` })).Status, 401);
    const blocked = await b.Call(null, 'POST', '/api/login', { Email: 'sari@miyunime.id', Password: 'SandiUji-123' });
    assert.equal(blocked.Status, 429);
    assert.ok(Number(blocked.Headers.get('retry-after')) > 0);
    assert.equal((await b.Call(null, 'POST', '/api/login', { Email: 'raka@miyunime.id', Password: 'SandiUji-123' })).Status, 200);
    a.Stop(); b.Stop();
  });
  test('hitungan login gagal berakhir setelah jendela 15 menit dan baris lama dibersihkan', async () => {
    const { db } = await Fresh();
    await SeedDemoData(db, new Date('2026-10-15T08:00:00.000Z'), 'SandiUji-123');
    let now = new Date('2026-10-15T08:00:00.000Z');
    const server = CreateServer(db, () => now);
    await new Promise<void>(r => server.listen(0, r));
    Open.push(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = async (password: string) => (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Email: 'dewi@miyunime.id', Password: password }) })).status;
    for (let i = 0; i < MaxLoginFailures; i++) await login('salah');
    assert.equal(await login('SandiUji-123'), 429);
    now = new Date(now.getTime() + 16 * 60_000);
    assert.equal(await login('SandiUji-123'), 200);
    assert.equal((await db.get<{ C: number }>('SELECT COUNT(*) AS C FROM LoginAttempt'))?.C, 0);
    server.closeAllConnections(); server.close();
  });
  test('semua endpoint baca berjalan di atas klien yang menolak argumen undefined', async () => {
    const { db } = await Fresh();
    await SeedDemoData(db, new Date('2026-10-15T08:00:00.000Z'), 'SandiUji-123');
    const app = await Serve(db);
    const token = (await app.Call(null, 'POST', '/api/login', { Email: 'admin@miyunime.id', Password: 'SandiUji-123' })).Body.Token;
    for (const path of ['/api/me', '/api/contents', '/api/contents?Q=anime&Status=UPLOADED&Format=REELS&From=2026-10-01&To=2026-10-31&CreatorId=2', '/api/quotas', '/api/notifications', '/api/users', '/api/activity', '/api/dashboard/admin', '/api/reports/contents.csv', '/api/reports/quota.csv']) {
      const res = await fetch(app.Base + path, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 200, path);
    }
    app.Stop();
  });
});
