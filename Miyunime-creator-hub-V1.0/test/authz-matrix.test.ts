import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Ids, StartTestApp } from './helpers.ts';

type App = Awaited<ReturnType<typeof StartTestApp>>;
type Expect = { anon: number; owner: number; other: number; admin: number };
type Row = { name: string; method: string; path: string; body?: unknown; setup?: (app: App) => void; expect: Expect };

const Link = { InstagramLink: 'https://www.instagram.com/p/Cmatrix1/' };
const Content = (app: App, status = 'DRAFT') =>
  app.Db.prepare("INSERT INTO Content (UserId, Title, Format, Status, CreatedAt) VALUES (?, 'Milik Aiko', 'FEED', ?, '2026-10-01T00:00:00.000Z')").run(Ids.Aiko, status);

// owner = Aiko (pemilik konten 1), other = Raka (creator lain), admin = Admin.
const Rows: Row[] = [
  { name: 'GET /api/me', method: 'GET', path: '/api/me', expect: { anon: 401, owner: 200, other: 200, admin: 200 } },
  { name: 'GET /api/users', method: 'GET', path: '/api/users', expect: { anon: 401, owner: 403, other: 403, admin: 200 } },
  { name: 'GET /api/contents', method: 'GET', path: '/api/contents', expect: { anon: 401, owner: 200, other: 200, admin: 200 } },
  { name: 'POST /api/contents', method: 'POST', path: '/api/contents', body: { Title: 'Baru', Format: 'FEED' }, expect: { anon: 401, owner: 201, other: 201, admin: 403 } },
  { name: 'POST /api/contents/:id/submit', method: 'POST', path: '/api/contents/1/submit', body: {}, setup: a => Content(a), expect: { anon: 401, owner: 200, other: 404, admin: 403 } },
  { name: 'POST /api/contents/:id/upload', method: 'POST', path: '/api/contents/1/upload', body: Link, setup: a => Content(a), expect: { anon: 401, owner: 200, other: 404, admin: 403 } },
  { name: 'DELETE /api/contents/:id', method: 'DELETE', path: '/api/contents/1', setup: a => Content(a), expect: { anon: 401, owner: 200, other: 404, admin: 403 } },
  { name: 'GET /api/contents/:id/reviews', method: 'GET', path: '/api/contents/1/reviews', setup: a => Content(a), expect: { anon: 401, owner: 200, other: 404, admin: 200 } },
  { name: 'POST /api/contents/:id/review', method: 'POST', path: '/api/contents/1/review', body: { Decision: 'APPROVED' }, setup: a => Content(a, 'SUBMITTED'), expect: { anon: 401, owner: 403, other: 403, admin: 200 } },
  { name: 'GET /api/dashboard/me', method: 'GET', path: '/api/dashboard/me', expect: { anon: 401, owner: 200, other: 200, admin: 403 } },
  { name: 'GET /api/dashboard/admin', method: 'GET', path: '/api/dashboard/admin', expect: { anon: 401, owner: 403, other: 403, admin: 200 } },
  { name: 'GET /api/quotas', method: 'GET', path: '/api/quotas', expect: { anon: 401, owner: 200, other: 200, admin: 200 } },
  { name: 'POST /api/quotas', method: 'POST', path: '/api/quotas', body: { UserId: Ids.Raka, PeriodType: 'WEEKLY', TargetCount: 2, StartDate: '2026-12-01' }, expect: { anon: 401, owner: 403, other: 403, admin: 201 } },
  {
    name: 'DELETE /api/quotas/:id', method: 'DELETE', path: '/api/quotas/1',
    setup: a => a.Db.prepare("INSERT INTO Quota (UserId, PeriodType, TargetCount, StartDate, EndDate) VALUES (?, 'WEEKLY', 2, '2026-12-01T00:00:00.000Z', '2026-12-07T23:59:59.999Z')").run(Ids.Raka),
    expect: { anon: 401, owner: 403, other: 403, admin: 200 },
  },
  { name: 'GET /api/reports/contents.csv', method: 'GET', path: '/api/reports/contents.csv', expect: { anon: 401, owner: 403, other: 403, admin: 200 } },
  { name: 'GET /api/reports/quota.csv', method: 'GET', path: '/api/reports/quota.csv', expect: { anon: 401, owner: 403, other: 403, admin: 200 } },
  { name: 'GET /api/activity', method: 'GET', path: '/api/activity', expect: { anon: 401, owner: 200, other: 200, admin: 200 } },
  { name: 'GET /api/notifications', method: 'GET', path: '/api/notifications', expect: { anon: 401, owner: 200, other: 200, admin: 200 } },
  { name: 'POST /api/logout', method: 'POST', path: '/api/logout', body: {}, expect: { anon: 401, owner: 200, other: 200, admin: 200 } },
];

// Urutan peran sengaja: yang ditolak dulu, pemilik, lalu admin, supaya aksi yang mengubah data tidak memengaruhi baris berikutnya.
const Actors: [keyof Expect, string, number | null][] = [['anon', 'tanpa login', null], ['other', 'creator lain', Ids.Raka], ['owner', 'creator pemilik', Ids.Aiko], ['admin', 'admin', Ids.Admin]];

for (const row of Rows) {
  describe(`MATRIKS ${row.name}`, () => {
    let app: App;
    before(async () => { app = await StartTestApp(); row.setup?.(app); });
    after(() => app.Stop());
    for (const [key, label, userId] of Actors) {
      test(`${label} -> ${row.expect[key]}`, async () => {
        const response = await fetch(app.Base + row.path, {
          method: row.method,
          headers: { 'Content-Type': 'application/json', ...(userId ? { Authorization: `Bearer ${app.Tokens.get(userId)}` } : {}) },
          body: row.body === undefined ? undefined : JSON.stringify(row.body),
        });
        assert.equal(response.status, row.expect[key]);
      });
    }
  });
}

describe('MATRIKS: rute yang tidak ada', () => {
  test('rute tidak dikenal untuk pengguna login -> 404', async () => {
    const app = await StartTestApp();
    assert.equal((await app.Call(Ids.Admin, 'GET', '/api/tidak-ada')).Status, 404);
    app.Stop();
  });
  test('metode salah pada rute yang ada -> 404 (bukan 500)', async () => {
    const app = await StartTestApp();
    assert.equal((await app.Call(Ids.Admin, 'DELETE', '/api/me')).Status, 404);
    app.Stop();
  });
});

describe('MATRIKS: isolasi data antar creator pada daftar kuota', () => {
  test('creator hanya melihat kuotanya sendiri, admin melihat semua', async () => {
    const app = await StartTestApp();
    const add = app.Db.prepare("INSERT INTO Quota (UserId, PeriodType, TargetCount, StartDate, EndDate) VALUES (?, 'MONTHLY', 3, '2026-10-01T00:00:00.000Z', '2026-10-31T23:59:59.999Z')");
    add.run(Ids.Aiko); add.run(Ids.Raka);
    const raka = (await app.Call(Ids.Raka, 'GET', '/api/quotas')).Body as { UserId: number }[];
    assert.deepEqual(raka.map(q => q.UserId), [Ids.Raka]);
    const aiko = (await app.Call(Ids.Aiko, 'GET', '/api/quotas')).Body as { UserId: number }[];
    assert.deepEqual(aiko.map(q => q.UserId), [Ids.Aiko]);
    assert.equal(((await app.Call(Ids.Admin, 'GET', '/api/quotas')).Body as unknown[]).length, 2);
    app.Stop();
  });
});
