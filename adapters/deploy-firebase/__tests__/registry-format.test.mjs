// Registry format 1 record = 1 line - node --test, no network. Ported from the upstream test; real files replaced by the sample project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFormatted, formatBuildSa, formatRegistry } from '../lib/registry-format.mjs';
import { serializeRegistry } from '../lib/registry.mjs';
import { makeProject } from './fixture.mjs';

const fn = (name, over = {}) => ({ trigger: 'callable', name, class: 'normal', codebase: 'default', module: 'platform', secrets: [], ...over });
const reg = (functions) => ({ $comment: 'x', schemaVersion: 1, functions });

test('skutečné soubory v repu jsou ve formátu (registry-check by jinak padal)', () => {
  const root = makeProject();
  const file = join(root, 'deploy/registry.json');
  writeFileSync(file, formatRegistry(JSON.parse(readFileSync(file, 'utf8'))));
  assert.equal(checkFormatted('registry', readFileSync(file, 'utf8')).ok, true);
  writeFileSync(join(root, 'deploy/build-sa.json'), formatBuildSa({ schemaVersion: 1, functions: ['b', 'a'] }));
  const r = checkFormatted('build-sa', readFileSync(join(root, 'deploy/build-sa.json'), 'utf8'));
  assert.equal(r.ok, true, r.reason);
});

test('idempotence: formát(formát(x)) = formát(x); řazení podle jména nezávisí na vstupním pořadí', () => {
  const a = formatRegistry(reg([fn('b'), fn('a'), fn('c')]));
  assert.equal(formatRegistry(JSON.parse(a)), a);
  assert.equal(formatRegistry(reg([fn('c'), fn('a'), fn('b')])), a);
  const b = formatBuildSa({ $comment: 'x', schemaVersion: 1, functions: ['z', 'a', 'm'] });
  assert.equal(formatBuildSa(JSON.parse(b)), b);
  assert.deepEqual(JSON.parse(b).functions, ['a', 'm', 'z']);
  assert.equal(serializeRegistry(reg([fn('b'), fn('a')])), formatRegistry(reg([fn('a'), fn('b')])));
});

test('1 záznam = 1 řádek, pevné pořadí polí, neznámé pole se nezahodí', () => {
  const text = formatRegistry(reg([fn('b', { zzz: 1 }), fn('a')]));
  const lines = text.split('\n');
  assert.equal(lines.filter((l) => l.startsWith('    {"name":')).length, 2);
  assert.match(text, /\{"name":"a","module":"platform","codebase":"default","class":"normal","trigger":"callable","secrets":\[\]\}/);
  assert.match(text, /"name":"b".*"zzz":1\}/);
  // adding a function changes only the lines around its place, not the whole file
  const plus = formatRegistry(reg([fn('b', { zzz: 1 }), fn('a'), fn('aa')])).split('\n');
  assert.equal(plus.length, lines.length + 1);
});

test('duplicitní jméno / chybějící jméno / neplatný JSON = chyba, ne tiché sloučení', () => {
  assert.throws(() => formatRegistry(reg([fn('a'), fn('a')])), /twice/);
  assert.throws(() => formatRegistry(reg([{ module: 'x' }])), /without a name/);
  assert.throws(() => formatBuildSa({ functions: ['a', 'a'] }), /twice/);
  assert.equal(checkFormatted('registry', '{ broken').ok, false);
  const r = checkFormatted('build-sa', JSON.stringify({ functions: ['b', 'a'] }, null, 2));
  assert.equal(r.ok, false); assert.match(r.reason, /1 record = 1 line/);
  assert.equal(checkFormatted('nope', '{}').ok, false);
});

test('tříbodové sloučení po záznamech: přidání na obou stranách projde, stejná funkce změněná různě = konflikt', async () => {
  const { mergeRecords } = await import('../lib/registry-format.mjs');
  const base = reg([fn('a'), fn('b')]);
  const ours = reg([fn('a'), fn('b', { class: 'critical' }), fn('pr_new')]);        // PR: change b, a new function
  const theirs = reg([fn('a', { secrets: ['K'] }), fn('master_new')]);             // base branch: change a, delete b, a new function
  let r = mergeRecords(base, ours, theirs);
  assert.deepEqual(r.conflicts, ['b']);                                             // b deleted on the base branch, changed in the PR
  r = mergeRecords(base, ours, reg([fn('a', { secrets: ['K'] }), fn('b'), fn('master_new')]));
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.merged.functions.map((f) => f.name), ['a', 'b', 'master_new', 'pr_new']);
  assert.deepEqual(r.merged.functions[0].secrets, ['K']);
  assert.equal(r.merged.functions[1].class, 'critical');
  const l = mergeRecords({ functions: ['a'] }, { functions: ['a', 'x'] }, { functions: ['a', 'y'] }, { kind: 'list' });
  assert.deepEqual(l.merged.functions, ['a', 'x', 'y']);
  assert.equal(formatRegistry(r.merged), formatRegistry(JSON.parse(formatRegistry(r.merged))));
});

test('SCHED-1: jobControl a jobControlReason mají pevné místo hned za trigger (před secrets)', () => {
  const text = formatRegistry(reg([{ secrets: [], jobControlReason: 'r', jobControl: 'none', trigger: 'schedule', name: 'a', class: 'normal', codebase: 'default', module: 'platform' }]));
  assert.match(text, /"trigger":"schedule","jobControl":"none","jobControlReason":"r","secrets":\[\]/);
});
