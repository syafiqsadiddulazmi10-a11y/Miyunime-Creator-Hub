import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { EnsureSchema, LibsqlDb } from '../src/database.ts';
import { ClientIp, MaxBodyBytes, SecurityHeaders } from '../src/server.ts';
import { CreateVercelHandler } from '../src/vercel-handler.ts';
import { SeedDemoData } from '../src/seed-data.ts';
import { MaxLoginFailures } from '../src/auth.ts';
import { CreateFakeLibsql } from './fake-libsql.ts';

const Root = new URL('../', import.meta.url);
const Read = (path: string) => readFileSync(new URL(path, Root), 'utf8');

async function Seeded() {
  const db = new LibsqlDb(CreateFakeLibsql());
  await EnsureSchema(db);
  await SeedDemoData(db, new Date(), 'SandiUji-123');
  return db;
}

/** Meniru cara Vercel memanggil fungsi: server HTTP yang meneruskan (req, res) ke handler. */
async function Host(handler: (req: IncomingMessage, res: ServerResponse) => unknown, before?: (req: IncomingMessage) => Promise<void> | void) {
  const server = createServer(async (req, res) => {
    await before?.(req);
    await handler(req, res);
  });
  await new Promise<void>(r => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const Stop = () => { server.closeAllConnections(); server.close(); };
  Open.push(Stop);
  return { Base: base, Stop };
}
// Server yang tersisa (mis. karena sebuah tes gagal sebelum memanggil Stop) ditutup di akhir agar proses tes tidak menggantung.
const Open: (() => void)[] = [];
after(() => Open.forEach(stop => stop()));
const Json = (base: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  // Batas waktu: permintaan yang menggantung (mis. menunggu stream yang sudah habis) harus gagal cepat, bukan membuat tes macet.
  fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(4000) });

