import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { IsInstagramLink, ParseContentInput } from '../src/content.ts';

const Ig = (path: string) => `https://www.instagram.com${path}`;

describe('UNIT IsInstagramLink: tautan postingan Instagram', () => {
  const valid: [string, unknown][] = [
    ['post /p/', Ig('/p/Cabc123/')], ['tanpa www', 'https://instagram.com/p/Cabc123'], ['reel', Ig('/reel/Cabc-1_x/')], ['reels', Ig('/reels/Cabc/')],
    ['tv', Ig('/tv/Cabc/')], ['story dengan titik di username', Ig('/stories/user.name/1234567890')], ['spasi di tepi dipangkas', `  ${Ig('/p/Cabc123/')}  `],
    ['host huruf besar', 'HTTPS://WWW.INSTAGRAM.COM/p/Cabc123/'], ['dengan query', Ig('/p/Cabc123/?utm_source=ig')], ['dengan fragment', Ig('/p/Cabc123/#x')],
  ];
  const invalid: [string, unknown][] = [
    ['http bukan https', 'http://www.instagram.com/p/Cabc123/'], ['subdomain palsu', 'https://www.instagram.com.evil.com/p/abc/'],
    ['domain lain memuat kata instagram.com di path', 'https://evil.com/instagram.com/p/abc/'], ['kredensial yang menyamarkan host', 'https://instagram.com@evil.com/p/abc/'],
    ['domain mirip', 'https://notinstagram.com/p/abc/'], ['beranda saja', 'https://instagram.com/'], ['/p/ tanpa kode', 'https://instagram.com/p/'],
    ['profil pengguna', 'https://instagram.com/username'], ['halaman explore', Ig('/explore/')], ['subdomain m.', 'https://m.instagram.com/p/abc/'],
    ['story dengan id bukan angka', Ig('/stories/user/abc')], ['skema javascript', 'javascript:alert(1)'], ['skema ftp', 'ftp://instagram.com/p/abc'],
    ['string kosong', ''], ['bukan url', 'bukan url'], ['null', null], ['undefined', undefined], ['angka', 123], ['objek', {}], ['array', [Ig('/p/abc/')]],
  ];
  for (const [name, value] of valid) test(`menerima: ${name}`, () => assert.equal(IsInstagramLink(value), true));
  for (const [name, value] of invalid) test(`menolak: ${name}`, () => assert.equal(IsInstagramLink(value), false));
});

type Parsed = ReturnType<typeof ParseContentInput>;
const Ok = (r: Parsed) => {
  assert.ok('Input' in r, `seharusnya valid, dapat: ${JSON.stringify('Error' in r ? r.Error.Body : r)}`);
  return r.Input;
};
const Bad = (r: Parsed, pattern: RegExp) => {
  assert.ok('Error' in r, 'seharusnya ditolak');
  assert.equal(r.Error.Status, 400);
  assert.match((r.Error.Body as { Message: string }).Message, pattern);
};
const Base = { Title: 'Judul', Format: 'FEED' };

describe('UNIT ParseContentInput: Title', () => {
  test('judul dipangkas dari spasi tepi', () => assert.equal(Ok(ParseContentInput({ ...Base, Title: '  Halo  ' })).Title, 'Halo'));
  test('judul 120 karakter diterima (batas atas)', () => assert.equal(Ok(ParseContentInput({ ...Base, Title: 'a'.repeat(120) })).Title.length, 120));
  for (const [name, title] of [['kosong', ''], ['hanya spasi', '   '], ['121 karakter', 'a'.repeat(121)], ['angka', 123], ['null', null], ['undefined', undefined], ['objek', {}]] as const) {
    test(`judul ditolak: ${name}`, () => Bad(ParseContentInput({ ...Base, Title: title }), /Judul wajib/));
  }
});

