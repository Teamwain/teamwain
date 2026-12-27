// T100e (#1120): what the tests of many files share: the real reader and one with a single place changed (a mutant), and a set of files described at once.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { linkModules } from '../file-page.mjs';
import { describeBatch, prepareBatch } from '#core/intake/batch/describe.mjs';
import { readFile } from '#core/intake/batch/read.mjs';

export const ROOT = join(import.meta.dirname, '..', '..', '..');
const warn = console.warn; console.warn = () => {}; // pdf.js misses a canvas in Node, only its drawing needs one
export const lib = await import('../../../wizard/vendor/pdf/pdf.min.mjs');
globalThis.pdfjsWorker = await import('../../../wizard/vendor/pdf/pdf.worker.min.mjs');
console.warn = warn;

export const enc = (s) => new TextEncoder().encode(s);
export const real = { readFile, prepareBatch, describeBatch };
/** The same modules with one place of one file changed. */
function mutant(file, from, to) {
  const code = linkModules({ 'core/intake/batch/read.mjs': ['readFile'], 'core/intake/batch/describe.mjs': ['prepareBatch', 'describeBatch'] }, (rel) => {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    if (rel !== `core/intake/${file}`) return src;
    if (src.split(from).length !== 2) throw new Error(`anchor must occur once in ${file}: ${from}`);
    return src.replace(from, to);
  });
  return new Function(`return ${code}`)();
}
export const guarded = async (check, ...cuts) => { await check(real); for (const cut of cuts) await assert.rejects(async () => check(mutant(...cut)), assert.AssertionError, cut[1]); };
export const readAll = (files, m = real) => Promise.all(files.map(async ([name, bytes], i) => ({ ...await m.readFile({ name, bytes: typeof bytes === 'string' ? enc(bytes) : bytes }, { pdf: lib }), key: `f${i}` })));
export const batch = async (files, m = real, o) => { const docs = await readAll(files, m), prepared = m.prepareBatch(docs, 'cs'); return { prepared, ...m.describeBatch(prepared, o) }; };