describe('VERCEL: fungsi serverless (handler yang dipanggil per permintaan)', () => {
  test('koneksi database dibuka SEKALI per instance dan dipakai ulang antar permintaan', async () => {
    let opened = 0;
    const db = await Seeded();
    const host = await Host(CreateVercelHandler(async () => { opened++; return { Db: db }; }, () => {}));
    for (let i = 0; i < 4; i++) assert.equal((await Json(host.Base, '/api/healthz')).status, 200);
    assert.equal(opened, 1);
    host.Stop();
  });
  test('permintaan bersamaan saat cold start tidak membuka koneksi berkali-kali', async () => {
    let opened = 0;
    const db = await Seeded();
    const host = await Host(CreateVercelHandler(async () => { opened++; await new Promise(r => setTimeout(r, 30)); return { Db: db }; }, () => {}));
    await Promise.all([1, 2, 3, 4, 5].map(() => Json(host.Base, '/api/healthz')));
    assert.equal(opened, 1);
    host.Stop();
  });
  test('gagal membuka database: 500 dengan ErrorId, pesan teknis hanya di log; permintaan berikutnya mencoba lagi', async () => {
    const lines: any[] = [];
    const db = await Seeded();
    let attempts = 0;
    const host = await Host(CreateVercelHandler(async () => {
      attempts++;
      if (attempts === 1) throw new Error('TURSO_DATABASE_URL belum diatur di Vercel');
      return { Db: db };
    }, e => lines.push(e)));
    const first = await Json(host.Base, '/api/login', { Email: 'admin@miyunime.id', Password: 'SandiUji-123' });
    const body: any = await first.json();
    assert.equal(first.status, 500);
    assert.match(body.ErrorId, /^[0-9a-f]{8}$/);
    assert.ok(!JSON.stringify(body).includes('TURSO'), 'pesan teknis tidak boleh sampai ke pengguna');
    assert.ok(lines.some(l => l.Event === 'UNHANDLED_ERROR' && /TURSO_DATABASE_URL/.test(l.Error)));
    assert.equal((await Json(host.Base, '/api/login', { Email: 'admin@miyunime.id', Password: 'SandiUji-123' })).status, 200);
    assert.equal(attempts, 2);
    host.Stop();
  });
  test('/healthz dan /api/healthz sama-sama sehat; 503 bila database tidak bisa dibuka', async () => {
    const ok = await Host(CreateVercelHandler(async () => ({ Db: await Seeded() }), () => {}));
    for (const path of ['/healthz', '/api/healthz']) {
      const res = await Json(ok.Base, path);
      assert.equal(res.status, 200, path);
      assert.deepEqual(await res.json(), { Status: 'ok' });
    }
    ok.Stop();
    const bad = await Host(CreateVercelHandler(async () => { throw new Error('tidak bisa terhubung'); }, () => {}));
    assert.equal((await Json(bad.Base, '/api/healthz')).status, 503);
    bad.Stop();
  });
  test('body yang sudah di-parse runtime Vercel (req.body, stream habis) tetap terbaca', async () => {
    const db = await Seeded();
    const host = await Host(CreateVercelHandler(async () => ({ Db: db }), () => {}), async req => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      (req as any).body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    });
    const res = await Json(host.Base, '/api/login', { Email: 'aiko@miyunime.id', Password: 'SandiUji-123' });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as any).User.Name, 'Aiko');
    host.Stop();
  });
  test('req.body berupa string atau Buffer JSON juga terbaca', async () => {
    const db = await Seeded();
    for (const wrap of [(s: string) => s, (s: string) => Buffer.from(s)]) {
      const host = await Host(CreateVercelHandler(async () => ({ Db: db }), () => {}), async req => {
        for await (const _ of req) { /* habiskan stream */ }
        (req as any).body = wrap(JSON.stringify({ Email: 'dewi@miyunime.id', Password: 'SandiUji-123' }));
      });
      assert.equal((await Json(host.Base, '/api/login', { x: 1 })).status, 200);
      host.Stop();
    }
  });
  test('getter req.body yang melempar galat (JSON rusak di runtime) menjadi 400, bukan 500', async () => {
    const db = await Seeded();
    const host = await Host(CreateVercelHandler(async () => ({ Db: db }), () => {}), req => {
      Object.defineProperty(req, 'body', { get() { throw new Error('JSON rusak'); } });
    });
    assert.equal((await Json(host.Base, '/api/login', { a: 1 })).status, 400);
    host.Stop();
  });
  test('body pra-parse yang terlalu besar ditolak 413', async () => {
    const db = await Seeded();
    const host = await Host(CreateVercelHandler(async () => ({ Db: db }), () => {}), async req => {
      for await (const _ of req) { /* habiskan */ }
      (req as any).body = { Email: 'x'.repeat(MaxBodyBytes + 10), Password: 'y' };
    });
    assert.equal((await Json(host.Base, '/api/login', { a: 1 })).status, 413);
    host.Stop();
  });
  test('di Vercel pembatas login memakai IP dari header proxy: IP berbeda tidak saling memblokir', async () => {
    process.env.VERCEL = '1';
    try {
      const db = await Seeded();
      const host = await Host(CreateVercelHandler(async () => ({ Db: db }), () => {}));
      const attempt = (ip: string, password: string) => Json(host.Base, '/api/login', { Email: 'sari@miyunime.id', Password: password }, { 'X-Forwarded-For': ip });
      for (let i = 0; i < MaxLoginFailures; i++) assert.equal((await attempt('203.0.113.5', 'salah')).status, 401);
      assert.equal((await attempt('203.0.113.5', 'SandiUji-123')).status, 429);
      assert.equal((await attempt('198.51.100.9', 'SandiUji-123')).status, 200);
      host.Stop();
    } finally {
      delete process.env.VERCEL;
    }
  });
});

