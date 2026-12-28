// T63b+c (#607): guard — after the rename to Teamwain no tracked file (path or content) carries an old name (tovarna / TOVARNA /
// Tovarna / továrna …) outside the history (core/rename/map.mjs › KEEP_PATHS) and the names the map keeps on purpose (PRESERVE).
// No dual compatibility: an old name in code would mean the product still reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hasOldName, isKept, isValuesOnly, renamePath } from '../map.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|zip|gz|pdf)$/i;
const tracked = () => execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
const values = (node) => (typeof node === 'string' ? [node] : node && typeof node === 'object' ? Object.values(node).flatMap(values) : []);

/** `path` or `path:line` of every old name outside the exceptions. */
export function oldNameHits(files, read) {
  const hits = [];
  for (const f of files) {
    if (isKept(f)) continue;
    if (renamePath(f) !== f) hits.push(`${f} (path)`);
    if (BINARY.test(f)) continue;
    const text = read(f);
    if (text.includes('\u0000')) continue; // binary (jar, font …)
    if (isValuesOnly(f)) { if (values(JSON.parse(text)).some(hasOldName)) hits.push(`${f} (value)`); continue; }
    text.split('\n').forEach((l, i) => { if (hasOldName(l)) hits.push(`${f}:${i + 1}`); });
  }
  return hits;
}

test('no old name in tracked paths and contents outside the history', () => {
  assert.deepEqual(oldNameHits(tracked(), (f) => readFileSync(resolve(ROOT, f), 'utf8')), []);
});

test('mutation: the guard catches every old form and lets the history and the kept names through', () => {
  const files = { 'a.mjs': 'const x = process.env.TOVARNA_ROOT;', 'b.yml': 'uses: ./.github/workflows/tovarna-captain.yml', 'c.md': 'Továrna běží.',
    '.github/workflows/tovarna-x.yml': 'name: x', 'docs/rozhodnuti/old.md': 'tovarna', 'd.md': 'owner/tovarna-dev a tovarna-e2e',
    'docs/testy-parita-aliasy.json': '{ "pm name tovarna-ctl": "ours" }', 'e.json': '{ "a": "tovarna:idea" }' };
  assert.deepEqual(oldNameHits(Object.keys(files), (f) => files[f]), ['a.mjs:1', 'b.yml:1', 'c.md:1', '.github/workflows/tovarna-x.yml (path)', 'e.json:1']);
});
