import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { CleanEnv, RemovedNames } from '../scripts/clean-env.mjs';

const Polluted = { TURSO_DATABASE_URL: 'libsql://miyunime-akun.turso.io', TURSO_AUTH_TOKEN: 'token-palsu', VERCEL: '1', VERCEL_ENV: 'production' };

describe('BUG-004: tes harus hermetik terhadap env deployment (TURSO_*, VERCEL)', () => {
  test('BUG-004a: tes seed tetap lulus saat env induk memuat TURSO_* dan VERCEL (seperti build Vercel)', () => {
    const env: Record<string, string | undefined> = { ...process.env, ...Polluted };
    delete env.NODE_TEST_CONTEXT;
    const run = spawnSync(process.execPath, ['--test', 'test/seed.test.ts'], { env, encoding: 'utf8' });
    const failed = run.stdout.split('\n').filter(line => /^\s*not ok/.test(line)).map(line => line.trim());
    assert.equal(run.status, 0, `tes seed gagal di env deployment:\n${failed.join('\n')}`);
  });

  test('BUG-004b: CleanEnv membuang TURSO_*, VERCEL*, CONFIRM_SEED, DATABASE_FILE, DEMO_PASSWORD dan mempertahankan variabel lain', () => {
    const env = { ...Polluted, VERCEL_URL: 'x.vercel.app', CONFIRM_SEED: 'yes', DATABASE_FILE: 'a.db', DEMO_PASSWORD: 'x', PATH: '/bin', NODE_ENV: 'test' };
    assert.deepEqual(CleanEnv(env), { PATH: '/bin', NODE_ENV: 'test' });
  });

  test('BUG-004c: CleanEnv tidak membuang variabel yang namanya hanya mirip (mis. MYVERCEL, TURSOX, PREVERCEL_X)', () => {
    const env = { MYVERCEL: '1', TURSOX: '1', PREVERCEL_X: '1', VERCELX: '1' };
    assert.deepEqual(CleanEnv(env), { MYVERCEL: '1', TURSOX: '1', PREVERCEL_X: '1', VERCELX: '1' });
  });

  test('BUG-004d: nilai tambahan (extra) tetap berlaku walau namanya termasuk variabel deployment', () => {
    assert.deepEqual(CleanEnv({ DATABASE_FILE: 'lama.db', PATH: '/bin' }, { DATABASE_FILE: 'tes.db' }), { PATH: '/bin', DATABASE_FILE: 'tes.db' });
  });

  test('BUG-004e: RemovedNames hanya memuat nama (bukan nilai rahasia), terurut', () => {
    const names = RemovedNames({ TURSO_AUTH_TOKEN: 'rahasia-123', PATH: '/bin', VERCEL: '1', TURSO_DATABASE_URL: 'u' });
    assert.deepEqual(names, ['TURSO_AUTH_TOKEN', 'TURSO_DATABASE_URL', 'VERCEL']);
    assert.ok(!names.join(',').includes('rahasia'));
  });

  test('BUG-004f: gerbang tes (test-gate.mjs) menjalankan tes dengan CleanEnv, bukan env mentah', () => {
    const source = readFileSync(new URL('../scripts/test-gate.mjs', import.meta.url), 'utf8');
    assert.match(source, /env:\s*CleanEnv\(\)/);
  });
});
