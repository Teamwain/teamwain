// T14b (#316): every code the code can produce has a text in every language (the catalog test only pins the profile titles).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, LOCALES_DIR } from '#core/i18n/index.mjs';

const SRC = join(import.meta.dirname, '..');
const read = (f) => readFileSync(join(SRC, f), 'utf8');
const keys = (lang) => Object.keys(JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'profiles.json'), 'utf8')));

test('every error code of the validator and every hint code of the rules has `profiles.error.*` / `profiles.note.*` in en, cs and de (and no unused text stays)', () => {
  const errorCodes = new Set([...read('advisor-result.mjs').matchAll(/\berr\('([a-z-]+)'/g)].map((m) => m[1]));
  const noteCodes = new Set([...read('select.mjs').matchAll(/notes\.push\('([A-Za-z]+)'\)/g)].map((m) => m[1]));
  assert.ok(errorCodes.size >= 15 && noteCodes.size >= 6, 'the greps find the codes');
  for (const lang of LANGUAGES) {
    const have = new Set(keys(lang));
    for (const c of errorCodes) assert.ok(have.has(`error.${c}`), `${lang}: error.${c}`);
    for (const c of noteCodes) assert.ok(have.has(`note.${c}`), `${lang}: note.${c}`);
    for (const k of have) {
      if (k.startsWith('error.')) assert.ok(errorCodes.has(k.slice(6)), `${lang}: unused ${k}`);
      if (k.startsWith('note.')) assert.ok(noteCodes.has(k.slice(5)), `${lang}: unused ${k}`);
    }
  }
});

test('the three catalogs have the same keys and the same {placeholders}', () => {
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  const load = (l) => JSON.parse(readFileSync(join(LOCALES_DIR, l, 'profiles.json'), 'utf8'));
  const en = load('en');
  for (const l of LANGUAGES) for (const [k, v] of Object.entries(load(l))) assert.equal(ph(v), ph(en[k]), `${l}/${k}`);
});
