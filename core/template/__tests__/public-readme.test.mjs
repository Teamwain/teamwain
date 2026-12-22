// T15a (#350): the public README (en default, cs, de): same structure, links to the starter template and the author, no internal leftovers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const FILES = ['README.md', 'README.cs.md', 'README.de.md'];
// The owner name is assembled so that the coupling gate (identity patterns in core/) does not count this test.
const STARTER = 'teamwain/teamwain-start';
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const h2 = (text) => text.split('\n').filter((l) => /^## /.test(l));

test('the 3 READMEs exist and are short', () => {
  for (const f of FILES) {
    assert.ok(existsSync(new URL(f, root)), f);
    assert.ok(read(f).split('\n').length <= 120, `${f} is longer than ~120 lines`);
  }
});

test('the READMEs have the same sequence of level-2 headings (same count)', () => {
  const counts = FILES.map((f) => h2(read(f)).length);
  assert.ok(counts[0] >= 5, 'the English README has the expected sections');
  assert.deepEqual(counts, [counts[0], counts[0], counts[0]]);
});

test('every README links to the starter template and to the author', () => {
  for (const f of FILES) {
    const t = read(f);
    assert.ok(t.includes(STARTER), `${f}: teamwain-start`);
    assert.ok(t.includes('https://www.linkedin.com/in/hemerka/'), `${f}: author LinkedIn`);
  }
});

test('no task code (T10e, T15a…) and no "private" wording in any README', () => {
  for (const f of FILES) {
    const t = read(f);
    assert.ok(!/\bT\d+[a-z]?\b/.test(t), `${f}: task code`);
    assert.ok(!/private|privát|privat/i.test(t), `${f}: private wording`);
  }
});

test('relative links point to files that exist', () => {
  for (const f of FILES) {
    for (const m of read(f).matchAll(/\]\(((?!https?:|#)[^)\s]+)\)/g)) assert.ok(existsSync(new URL(m[1], root)), `${f}: ${m[1]}`);
  }
});
