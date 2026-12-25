// T24f (#570, audit S6): on `https://<owner>.github.io` every Pages site of the owner shares ONE origin (localStorage, and sessionStorage for a window opened by a sibling page).
// So the pulpit and the wizard must hold nothing there that another site of that origin could abuse: no token or cookie in the pulpit, only fixed non-secret keys, a validated language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../../', import.meta.url).pathname;
const read = (dir) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.js')).map((f) => ({ f: `${dir}/${f}`, src: readFileSync(join(ROOT, dir, f), 'utf8') }));
const code = (src) => src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'); // comments may talk about cookies

test('pulpit (ui/js): no cookie, no sessionStorage, no Authorization; fetch only a relative file, credentials omitted', () => {
  for (const { f, src } of read('ui/js')) {
    const c = code(src);
    assert.doesNotMatch(c, /document\.cookie|sessionStorage|Authorization|Bearer|indexedDB/, f);
    for (const m of c.matchAll(/fetch\(([^)]*)\)/g)) {
      assert.match(m[1], /^DEMO \? 'demo-status\.json' : 'status\.json', \{ cache: 'no-store', credentials: 'omit' \}$/, `${f}: unexpected fetch(${m[1]})`);
    }
  }
});

test('pulpit: the only key in localStorage is teamwain.lang, and its value is checked against the known languages before use', () => {
  const keys = new Set();
  for (const { src } of read('ui/js')) for (const m of code(src).matchAll(/\bstore\('([^']+)'/g)) keys.add(m[1]);
  assert.deepEqual([...keys], ['teamwain.lang']);
  const app = readFileSync(join(ROOT, 'ui/js/app.js'), 'utf8');
  assert.match(app, /S\.LANGS\.indexOf\(saved\) >= 0/, 'a foreign page of the same origin can write any string into teamwain.lang');
});

test('wizard: every storage key is namespaced `teamwain.`; the session token lives in sessionStorage (this tab), never in localStorage', () => {
  for (const { f, src } of read('wizard/js')) {
    const c = code(src);
    for (const m of c.matchAll(/\b(?:SESSION_KEY|DRAFT_KEY|LANG_KEY|ARRIVAL_KEY)\s*=\s*'([^']+)'/g)) assert.match(m[1], /^teamwain\./, f);
    assert.doesNotMatch(c, /localStorage[^;\n]*(?:SESSION_KEY|ARRIVAL_KEY|token|Bearer)/i, `${f}: the token must not reach localStorage`);
  }
});
