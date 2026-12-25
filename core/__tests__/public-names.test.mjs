// T2x-NEUTRALNI-JMENO: the public factory must not carry the owner's (or team's) personal names.
// Scans every text file under core/ (tests and fixtures included). The upstream is not in this repo at all (T9b), so nothing of it can be scanned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_NAMES = ['Filip', 'Alžběta', 'Hemerk']; // single source of the word list
// Known leftovers: none since T2z-DOLADENI-PARITA-JMENA (docs/rozhodnuti/T2z-doladeni.md). The mechanism stays: an entry is a posix path prefix relative to the repo root with the reason it is not fixed here.
// Shrink this list, never grow it - the first test below then enforces the cleanliness of the whole core/.
export const PENDING = [];

const SELF = 'core/__tests__/public-names.test.mjs'; // holds the word list itself, so it is the one file skipped
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BINARY_EXT = /\.(png|jpe?g|gif|ico|woff2?|zip|gz|pdf)$/i;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (!BINARY_EXT.test(name)) yield p;
  }
}

const rel = (p) => relative(ROOT, p).split(sep).join('/');
const pending = (path) => PENDING.some((e) => path.startsWith(e.prefix));
const hasName = (file) => FORBIDDEN_NAMES.some((w) => readFileSync(file, 'utf8').includes(w));

test('core/ has no personal names (the PENDING list is empty)', () => {
  const hits = [];
  for (const file of walk(join(ROOT, 'core'))) {
    const path = rel(file);
    if (path === SELF || pending(path)) continue;
    const text = readFileSync(file, 'utf8');
    for (const word of FORBIDDEN_NAMES) if (text.includes(word)) hits.push(`${path}: ${word}`);
  }
  assert.deepEqual(hits, []);
});

test('every PENDING entry still has a hit (a fixed one must be removed from the list)', () => {
  for (const { prefix } of PENDING) {
    assert.ok([...walk(join(ROOT, prefix))].some(hasName), `${prefix} is clean — remove it from PENDING`);
  }
});

test('the PENDING list is empty (a leftover must be fixed, not listed)', () => {
  assert.deepEqual(PENDING, []);
});
