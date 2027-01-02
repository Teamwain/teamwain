// T95f1 (#923): the YAML reader: the same answer as the `yaml` library (a dev dependency) on real files and tricky shapes, a refusal for the rest, no long run on hostile text.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { YAML_LIMITS, YamlProblem, lineOf, readYaml } from '../yaml-read.mjs';
import { workClock } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
/** Numbers stay text in our reader, and a mapping has no prototype: both sides are brought to one shape. */
const plain = (v) => (Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : typeof v === 'number' ? String(v) : v);
const same = (text, name) => assert.deepEqual(plain(readYaml(text)), plain(parse(text, { merge: true, intAsBigInt: false })), name);
const refused = (text, code) => assert.throws(() => readYaml(text), (e) => e instanceof YamlProblem && (!code || e.code === code) && Number.isInteger(e.line), text.slice(0, 60));

describe('the same answer as the library', () => {
  test('the recipe of our own starter', () => {
    const text = readFileSync(join(ROOT, 'templates/starter-app/flutter/codemagic.yaml'), 'utf8');
    const ours = readYaml(text);
    const lib = parse(text, { merge: true });
    assert.deepEqual(ours.workflows['android-release'].publishing, { __proto__: null, ...ours.workflows['android-release'].publishing });
    assert.deepEqual(plain(ours.workflows['ios-release'].publishing), plain(lib.workflows['ios-release'].publishing));
    assert.deepEqual(plain(ours.workflows['android-release'].scripts), plain(lib.workflows['android-release'].scripts));
  });
  test('every workflow of this repository', () => {
    const dir = join(ROOT, '.github/workflows');
    const files = readdirSync(dir).filter((f) => f.endsWith('.yml'));
    assert.ok(files.length > 20);
    for (const f of files) assert.deepEqual(Object.keys(readYaml(readFileSync(join(dir, f), 'utf8')).jobs), Object.keys(parse(readFileSync(join(dir, f), 'utf8')).jobs), f);
  });
  test('small shapes', () => {
    for (const text of [
      'a: 1\nb: "x # y" # note\nc: \'it\'\'s\'\n', 'a:\n- 1\n- b: 2\n  c: 3\n-\n  d: 4\n', 'a: [x, "y, z", {b: c, d: [e]}]\n', 'a: {b: c,\n  d: [1,\n  2]}\n',
      'base: &b\n  x: one\n  y: two\nuse:\n  <<: *b\n  y: own\n', 'l:\n  - &one first\n  - *one\n', 'l: &l [a, b]\nm: *l\n', 'a: plain text\n  that goes on\nb: x\n',
      'a: |\n  one\n    two\n\n  three\nb: >-\n  four\n  five\n', 'a: "one\n  two"\nb: ~\nc:\nd: true\n', '- - a\n  - b\n- c\n', '---\na: b#c\n"q k": https://x.y/z\n', 'a: "q\\"\\n"\n',
    ]) same(text, text);
  });
});

test('the line of a key; `__proto__` is a key like any other', () => {
  const map = readYaml('a: 1\n\n# note\nb:\n  c: 2\n__proto__: x\n');
  assert.equal(lineOf(map, 'b'), 4);
  assert.equal(lineOf(map.b, 'c'), 5);
  assert.equal(map.polluted, undefined);
  assert.deepEqual(Object.keys(map), ['a', 'b', '__proto__']);
});

test('what is not surely read is refused, with a code and a line and never with the text', () => {
  for (const [text, code] of [['a: b: c\n'], ['a: 1\na: 2\n', 'duplicate'], ['a: *none\n', 'alias'], ['a: &x [*x]\n', 'alias'], ['a: !!js/function x\n', 'unsupported'], ['\ta: 1\n', 'tab'], ['a: [1, 2\n', 'flow'],
    ['a: "open\nb: 1\n', 'quote'], ['a: 1\n  b: 2\n'], ['a: 1\n---\nb: 2\n'], ['? a\n: b\n'], ['a:\n    b: 1\n  c: 2\n'], ['<<: text\n', 'merge'], ['a: "x" y\n', 'shape'], ['a: "\\x41"\n', 'unsupported']]) refused(text, code);
  try { readYaml('a: 1\ntoken-value-here\n'); assert.fail(); } catch (e) { assert.doesNotMatch(e.message, /token-value/); assert.equal(e.line, 2); }
});

