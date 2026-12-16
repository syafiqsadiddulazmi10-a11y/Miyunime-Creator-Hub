import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CsvCell, ParseFilter, ToCsv } from '../src/report.ts';

describe('UNIT CsvCell: sel CSV aman dan sesuai RFC 4180', () => {
  const cases: [string, unknown, string][] = [
    ['null menjadi kosong', null, ''], ['undefined menjadi kosong', undefined, ''], ['teks biasa', 'abc', 'abc'], ['koma dikutip', 'a,b', '"a,b"'],
    ['tanda kutip digandakan dan dikutip', 'a"b', '"a""b"'], ['seluruh teks berkutip', '"x"', '"""x"""'], ['baris baru dikutip', 'a\nb', '"a\nb"'], ['carriage return dikutip', 'a\rb', '"a\rb"'],
    ['unicode tidak berubah', 'Kopi ☕ 日本', 'Kopi ☕ 日本'], ['spasi di depan rumus bukan injeksi', ' =x', ' =x'], ['tanda = di tengah aman', 'a=b', 'a=b'],
    ['angka tidak diubah', 5, '5'], ['angka negatif tidak diberi apostrof', -5, '-5'], ['nol', 0, '0'], ['desimal', 1.5, '1.5'], ['boolean', true, 'true'],
    ['CSV injection: diawali =', '=SUM(A1)', "'=SUM(A1)"], ['CSV injection: diawali +', '+1', "'+1"], ['CSV injection: diawali -', '-1+1', "'-1+1"],
    ['CSV injection: diawali @', '@cmd', "'@cmd"], ['CSV injection: diawali tab', '\tx', "'\tx"], ['CSV injection berkoma: apostrof lalu dikutip', '=1,2', `"'=1,2"`],
    ['rumus berbahaya HYPERLINK', '=HYPERLINK("http://evil","klik")', `"'=HYPERLINK(""http://evil"",""klik"")"`],
  ];
  for (const [name, input, expected] of cases) test(name, () => assert.equal(CsvCell(input), expected));
});

describe('UNIT ToCsv', () => {
  test('baris dipisah CRLF dan diakhiri CRLF', () => assert.equal(ToCsv([['a', 'b'], ['c', 'd']]), 'a,b\r\nc,d\r\n'));
  test('satu sel', () => assert.equal(ToCsv([['x']]), 'x\r\n'));
  test('sel berkoma dikutip tanpa merusak kolom lain', () => assert.equal(ToCsv([['Judul', 'a,b', 3]]), 'Judul,"a,b",3\r\n'));
  test('tanpa baris tetap menghasilkan CRLF tunggal (perilaku saat ini)', () => assert.equal(ToCsv([]), '\r\n'));
  test('injeksi di baris data dinetralkan, header aman tetap', () => assert.equal(ToCsv([['Nama'], ['=cmd|calc']]), "Nama\r\n'=cmd|calc\r\n"));
});

describe('UNIT ParseFilter: filter laporan konten', () => {
  const Parse = (q: string) => ParseFilter(new URLSearchParams(q));
  const F = (q: string) => { const r = Parse(q); assert.ok('Filter' in r, `seharusnya valid: ${q}`); return r.Filter; };
  const Err = (q: string, pattern: RegExp) => { const r = Parse(q); assert.ok('Error' in r, `seharusnya ditolak: ${q}`); assert.equal(r.Error.Status, 400); assert.match((r.Error.Body as { Message: string }).Message, pattern); };

  test('tanpa parameter: semua filter null', () => assert.deepEqual(F(''), { CreatorId: null, Status: null, Format: null, From: null, To: null, Q: null }));
  test('CreatorId angka menjadi number', () => assert.equal(F('CreatorId=12').CreatorId, 12));
  for (const v of ['abc', '1.5', '-1', '12abc', '1e3']) test(`CreatorId ditolak: ${v}`, () => Err(`CreatorId=${v}`, /angka/));
  for (const s of ['DRAFT', 'SUBMITTED', 'REVISION', 'APPROVED', 'SCHEDULED', 'UPLOADED']) test(`Status diterima: ${s}`, () => assert.equal(F(`Status=${s}`).Status, s));
  for (const s of ['BASI', 'draft', "DRAFT' OR 1=1 --"]) test(`Status ditolak: ${s}`, () => Err(`Status=${encodeURIComponent(s)}`, /Status harus/));
  for (const f of ['FEED', 'REELS', 'STORY', 'CAROUSEL']) test(`Format diterima: ${f}`, () => assert.equal(F(`Format=${f}`).Format, f));
  for (const f of ['TIKTOK', 'reels']) test(`Format ditolak: ${f}`, () => Err(`Format=${f}`, /Format harus/));
  test('From menjadi awal hari UTC', () => assert.equal(F('From=2026-10-01').From, '2026-10-01T00:00:00.000Z'));
  test('To bersifat inklusif sampai 23:59:59.999 UTC', () => assert.equal(F('To=2026-10-31').To, '2026-10-31T23:59:59.999Z'));
  test('From sama dengan To diterima (satu hari penuh)', () => { const f = F('From=2026-10-05&To=2026-10-05'); assert.equal(f.From, '2026-10-05T00:00:00.000Z'); assert.equal(f.To, '2026-10-05T23:59:59.999Z'); });
  for (const v of ['kemarin', '2026-02-30', '2026-13-01', '01-10-2026', '2026-10-1']) test(`tanggal ditolak: ${v}`, () => Err(`From=${v}`, /YYYY-MM-DD/));
  test('To tidak valid ditolak', () => Err('To=bukan', /YYYY-MM-DD/));
  test('From setelah To ditolak', () => Err('From=2026-10-31&To=2026-10-01', /tidak boleh setelah/));
  test('Q dipangkas', () => assert.equal(F('Q=%20anime%20').Q, 'anime'));
  test('Q hanya spasi menjadi null', () => assert.equal(F('Q=%20%20').Q, null));
  test('parameter tidak dikenal diabaikan, bukan galat', () => assert.equal(F('Foo=bar').Q, null));
});