describe('VERCEL: ClientIp (alamat klien di belakang proxy)', () => {
  const cases: [string, Record<string, string | string[] | undefined>, string | undefined, Record<string, string | undefined>, string][] = [
    ['tanpa proxy: header diabaikan (bisa dipalsukan klien)', { 'x-forwarded-for': '6.6.6.6' }, '10.0.0.1', {}, '10.0.0.1'],
    ['tanpa proxy dan tanpa soket', {}, undefined, {}, '-'],
    ['Vercel: x-real-ip diutamakan', { 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }, '10.0.0.1', { VERCEL: '1' }, '1.1.1.1'],
    ['Vercel: x-forwarded-for entri pertama', { 'x-forwarded-for': '2.2.2.2, 3.3.3.3' }, '10.0.0.1', { VERCEL: '1' }, '2.2.2.2'],
    ['TRUST_PROXY mengaktifkan header', { 'x-forwarded-for': '4.4.4.4' }, '10.0.0.1', { TRUST_PROXY: '1' }, '4.4.4.4'],
    ['Vercel tanpa header: kembali ke soket', {}, '10.0.0.1', { VERCEL: '1' }, '10.0.0.1'],
    ['header berupa larik', { 'x-forwarded-for': ['5.5.5.5', '6.6.6.6'] }, '10.0.0.1', { VERCEL: '1' }, '5.5.5.5'],
    ['header sangat panjang dipotong 64 karakter', { 'x-real-ip': 'a'.repeat(200) }, '10.0.0.1', { VERCEL: '1' }, 'a'.repeat(64)],
    ['spasi di sekitar dipangkas', { 'x-forwarded-for': '  7.7.7.7  ,8.8.8.8' }, '10.0.0.1', { VERCEL: '1' }, '7.7.7.7'],
  ];
  for (const [name, headers, socket, env, expected] of cases) test(name, () => assert.equal(ClientIp(headers, socket, env), expected));
});

