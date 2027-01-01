// T206 (#1417): licences of the libraries in the app - pure functions over the text of package-lock.json. All libraries here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appLibraries, COMMON_LICENCES, isPythonList, licenceGroup, MAX_EXPRESSION_CHARS, newLicences, shown } from '../licences.mjs';

const lock = (libs) => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app', license: 'UNLICENSED' }, ...Object.fromEntries(Object.entries(libs).map(([n, p]) => [`node_modules/${n}`, { version: '1.0.0', ...(typeof p === 'object' ? p : { license: p }) }])) } });
const brief = (list) => list.map((l) => `${l.change} ${l.name} ${l.licence} ${l.group}`);

const EXAMPLES = [
  ['MIT', 'common'],
  ['MIT OR GPL-2.0', 'common'],
  ['(MIT OR GPL-2.0)', 'common'],
  ['Apache-2.0 AND LGPL-3.0-or-later', 'conditional'],
  ['MIT AND (GPL-3.0-only OR ISC)', 'common'],
  ['MIT OR GPL-3.0-only AND MITNC-1.0', 'common'],
  ['(MIT OR ISC) AND MITNC-1.0', 'unknown'],
  ['AGPL-3.0', 'conditional'],
  ['GPL-2.0+', 'conditional'],
  ['GPL-2.0 WITH Classpath-exception-2.0', 'conditional'],
  ['MIT WITH made-up-exception', 'unknown'],
  [undefined, 'unknown'],
  ['', 'unknown'],
  ['SEE LICENSE IN x', 'unknown'],
  ['UNLICENSED', 'unknown'],
  ['MITNC-1.0', 'unknown'],
  ['MITNC-1.0 OR LGPL-3.0', 'conditional'],
  ['MIT\nOR ISC', 'unknown'],
  ['MIT\nwith one more rule', 'unknown'],
  ['(MIT', 'unknown'],
  ['MIT)', 'unknown'],
  ['MIT OR', 'unknown'],
  ['MIT ISC', 'unknown'],
  ['()', 'unknown'],
  [['MIT'], 'unknown'],
  ['('.repeat(100_000), 'unknown'],
  [`MIT${' OR MIT'.repeat(MAX_EXPRESSION_CHARS)}`, 'unknown'],
];
for (const [license, group] of EXAMPLES) test(`licenceGroup: ${JSON.stringify(license)?.slice(0, 50)} = ${group}`, () => assert.equal(licenceGroup(license), group));

test('every id of the common list is common, whatever the letter case', () => {
  for (const id of COMMON_LICENCES) { assert.equal(licenceGroup(id), 'common', id); assert.equal(licenceGroup(id.toLowerCase()), 'common', id); }
});

test('only libraries of the app: no development ones, no linked folders, not the project itself; an alias keeps its real name', () => {
  const text = lock({ a: 'MIT', b: { license: 'MITNC-1.0', dev: true }, c: { link: true }, d: { license: { type: 'ISC' } }, e: { name: '@made/up' }, 'a/node_modules/f': { license: 'GPL-3.0', devOptional: true } });
  assert.deepEqual(appLibraries(text).libraries, [
    { name: 'a', licence: 'MIT', group: 'common' }, { name: 'd', licence: 'ISC', group: 'common' }, { name: '@made/up', licence: null, group: 'unknown' }, { name: 'f', licence: 'GPL-3.0', group: 'conditional' },
  ]);
});

test('compared with the base: only what is new or has another licence', () => {
  const base = lock({ old: 'MITNC-1.0', swap: 'MIT', tool: { license: 'GPL-3.0', dev: true } });
  assert.deepEqual(newLicences(base, base), []);
  assert.deepEqual(newLicences(lock({ old: { version: '2.0.0', license: 'MITNC-1.0' }, swap: 'MIT', plain: 'ISC' }), base), [], 'a new version with the same licence, a new library with a common one');
  assert.deepEqual(brief(newLicences(lock({ old: 'MITNC-1.0', swap: 'MITNC-1.0', tool: 'GPL-3.0', fresh: {}, 'old/node_modules/fresh': {} }), base)), ['changed swap MITNC-1.0 unknown', 'added tool GPL-3.0 conditional', 'added fresh null unknown']);
  assert.deepEqual(newLicences(lock({ old: 'MIT' }), base), [], 'an unusual licence replaced by a common one');
  assert.deepEqual(brief(newLicences(base, null)), ['added old MITNC-1.0 unknown'], 'no lockfile on the base = everything is new');
});

test('the old shape without `packages`: licences are not stated, so only new names count', () => {
  const v1 = (deps) => JSON.stringify({ lockfileVersion: 1, dependencies: deps });
  const base = v1({ a: { version: '1.0.0', dependencies: { b: { version: '1.0.0' } } } });
  assert.deepEqual(brief(newLicences(v1({ a: { version: '2.0.0', dependencies: { b: {}, c: {} } }, d: { dev: true } }), base)), ['added c null unknown']);
  assert.deepEqual(newLicences(lock({ a: 'MITNC-1.0', b: {} }), base), [], 'the file only got the new shape');
  assert.deepEqual(newLicences(base, lock({ a: 'MIT', b: 'MIT' })), [], 'the file only got the old shape');
  assert.deepEqual(newLicences('{}', '{ }'), []);
});

test('a broken entry (null) is skipped and does not hide the other libraries, in both shapes', () => {
  const v3 = JSON.stringify({ packages: { 'node_modules/broken': null, 'node_modules/fresh': { license: 'MITNC-1.0' } } });
  assert.deepEqual(brief(newLicences(v3, null)), ['added fresh MITNC-1.0 unknown']);
  const v1 = JSON.stringify({ dependencies: { broken: null, a: { dependencies: { broken: null, b: {} } } } });
  assert.deepEqual(appLibraries(v1).libraries.map((l) => l.name), ['a', 'b']);
});

test('a name that is not a text is replaced by the one in the path and does not hide the other libraries', () => {
  const text = '{"packages":{"node_modules/broken":{"name":{"toString":1},"license":"MITNC-1.0"},"node_modules/fresh":{"license":"MITNC-1.0"}}}';
  const found = newLicences(text, null);
  assert.deepEqual(brief(found), ['added broken MITNC-1.0 unknown', 'added fresh MITNC-1.0 unknown']);
  assert.deepEqual(found.map((l) => shown(l.name)), ['broken', 'fresh']);
});

test('an unreadable list throws (the caller says so)', () => {
  for (const text of ['', 'null', '{ nope']) assert.throws(() => appLibraries(text));
});

test('shown: one line that is neither a workflow command nor markup', () => {
  assert.equal(shown('@made/up_x'), '@made/up_x');
  assert.equal(shown('x\n::error::y%0A<b>`z`[a](b)'), 'x ::error::y0Abza(b)');
  assert.ok(shown('a'.repeat(5000)).length < 120);
});

test('isPythonList: lists of the app, not of a tool folder', () => {
  for (const f of ['requirements.txt', 'api/requirements-dev.in', 'requirements/base.txt', 'api/requirements/prod.in', 'pyproject.toml', 'uv.lock']) assert.equal(isPythonList(f), true, f);
  for (const f of ['.semgrep/requirements.txt', 'docs/requirements.md', '.tool/requirements/base.txt', 'requirements/a/b.txt', 'package-lock.json']) assert.equal(isPythonList(f), false, f);
});

test('no network and no process: the module imports nothing and does not fetch', () => {
  const code = readFileSync(join(import.meta.dirname, '..', 'licences.mjs'), 'utf8');
  assert.doesNotMatch(code, /^import\b|\bimport\(|\bfetch\(|\brequire\(/m);
});
