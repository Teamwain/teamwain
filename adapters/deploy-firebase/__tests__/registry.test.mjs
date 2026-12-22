// Function registry - node --test. Ported from the upstream registry test; the real-repo scan runs over the sample project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { checkRegistry, serializeRegistry, loadRegistryFile, JOB_CONTROLS } from '../lib/registry.mjs';
import { exportsFromIndex } from '../lib/graph.mjs';
import { makeProject, REGISTRY } from './fixture.mjs';

test('zápis evidence je deterministický a nezávisí na pořadí vstupu', () => {
  const a = { name: 'b', module: 'x', codebase: 'default', targetCodebase: 'x', class: 'normal', trigger: 'callable', secrets: ['K2', 'K1'], secretsReachable: [] };
  const b = { ...a, name: 'a' };
  const s1 = serializeRegistry({ schemaVersion: 1, functions: [a, b] });
  const s2 = serializeRegistry({ schemaVersion: 1, functions: [b, a] });
  assert.equal(s1, s2);
  assert.match(s1, /"secrets":\["K2","K1"\]/);            // the whole record (lists too) is on one line
  assert.match(s1, /^    \{"name":"a",[^\n]*\},\n    \{"name":"b",[^\n]*\}\n  \]/m);
  assert.deepEqual(JSON.parse(s1).functions.map((f) => f.name), ['a', 'b']);
});

test('skutečná evidence = skutečné exporty všech codebases (rychlý režim)', () => {
  const root = makeProject();
  const reg = loadRegistryFile(join(root, 'deploy/registry.json'));
  const exportNames = [...exportsFromIndex(join(root, 'backend/src')).keys()];
  const errors = checkRegistry({ reg, exportNames, modules: ['core'], codebases: ['default'], owners: new Map(exportNames.map((n) => [n, ['default']])) });
  assert.deepEqual(errors, []);
  assert.deepEqual(exportNames.sort(), REGISTRY.functions.map((f) => f.name).sort());
});

test('sebetest CLI projde a vadu v evidenci CLI nahlásí jménem funkce', () => {
  // parity: the CLI half (registry-check --self-test) stays upstream; the synthetic half is ported
  const errors = checkRegistry({
    reg: { functions: [{ name: 'ssrPage', module: 'content', codebase: 'default', targetCodebase: 'edge', class: 'critical', trigger: 'http', secrets: [], secretsReachable: [] }] },
    exportNames: ['ssrPage', 'webhook'], modules: ['content'], extraCodebases: ['edge'],
  });
  assert.equal(errors.length, 2);                          // missing classReason + missing webhook
  assert.ok(errors.some((e) => e.fn === 'webhook'));
});

test('targetCodebase mimo moduly a options.extraCodebases je chyba (extraCodebases jsou data projektu)', () => {
  const reg = { functions: [{ name: 'x', module: 'm', codebase: 'default', targetCodebase: 'edge', class: 'normal', trigger: 'http', secrets: [] }] };
  const base = { reg, exportNames: ['x'], modules: ['m'] };
  assert.equal(checkRegistry(base).length, 1);
  assert.deepEqual(checkRegistry({ ...base, extraCodebases: ['edge'] }), []);
});

// ---- DOROVNANI (T2e3c): SCHED-1 jobControl, Ported from <upstream> scripts/deploy/__tests__/registry.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 ----
test('SCHED-1: každá naplánovaná funkce v evidenci má platné jobControl (a žádná jiná ho nemá)', () => {
  // The sample project has no scheduled function: a copy of its registry with scheduled ones is checked, plus the sample as it is.
  const base = { module: 'core', codebase: 'default', targetCodebase: 'core', class: 'normal', secrets: [], secretsReachable: [] };
  const reg = { schemaVersion: 1, functions: [...REGISTRY.functions,
    { ...base, name: 'jobA', trigger: 'schedule', jobControl: 'toggle' },
    { ...base, name: 'jobB', trigger: 'schedule', jobControl: 'none', jobControlReason: 'cannot be switched off by design' }] };
  const names = reg.functions.map((f) => f.name);
  const errors = checkRegistry({ reg, exportNames: names, modules: ['core'], codebases: ['default'], owners: new Map(names.map((n) => [n, ['default']])) });
  assert.deepEqual(errors, []);
  const sched = reg.functions.filter((f) => f.trigger === 'schedule');
  assert.equal(sched.filter((f) => JOB_CONTROLS.includes(f.jobControl)).length, sched.length);
  assert.deepEqual(sched.filter((f) => f.jobControl === 'none' && !String(f.jobControlReason ?? '').trim()).map((f) => f.name), []);
  assert.deepEqual(reg.functions.filter((f) => f.trigger !== 'schedule' && (f.jobControl !== undefined || f.jobControlReason !== undefined)).map((f) => f.name), []);
});

test('SCHED-1: checkRegistry hlásí jobControl vady jménem funkce', () => {
  const base = { name: 'j', module: 'x', codebase: 'default', targetCodebase: 'x', class: 'normal', trigger: 'schedule', secrets: [], secretsReachable: [] };
  const run = (f) => checkRegistry({ reg: { functions: [f] }, exportNames: ['j'], modules: ['x'], codebases: ['default'], owners: new Map([['j', ['default']]]) });
  assert.equal(run({ ...base, jobControl: 'toggle' }).length, 0);
  assert.equal(run(base).length, 1);
  assert.equal(run({ ...base, jobControl: 'x' }).length, 1);
  assert.equal(run({ ...base, jobControl: 'none' }).length, 1);
  assert.equal(run({ ...base, jobControl: 'toggle', jobControlReason: 'r' }).length, 1);
  assert.equal(run({ ...base, trigger: 'callable', jobControl: 'toggle' }).length, 1);
  assert.ok(run(base)[0].msg.includes('j') || run(base)[0].fn === 'j', 'the error names the function');
});
