// Menghasilkan lib/*.js (JavaScript biasa) dari src/*.ts supaya fungsi Vercel tidak bergantung pada kompilasi TypeScript.
// Memakai pengupas tipe bawaan Node (module.stripTypeScriptTypes), mesin yang sama dengan yang menjalankan tes.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(process.argv[2] ?? join(root, 'lib'));
const skip = new Set(['server-main.ts', 'seed.ts']); // hanya untuk CLI lokal, tidak dipakai di Vercel

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const files = readdirSync(join(root, 'src')).filter(f => f.endsWith('.ts') && !skip.has(f));
for (const file of files) {
  let code = stripTypeScriptTypes(readFileSync(join(root, 'src', file), 'utf8'), { mode: 'strip' });
  // import './x.ts' menjadi './x.js' (statis dan dinamis)
  code = code.replace(/(\bfrom\s+|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\.ts\2/g, '$1$2$3.js$2');
  if (/\.ts['"]/.test(code.replace(/\/\/.*$/gm, ''))) throw new Error(`${file}: masih ada rujukan ke .ts setelah dikonversi`);
  writeFileSync(join(out, file.replace(/\.ts$/, '.js')), code);
}
console.log(`[vercel] ${files.length} modul diubah menjadi JavaScript di ${out}`);
