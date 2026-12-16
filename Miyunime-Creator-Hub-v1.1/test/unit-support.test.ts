import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { HashPassword, VerifyPassword } from '../src/auth.ts';
import { Csv, Fail, Ok } from '../src/http.ts';
import { MaskEmail, NewId } from '../src/logger.ts';
import { OpenDatabase } from '../src/db.ts';

describe('UNIT MaskEmail: penyamaran email di log', () => {
  const cases: [string, unknown, string][] = [
    ['email biasa', 'Aiko@miyunime.id', 'A***@miyunime.id'], ['huruf pertama dipertahankan', 'a@b.id', 'a***@b.id'], ['tanpa @ menjadi ***', 'tanpa-at', '***'],
    ['@ di posisi pertama menjadi ***', '@x.id', '***'], ['string kosong', '', ''], ['undefined', undefined, ''], ['null', null, ''], ['objek', {}, ''], ['angka', 123, ''],
    ['spasi di tepi dipangkas', '  spasi@x.id ', 's***@x.id'],
  ];
  for (const [name, input, expected] of cases) test(name, () => assert.equal(MaskEmail(input), expected));
  test('hasil dibatasi 80 karakter', () => assert.equal(MaskEmail(`a@${'d'.repeat(200)}`).length, 80));
  test('bagian lokal email tidak pernah muncul penuh', () => assert.ok(!MaskEmail('rahasia.sekali@x.id').includes('rahasia')));
});

describe('UNIT HashPassword dan VerifyPassword (scrypt)', () => {
  test('format salt:hash heksadesimal', () => assert.match(HashPassword('abc'), /^[0-9a-f]{32}:[0-9a-f]{64}$/));
  test('sandi yang sama menghasilkan hash berbeda (salt acak)', () => assert.notEqual(HashPassword('abc'), HashPassword('abc')));
  test('sandi benar lolos', () => assert.equal(VerifyPassword('abc12345', HashPassword('abc12345')), true));
  test('sandi salah ditolak', () => assert.equal(VerifyPassword('abc12346', HashPassword('abc12345')), false));
  test('huruf besar kecil dibedakan', () => assert.equal(VerifyPassword('abc', HashPassword('Abc')), false));
  test('spasi di ujung dibedakan', () => assert.equal(VerifyPassword('abc ', HashPassword('abc')), false));
  test('sandi unicode didukung', () => assert.equal(VerifyPassword('sandi☕日本', HashPassword('sandi☕日本')), true));
  test('sandi kosong bisa di-hash dan hanya cocok dengan kosong', () => { const h = HashPassword(''); assert.equal(VerifyPassword('', h), true); assert.equal(VerifyPassword('x', h), false); });
  for (const [name, stored] of [['null', null], ['string kosong', ''], ['tanpa pemisah', 'abc'], ['hanya pemisah', ':'], ['hash kosong', 'abcd:'], ['salt kosong', ':abcd']] as const) {
    test(`hash tersimpan rusak ditolak tanpa galat: ${name}`, () => assert.equal(VerifyPassword('apa saja', stored), false));
  }
});

describe('UNIT utilitas http dan logger', () => {
  test('NewId: 8 karakter heksadesimal', () => assert.match(NewId(), /^[0-9a-f]{8}$/));
  test('NewId: 500 nilai tanpa tabrakan', () => assert.equal(new Set(Array.from({ length: 500 }, NewId)).size, 500));
  test('Ok: status bawaan 200', () => assert.deepEqual(Ok({ a: 1 }), { Status: 200, Body: { a: 1 } }));
  test('Ok: status khusus 201', () => assert.equal(Ok({}, 201).Status, 201));
  test('Fail: bentuk pesan galat', () => assert.deepEqual(Fail(404, 'Tidak ada'), { Status: 404, Body: { Message: 'Tidak ada' } }));
  test('Csv: BOM UTF-8 agar Excel membaca karakter Indonesia dengan benar', () => assert.equal(Csv('a,b', 'x.csv').Raw, '\uFEFFa,b'));
  test('Csv: header unduhan berisi nama berkas', () => { const h = Csv('a', 'laporan.csv').Headers!; assert.match(h['Content-Type'], /^text\/csv/); assert.equal(h['Content-Disposition'], 'attachment; filename="laporan.csv"'); });
});

