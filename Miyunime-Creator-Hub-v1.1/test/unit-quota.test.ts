import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ComputeQuotaEnd, ParseStartDate } from '../src/quota-settings.ts';
import { ComputeQuotaStatus } from '../src/quota.ts';

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('UNIT ComputeQuotaEnd: akhir periode kuota dihitung server', () => {
  const cases: [string, string, string, string][] = [
    ['WEEKLY', '2026-10-01', '2026-10-07T23:59:59.999Z', 'mingguan biasa'],
    ['WEEKLY', '2026-12-28', '2027-01-03T23:59:59.999Z', 'mingguan melewati pergantian tahun'],
    ['WEEKLY', '2028-02-26', '2028-03-03T23:59:59.999Z', 'mingguan melewati 29 Februari (tahun kabisat)'],
    ['WEEKLY', '2026-02-25', '2026-03-03T23:59:59.999Z', 'mingguan melewati Februari bukan kabisat'],
    ['MONTHLY', '2026-10-01', '2026-10-31T23:59:59.999Z', 'bulanan dari tanggal 1 berakhir di akhir bulan'],
    ['MONTHLY', '2026-10-15', '2026-11-14T23:59:59.999Z', 'bulanan dari pertengahan bulan'],
    ['MONTHLY', '2026-12-01', '2026-12-31T23:59:59.999Z', 'bulanan Desember'],
    ['MONTHLY', '2026-12-31', '2027-01-30T23:59:59.999Z', 'bulanan dari 31 Desember ke Januari'],
    ['MONTHLY', '2026-01-31', '2026-02-27T23:59:59.999Z', '31 Januari dipotong ke akhir Februari (28 hari)'],
    ['MONTHLY', '2028-01-31', '2028-02-28T23:59:59.999Z', '31 Januari dipotong ke akhir Februari kabisat (29 hari)'],
    ['MONTHLY', '2026-03-31', '2026-04-29T23:59:59.999Z', '31 Maret dipotong ke 30 April'],
    ['MONTHLY', '2026-05-31', '2026-06-29T23:59:59.999Z', '31 Mei dipotong ke 30 Juni'],
    ['MONTHLY', '2026-11-30', '2026-12-29T23:59:59.999Z', '30 November ke Desember'],
  ];
  for (const [type, start, end, name] of cases) test(`${type} ${start}: ${name}`, () => assert.equal(ComputeQuotaEnd(type, D(start)).toISOString(), end));

  test('periode berikutnya dimulai tepat 1 milidetik setelah akhir (tanpa celah atau tumpang tindih)', () => {
    assert.equal(ComputeQuotaEnd('MONTHLY', D('2026-10-01')).getTime() + 1, D('2026-11-01').getTime());
    assert.equal(ComputeQuotaEnd('WEEKLY', D('2026-10-01')).getTime() + 1, D('2026-10-08').getTime());
  });
  test('sepanjang 2 tahun, akhir selalu setelah mulai dengan durasi wajar (mingguan 7 hari, bulanan 27 sampai 31 hari)', () => {
    for (let i = 0; i < 730; i++) {
      const start = new Date(D('2026-01-01').getTime() + i * 86_400_000);
      const weekly = (ComputeQuotaEnd('WEEKLY', start).getTime() - start.getTime() + 1) / 86_400_000;
      const monthly = (ComputeQuotaEnd('MONTHLY', start).getTime() - start.getTime() + 1) / 86_400_000;
      assert.equal(weekly, 7, start.toISOString());
      assert.ok(monthly >= 27 && monthly <= 31, `${start.toISOString()} -> ${monthly} hari`);
    }
  });
});

describe('UNIT ParseStartDate: tanggal mulai kuota', () => {
  const valid: [string, unknown, string][] = [
    ['tanggal biasa', '2026-10-01', '2026-10-01T00:00:00.000Z'], ['ISO penuh dengan Z', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00.000Z'],
    ['jam diabaikan (selalu tengah malam UTC)', '2026-10-01T15:30:00+07:00', '2026-10-01T00:00:00.000Z'], ['29 Februari tahun kabisat', '2028-02-29', '2028-02-29T00:00:00.000Z'],
    ['spasi di tepi dipangkas', ' 2026-10-01 ', '2026-10-01T00:00:00.000Z'], ['31 Desember', '2026-12-31', '2026-12-31T00:00:00.000Z'],
  ];
  const invalid: [string, unknown][] = [
    ['tanggal fiktif 30 Februari', '2026-02-30'], ['29 Februari bukan tahun kabisat', '2026-02-29'], ['bulan 13', '2026-13-01'], ['bulan 00', '2026-00-10'], ['hari 32', '2026-10-32'],
    ['hari 00', '2026-10-00'], ['tahun 2 digit', '26-10-01'], ['pemisah garis miring', '2026/10/01'], ['string kosong', ''], ['teks', 'besok'], ['null', null], ['undefined', undefined],
    ['angka', 20261001], ['objek', {}], ['waktu sampah setelah T (BUG-003)', '2026-10-01Txyz'], ['teks sampah setelah tanggal', '2026-10-01 oke'],
  ];
  for (const [name, input, iso] of valid) test(`menerima: ${name}`, () => assert.equal(ParseStartDate(input)?.toISOString(), iso));
  for (const [name, input] of invalid) test(`menolak: ${name}`, () => assert.equal(ParseStartDate(input), null));
});

describe('UNIT ComputeQuotaStatus: status kuota', () => {
  const now = new Date('2026-10-15T08:00:00.000Z');
  const cases: [string, number, number, string, string][] = [
    ['target tercapai tepat', 3, 3, '2026-10-31T23:59:59.999Z', 'FULFILLED'], ['melebihi target', 5, 3, '2026-10-31T23:59:59.999Z', 'FULFILLED'],
    ['target 0 selalu terpenuhi', 0, 0, '2026-10-31T23:59:59.999Z', 'FULFILLED'], ['kurang dan periode masih berjalan', 2, 3, '2026-10-31T23:59:59.999Z', 'IN_PROGRESS'],
    ['belum ada upload dan periode berjalan', 0, 4, '2026-10-31T23:59:59.999Z', 'IN_PROGRESS'], ['kurang dan periode sudah lewat', 2, 3, '2026-09-30T23:59:59.999Z', 'LATE'],
    ['nol upload dan periode lewat', 0, 1, '2026-09-30T23:59:59.999Z', 'LATE'], ['terpenuhi walau periode sudah lewat', 3, 3, '2026-09-30T23:59:59.999Z', 'FULFILLED'],
    ['batas: akhir periode tepat sama dengan sekarang masih berjalan', 1, 2, '2026-10-15T08:00:00.000Z', 'IN_PROGRESS'],
    ['batas: 1 milidetik setelah akhir periode menjadi terlambat', 1, 2, '2026-10-15T07:59:59.999Z', 'LATE'],
    ['batas: 1 milidetik sebelum akhir periode masih berjalan', 1, 2, '2026-10-15T08:00:00.001Z', 'IN_PROGRESS'],
  ];
  for (const [name, up, target, end, status] of cases) test(name, () => assert.equal(ComputeQuotaStatus(up, target, end, now), status));
});