describe('line ends of a text over more lines: letter for letter as the library', () => {
  const shapes = {
    'a note, blank lines and commands in `>`': 's: >\n  # note\n\n  flutter build ipa\n\n  app-store-connect publish --app-store\nz: 1\n',
    'lines set in deeper in `>`': 's: >\n  one\n  two\n    deep\n    deep too\n\n  three\n\n\n  four\nz: 1\n',
    'blank lines at the start and the end': 's: >\n\n\n  one\n\n\nz: |\n\n  two\n\n\n',
    'every ending': ['>', '>-', '>+', '|', '|-', '|+'].map((h, i) => `k${i}: ${h}\n  a\n  b\n\n\n`).join('') + 'z: 1\n',
    'a given depth': 's: |2\n    deep\n  two\nt: >2-\n    deep\n  two\nz: 1\n',
    'only blank lines': 's: |\n\n\nt: >+\n\n\nz: 1\n',
    'plain text': 's: one\n  two\n\n  three\n\n\n  four\nz: 1\n',
    'double quotes': 's: "one\n  two\n\n  three\n\n\n  # four"\nz: 1\n',
    'a line joined by a backslash': 's: "one\\\n  two \\\\\n  three"\nz: 1\n',
    'single quotes': "s: 'one\n\n  it''s\n  two'\nz: 1\n",
    'quotes in brackets': 's: ["one\n\n  # two", three\n\n  four]\nz: 1\n',
  };
  for (const [name, text] of Object.entries(shapes)) test(name, () => same(text, name));
  test('a note ends a plain text; what follows is refused like in the library', () => {
    for (const text of ['a: one\n  # note\n  two\n', 'a: one # note\n  two\n', 'a: one\n  two # note\n  three\n']) { refused(text, 'shape'); assert.throws(() => parse(text)); }
  });
});

describe('hostile text ends quickly', () => {
  const quick = (name, fn) => test(name, () => { const spent = workClock(); fn(); assert.ok(spent() < 3000); });
  quick('too long, too many lines, too deep', () => {
    refused('a'.repeat(YAML_LIMITS.chars + 1), 'tooBig');
    refused('\n'.repeat(YAML_LIMITS.lines + 1), 'tooBig');
    refused(Array.from({ length: 200 }, (_, i) => `${' '.repeat(i)}a:`).join('\n'), 'tooDeep');
    refused(`a: ${'['.repeat(1000)}${']'.repeat(1000)}`, 'tooDeep');
  });
  quick('a chain of merges and aliases does not multiply', () => {
    const wide = `a0: &a0 {${Array.from({ length: 100 }, (_, i) => `k${i}: 1`).join(', ')}}\n`;
    refused(wide + Array.from({ length: 2000 }, (_, i) => `b${i}:\n  <<: *a0\n`).join(''), 'tooBig');
    readYaml(`a0: &a0 [x]\n${Array.from({ length: 60 }, (_, i) => `a${i + 1}: &a${i + 1} [*a${i}, *a${i}, *a${i}]`).join('\n')}\n`);
  });
  quick('long lines of spaces, quotes, colons and brackets', () => {
    for (const line of [`a${' '.repeat(250_000)}b`, '"" '.repeat(80_000), 'a: '.repeat(80_000), `a: "${'\\"'.repeat(100_000)}`, `a: ${'[]'.repeat(100_000)}`, `a: ${"'' ".repeat(80_000)}`, `a: "\n${' "" \n'.repeat(5000)}`]) {
      try { readYaml(line); } catch (e) { assert.ok(e instanceof YamlProblem, e.stack); }
    }
  });
});