describe('UNIT database: pengaturan koneksi', () => {
  const Pragma = (db: ReturnType<typeof OpenDatabase>, name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[0];
  test('foreign key aktif', () => assert.equal(Pragma(OpenDatabase(':memory:'), 'foreign_keys'), 1));
  test('busy_timeout 5000 ms agar seed dan server tidak saling mengunci (BUG-001)', () => assert.equal(Pragma(OpenDatabase(':memory:'), 'busy_timeout'), 5000));
  test('email akun unik tanpa membedakan huruf besar kecil', () => {
    const db = OpenDatabase(':memory:');
    db.prepare("INSERT INTO User (Name, Role, Email) VALUES ('A', 'CREATOR', 'Aiko@x.id')").run();
    assert.throws(() => db.prepare("INSERT INTO User (Name, Role, Email) VALUES ('B', 'CREATOR', 'aiko@X.ID')").run(), /UNIQUE/);
  });
  test('akun tanpa email boleh banyak (kolom opsional)', () => {
    const db = OpenDatabase(':memory:');
    db.prepare("INSERT INTO User (Name, Role) VALUES ('A', 'CREATOR')").run();
    db.prepare("INSERT INTO User (Name, Role) VALUES ('B', 'CREATOR')").run();
    assert.equal((db.prepare('SELECT COUNT(*) AS C FROM User').get() as { C: number }).C, 2);
  });
});

/** Memuat skrip UI di sandbox tanpa browser untuk menguji fungsi murninya. */
function LoadUi(files: string[]) {
  const panels: any[] = [];
  const sandbox: any = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: {}, fetch: async () => ({}), URLSearchParams, console };
  const context = vm.createContext(sandbox);
  for (const f of files) vm.runInContext(readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'), context, { filename: f });
  return { context, panels, Eval: (code: string) => vm.runInContext(code, context) };
}

describe('UNIT UI: Esc mencegah XSS pada innerHTML', () => {
  const ui = LoadUi(['app.js']);
  const Esc = (v: unknown) => { (ui.context as any).__v = v; return ui.Eval('Esc(__v)'); };
  const cases: [string, unknown, string][] = [
    ['ampersand', 'a&b', 'a&amp;b'], ['kurung sudut', '<b>', '&lt;b&gt;'], ['tanda kutip ganda', '"x"', '&quot;x&quot;'], ['tanda kutip tunggal', "'x'", '&#39;x&#39;'],
    ['null menjadi kosong', null, ''], ['undefined menjadi kosong', undefined, ''], ['angka menjadi teks', 5, '5'], ['teks biasa tak berubah', 'Halo dunia', 'Halo dunia'],
    ['payload img onerror', '<img src=x onerror=alert(1)>', '&lt;img src=x onerror=alert(1)&gt;'], ['payload script', '<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
    ['keluar dari atribut', '" onmouseover="alert(1)', '&quot; onmouseover=&quot;alert(1)'], ['tidak ganda-escape secara tersembunyi', '&amp;', '&amp;amp;'],
  ];
  for (const [name, input, expected] of cases) test(name, () => assert.equal(Esc(input), expected));
  test('hasil Esc tidak pernah memuat karakter < > " \' mentah dari input berbahaya', () => assert.ok(!/[<>"']/.test(Esc(`<a href="x" onclick='y'>`))));
  test('FormatDate: null dan string kosong menjadi tanda hubung', () => { assert.equal(ui.Eval('FormatDate(null)'), '-'); assert.equal(ui.Eval('FormatDate("")'), '-'); });
  test('FormatDate: tanggal valid memuat tahunnya', () => assert.match(ui.Eval('FormatDate("2026-10-15T08:00:00.000Z")'), /2026/));
});

describe('UNIT UI: setiap panel terdaftar dengan bentuk yang benar', () => {
  const files = ['notifications.js', 'content.js', 'dashboard.js', 'review.js', 'quota-settings.js', 'report.js', 'activity.js'];
  const registered: { file: string; panel: any }[] = [];
  for (const file of files) {
    const hook = (p: any) => registered.push({ file, panel: p });
    const context = vm.createContext({ localStorage: { getItem: () => null }, document: {}, console }) as any;
    // Skrip panel memakai helper dari app.js hanya saat Render, jadi cukup memuat app.js lalu menimpa RegisterPanel dengan kait pengumpul.
    vm.runInContext(readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), context);
    context.RegisterPanel = hook;
    vm.runInContext(readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8'), context, { filename: file });
  }
  for (const file of files) {
    test(`${file}: mendaftarkan panel dengan Roles, Title, Order, Render`, () => {
      const entries = registered.filter(r => r.file === file);
      assert.ok(entries.length >= 1, 'tidak ada panel terdaftar');
      for (const { panel } of entries) {
        assert.ok(Array.isArray(panel.Roles) && panel.Roles.length > 0 && panel.Roles.every((r: string) => ['ADMIN', 'CREATOR'].includes(r)));
        assert.equal(typeof panel.Title, 'function');
        assert.equal(typeof panel.Render, 'function');
        assert.equal(typeof panel.Order, 'number');
      }
    });
  }
  for (const role of ['ADMIN', 'CREATOR']) {
    test(`nilai Order unik di antara panel yang tampil untuk ${role} (urutan tampil pasti)`, () => {
      const orders = registered.filter(r => Array.from(r.panel.Roles).includes(role)).map(r => r.panel.Order);
      assert.ok(orders.length >= 4, 'minimal 4 panel');
      assert.equal(new Set(orders).size, orders.length, orders.join(','));
    });
  }
  test('panel khusus admin tidak pernah terdaftar untuk creator (review, kuota, laporan)', () => {
    for (const file of ['review.js', 'quota-settings.js', 'report.js']) for (const { panel } of registered.filter(r => r.file === file)) assert.equal(JSON.stringify(panel.Roles), '["ADMIN"]', file);
  });
  test('dashboard pribadi hanya untuk creator dan dashboard ringkasan hanya untuk admin', () => {
    const roles = registered.filter(r => r.file === 'dashboard.js').map(r => JSON.stringify(r.panel.Roles)).sort();
    assert.deepEqual(roles, ['["ADMIN"]', '["CREATOR"]']);
  });
});

describe('BUG-002: tombol Keluar tidak boleh tampil di halaman login', () => {
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  test('CSS memaksa atribut hidden menang atas display bawaan kelas', () => assert.match(css, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/));
  test('aturan [hidden] berada setelah .who { display: flex } atau memakai !important', () => assert.ok(css.indexOf('.who { display: flex') < css.indexOf('[hidden]') || /!important/.test(css)));
  test('HTML menandai area pengguna dan tombol keluar tersembunyi sejak awal', () => assert.match(html, /id="who"\s+hidden/));
  test('layar login tersembunyi sejak awal dan dibuka oleh skrip, bukan sebaliknya', () => assert.match(html, /id="login"[^>]*hidden/));
});
