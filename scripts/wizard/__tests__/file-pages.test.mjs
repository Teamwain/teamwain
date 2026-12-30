// T89g (#1077): one page for a file per language: a person downloads only the texts of theirs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTS } from '#core/intake/xlsx/texts.mjs';
import { FILE_PAGES, filePage } from '../file-page.mjs';
import { json, wiz } from './helpers.mjs';

const L = wiz('langs');
const all = Object.fromEntries(L.LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));

test('the wizard opens the page of its own language, and that page holds its texts and none of the other new languages', () => {
  const ram = wiz('soubor-ram');
  assert.deepEqual(Object.entries(FILE_PAGES), L.LANGS.map((l) => [ram.pageOf(l), l]));
  assert.equal(new Set(L.LANGS.map(ram.pageOf)).size, L.LANGS.length);
  assert.equal(ram.pageOf('../x'), 'soubor.html');
  const inside = ['cs', 'en', 'de']; // they stand in the reader itself
  for (const [name, own] of Object.entries(FILE_PAGES)) {
    const frame = Object.assign(new EventTarget(), { setAttribute() {} });
    ram.mount({ ownerDocument: { documentElement: { getAttribute: () => 'light' }, defaultView: new EventTarget(), createElement: () => frame }, appendChild() {} }, { lang: own });
    assert.equal(frame.src, name);
    const page = filePage(own);
    for (const l of L.LANGS) {
      assert.equal(page.includes(JSON.stringify(all[l]['file.title'])), l === own, `${own}: ${l}`);
      assert.equal(page.includes(TEXTS[l]['private.values']), l === own || inside.includes(l), `${own}: reader ${l}`);
    }
  }
  assert.throws(() => filePage('xx'), /no texts in xx/);
});