describe('UNIT ParseContentInput: Format', () => {
  for (const f of ['FEED', 'REELS', 'STORY', 'CAROUSEL']) test(`format diterima: ${f}`, () => assert.equal(Ok(ParseContentInput({ ...Base, Format: f })).Format, f));
  for (const [name, f] of [['huruf kecil', 'feed'], ['tidak dikenal', 'TIKTOK'], ['kosong', ''], ['undefined', undefined], ['angka', 5], ['dengan spasi', ' FEED']] as const) {
    test(`format ditolak: ${name}`, () => Bad(ParseContentInput({ ...Base, Format: f }), /Format harus/));
  }
});

describe('UNIT ParseContentInput: Caption', () => {
  for (const [name, c, expected] of [['tidak diisi', undefined, null], ['null', null, null], ['string kosong tetap string kosong', '', ''], ['teks biasa', 'Halo dunia', 'Halo dunia'], ['2200 karakter (batas atas)', 'a'.repeat(2200), 'a'.repeat(2200)]] as const) {
    test(`caption diterima: ${name}`, () => assert.equal(Ok(ParseContentInput({ ...Base, Caption: c })).Caption, expected));
  }
  for (const [name, c] of [['2201 karakter', 'a'.repeat(2201)], ['angka', 123], ['objek', {}]] as const) test(`caption ditolak: ${name}`, () => Bad(ParseContentInput({ ...Base, Caption: c }), /Caption maksimal/));
});

describe('UNIT ParseContentInput: ScheduledAt', () => {
  for (const [name, v] of [['tidak diisi', undefined], ['null', null], ['string kosong', '']] as const) test(`jadwal kosong menjadi null: ${name}`, () => assert.equal(Ok(ParseContentInput({ ...Base, ScheduledAt: v })).ScheduledAt, null));
  test('ISO penuh dinormalkan ke UTC', () => assert.equal(Ok(ParseContentInput({ ...Base, ScheduledAt: '2026-12-25T10:30:00+07:00' })).ScheduledAt, '2026-12-25T03:30:00.000Z'));
  test('tanggal saja menjadi tengah malam UTC', () => assert.equal(Ok(ParseContentInput({ ...Base, ScheduledAt: '2026-12-25' })).ScheduledAt, '2026-12-25T00:00:00.000Z'));
  for (const [name, v] of [['teks bukan tanggal', 'besok pagi'], ['angka', 12345], ['objek', {}]] as const) test(`jadwal ditolak: ${name}`, () => Bad(ParseContentInput({ ...Base, ScheduledAt: v }), /Jadwal upload tidak valid/));
});

describe('UNIT ParseContentInput: LinkDraft', () => {
  for (const [name, v] of [['tidak diisi', undefined], ['null', null], ['string kosong', ''], ['hanya spasi', '   ']] as const) test(`draft kosong menjadi null: ${name}`, () => assert.equal(Ok(ParseContentInput({ ...Base, LinkDraft: v })).LinkDraft, null));
  for (const [name, v] of [['https', 'https://drive.google.com/file/d/abc'], ['http', 'http://contoh.id/a'], ['dengan query', 'https://contoh.id/a?x=1&y=2']] as const) test(`draft diterima: ${name}`, () => assert.equal(Ok(ParseContentInput({ ...Base, LinkDraft: v })).LinkDraft, v));
  test('draft dipangkas dari spasi tepi', () => assert.equal(Ok(ParseContentInput({ ...Base, LinkDraft: ' https://a.id/x ' })).LinkDraft, 'https://a.id/x'));
  for (const [name, v] of [['javascript:', 'javascript:alert(1)'], ['data:', 'data:text/html,<b>x</b>'], ['ftp', 'ftp://a.id/f'], ['teks biasa', 'bukan url'], ['500+ karakter', `https://a.id/${'a'.repeat(500)}`], ['angka', 123], ['objek', {}]] as const) {
    test(`draft ditolak: ${name}`, () => Bad(ParseContentInput({ ...Base, LinkDraft: v }), /Tautan aset\/draft/));
  }
  test('draft tepat 500 karakter diterima', () => { const url = `https://a.id/${'a'.repeat(487)}`; assert.equal(url.length, 500); assert.equal(Ok(ParseContentInput({ ...Base, LinkDraft: url })).LinkDraft, url); });
});
