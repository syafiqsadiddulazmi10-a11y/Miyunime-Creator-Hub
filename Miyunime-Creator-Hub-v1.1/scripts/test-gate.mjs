// Gerbang kualitas: menjalankan seluruh unit test dan MENOLAK (exit code != 0) bila
//   1) ada satu pun tes yang gagal/dibatalkan/dilewati, atau
//   2) jumlah tes kurang dari batas minimum (MIN_TESTS, bawaan 200), supaya tes tidak bisa "dikurangi" agar tampak hijau.
// Deploy hanya berjalan bila skrip ini keluar dengan kode 0.
import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CleanEnv, RemovedNames } from './clean-env.mjs';

const root = resolve(import.meta.dirname, '..');
const min = Number(process.env.MIN_TESTS ?? 200);
const files = readdirSync(join(root, 'test')).filter(f => f.endsWith('.test.ts')).sort().map(f => join('test', f));
const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: root, env: CleanEnv(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const output = `${run.stdout}${run.stderr}`;
writeFileSync(join(root, 'test-results.log'), output);

const num = name => Number(new RegExp(`^# ${name} (\\d+)`, 'm').exec(output)?.[1] ?? NaN);
const total = num('tests'), pass = num('pass'), fail = num('fail'), cancelled = num('cancelled'), skipped = num('skipped'), todo = num('todo');
const failures = [...output.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map(m => m[1].trim());

const line = (label, value) => console.log(`  ${label.padEnd(22)} ${value}`);
console.log('=== GERBANG TES ===');
line('Berkas tes', files.length);
line('Total tes', total);
line('Lulus', pass);
line('Gagal', fail);
line('Dibatalkan/dilewati', `${cancelled}/${skipped + todo}`);
line('Minimum yang diwajibkan', min);
line('Env deployment diabaikan', RemovedNames().join(', ') || '-');

const problems = [];
if (Number.isNaN(total)) problems.push('ringkasan tes tidak terbaca (runner tes gagal berjalan)');
if (fail > 0 || cancelled > 0) problems.push(`${fail} tes gagal, ${cancelled} dibatalkan`);
if (skipped + todo > 0) problems.push(`${skipped + todo} tes dilewati/todo (tidak boleh ada tes yang dimatikan)`);
if (total < min) problems.push(`jumlah tes ${total} di bawah minimum ${min}`);
if (run.status !== 0 && problems.length === 0) problems.push(`runner tes keluar dengan kode ${run.status}`);

if (problems.length) {
  console.log('\nHASIL: GAGAL, deploy DIBLOKIR');
  for (const p of problems) console.log(`  - ${p}`);
  for (const f of [...new Set(failures)].slice(0, 15)) console.log(`  tes gagal: ${f}`);
  console.log('  (log lengkap: test-results.log)');
  process.exit(1);
}
console.log(`\nHASIL: SEMUA ${total} TES LULUS (minimum ${min} terpenuhi), boleh lanjut deploy`);