describe('VERCEL: konfigurasi proyek', () => {
  const config = JSON.parse(Read('vercel.json'));
  const pkg = JSON.parse(Read('package.json'));
  test('vercel.json berupa JSON valid dengan perintah build yang menjalankan gerbang tes', () => {
    assert.equal(config.buildCommand, 'npm run vercel-build');
    assert.match(pkg.scripts['vercel-build'], /^npm run test:gate && npm run build:vercel$/);
  });
  test('header keamanan di vercel.json (file statis) identik dengan yang dikirim fungsi API', () => {
    const fromJson = Object.fromEntries(config.headers[0].headers.map((h: { key: string; value: string }) => [h.key, h.value]));
    for (const [key, value] of Object.entries(SecurityHeaders)) assert.equal(fromJson[key], value, key);
    assert.match(fromJson['Strict-Transport-Security'], /max-age=/);
    assert.equal(config.headers[0].source, '/(.*)');
  });
  test('file statis dilayani dari public/ dan /healthz dialihkan ke fungsi', () => {
    assert.equal(config.outputDirectory, 'public');
    assert.deepEqual(config.rewrites, [{ source: '/healthz', destination: '/api/healthz' }]);
  });
  test('satu fungsi catch-all menangani semua /api/*', () => {
    assert.ok(existsSync(new URL('api/[...path].js', Root)));
    const entry = Read('api/[...path].js');
    assert.match(entry, /import handler from '\.\.\/lib\/vercel-handler\.js'/);
    assert.match(entry, /export default handler/);
    assert.ok(config.functions['api/[...path].js']);
    assert.equal(readdirSync(new URL('api/', Root)).length, 1, 'hanya satu berkas fungsi di api/');
  });
  test('region fungsi diatur dan batas durasi wajar', () => {
    assert.deepEqual(config.regions, ['sin1']);
    assert.ok(config.functions['api/[...path].js'].maxDuration <= 60);
  });
  test('dependensi hanya klien libSQL, Node dikunci ke 22.x', () => {
    assert.deepEqual(Object.keys(pkg.dependencies), ['@libsql/client']);
    assert.equal(pkg.engines.node, '22.x');
  });
  test('index.html hanya memuat berkas yang ada di public/ (tidak ada 404 di Vercel)', () => {
    const html = Read('public/index.html');
    const refs = [...html.matchAll(/(?:src|href)="\/([^"#?]+)"/g)].map(m => m[1]);
    assert.ok(refs.length >= 8);
    for (const ref of refs) assert.ok(existsSync(new URL(`public/${ref}`, Root)), ref);
  });
  test('UI memanggil API lewat jalur relatif /api (satu domain dengan fungsi, tanpa CORS)', () => {
    for (const file of readdirSync(new URL('public/', Root)).filter(f => f.endsWith('.js'))) {
      const code = Read(`public/${file}`);
      assert.ok(!/https?:\/\/[^'"`\s]*\/api/.test(code), `${file}: URL API absolut`);
    }
  });
});

describe('VERCEL: hasil build berjalan sebagai JavaScript biasa (tanpa pengupas tipe)', () => {
  const out = mkdtempSync(join(tmpdir(), 'lib-'));
  const build = spawnSync(process.execPath, ['scripts/build-vercel.mjs', out], { cwd: new URL('.', Root), encoding: 'utf8' });
  test('build-vercel sukses dan menghasilkan modul yang dibutuhkan fungsi', () => {
    assert.equal(build.status, 0, build.stderr);
    for (const f of ['vercel-handler.js', 'server.js', 'database.js', 'auth.js', 'content.js', 'seed-data.js']) assert.ok(existsSync(join(out, f)), f);
    assert.ok(!existsSync(join(out, 'server-main.js')) && !existsSync(join(out, 'seed.js')), 'berkas CLI tidak ikut');
  });
  test('tidak ada rujukan .ts tersisa dan tidak ada sintaks TypeScript', () => {
    for (const f of readdirSync(out)) {
      const code = readFileSync(join(out, f), 'utf8');
      assert.ok(!/from\s+['"][^'"]+\.ts['"]/.test(code) && !/import\(\s*['"][^'"]+\.ts['"]/.test(code), `${f}: rujukan .ts`);
      assert.ok(!/^import type /m.test(code) && !/\binterface \w+ \{/.test(code), `${f}: sintaks tipe`);
    }
  });
  test('modul hasil build dimuat dan melayani permintaan dengan --no-experimental-strip-types (Node murni)', () => {
    const script = `
      import { pathToFileURL } from 'node:url';
      const lib = f => import(pathToFileURL(${JSON.stringify(out)} + '/' + f).href);
      const { OpenDatabase, SqliteDb } = await lib('db.js');
      const { CreateServer } = await lib('server.js');
      const { SeedDemoData } = await lib('seed-data.js');
      const db = new SqliteDb(OpenDatabase(':memory:'));
      await SeedDemoData(db, new Date(), 'SandiUji-123');
      const server = CreateServer(db);
      await new Promise(r => server.listen(0, r));
      const base = 'http://127.0.0.1:' + server.address().port;
      const health = await (await fetch(base + '/healthz')).json();
      const login = await (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Email: 'admin@miyunime.id', Password: 'SandiUji-123' }) })).json();
      const dash = await (await fetch(base + '/api/dashboard/admin', { headers: { Authorization: 'Bearer ' + login.Token } })).json();
      console.log(JSON.stringify({ health, role: login.User.Role, creators: dash.Summary.TotalCreators }));
      server.closeAllConnections(); server.close();`;
    const run = spawnSync(process.execPath, ['--no-experimental-strip-types', '--input-type=module', '-e', script], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').pop()!), { health: { Status: 'ok' }, role: 'ADMIN', creators: 4 });
  });
  test('fungsi hasil build mengimpor database.js tanpa memuat node:sqlite (Vercel memakai Turso)', () => {
    assert.ok(!/^import .*node:sqlite/m.test(readFileSync(join(out, 'database.js'), 'utf8')));
    assert.ok(!/^import .*node:sqlite/m.test(readFileSync(join(out, 'vercel-handler.js'), 'utf8')));
    assert.ok(!/^import .*node:sqlite/m.test(readFileSync(join(out, 'server.js'), 'utf8')));
  });
});
