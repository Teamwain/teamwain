// T74b (#643): the library workflow contract must match the committed baseline (breaks only across a real major version).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERMISSION_SCOPES, checkCompat, contractOf, diffContract, extractContract, formatBaseline, majorChanged } from '../compat.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const baseline = JSON.parse(readFileSync(join(ROOT, 'scripts', 'release', 'compat-baseline.json'), 'utf8'));
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

const wf = (wc) => contractOf(`on:\n  workflow_call:\n${wc}\njobs: {}\n`);
const BASE = `    inputs:
      a: { type: string, required: false, default: x }
      b: { type: boolean, required: true }
    secrets:
      s: { required: false }
    outputs:
      o: { value: v }`;
const base = { w: wf(BASE) };

test('real library workflows match the baseline (0 violations)', () => {
  const r = checkCompat(baseline, extractContract(ROOT), version);
  assert.deepEqual(r.violations, []);
  assert.deepEqual(Object.keys(baseline.contract), Object.keys(extractContract(ROOT)).sort(), 'a new workflow is recorded: npm run compat:snapshot');
});

test('baseline file is in the stable format', () => {
  assert.equal(readFileSync(join(ROOT, 'scripts', 'release', 'compat-baseline.json'), 'utf8'), formatBaseline(baseline));
});

test('identical contract and an added optional input/secret/output are compatible', () => {
  assert.deepEqual(diffContract(base, base), []);
  const head = { w: wf(BASE.replace('    secrets:', '      c: { type: string }\n    secrets:\n      t: { required: false }')) };
  assert.deepEqual(diffContract(base, head), []);
});

for (const [name, edit, re] of [
  ['removed input', (s) => s.replace('      a: { type: string, required: false, default: x }\n', ''), /input "a" removed/],
  ['removed secret', (s) => s.replace('      s: { required: false }', '      z: { required: false }'), /secret "s" removed/],
  ['removed output', (s) => s.replace('      o: { value: v }', '      p: { value: v }'), /output "o" removed/],
  ['changed type', (s) => s.replace('a: { type: string', 'a: { type: number'), /type string -> number/],
  ['optional -> required input', (s) => s.replace('required: false, default: x', 'required: true'), /input "a" became required/],
  ['new required input', (s) => s.replace('    secrets:', '      n: { type: string, required: true }\n    secrets:'), /new required input "n"/],
  ['new required secret', (s) => s.replace('    outputs:', '      r: { required: true }\n    outputs:'), /new required secret "r"/],
  ['optional -> required secret', (s) => s.replace('s: { required: false }', 's: { required: true }'), /secret "s" became required/],
]) {
  test(`violation: ${name}`, () => {
    const v = diffContract(base, { w: wf(edit(BASE)) });
    assert.ok(v.some((l) => re.test(l)), v.join('\n'));
  });
}

test('violation: removed workflow', () => {
  assert.deepEqual(diffContract(base, {}), ['w: workflow removed']);
});

test('a required input with a default is not a break', () => {
  const head = { w: wf(BASE.replace('    secrets:', '      n: { type: string, required: true, default: d }\n    secrets:')) };
  assert.deepEqual(diffContract(base, head), []);
});

test('T265 (#1599): a break between 0.9 and 0.10 stops the release (old projects merge that update by themselves); only a new major version lets it through', () => {
  const bl = { version: '0.9.0', contract: base };
  for (const v of ['0.9.1', '0.10.0']) { const r = checkCompat(bl, {}, v); assert.equal(r.ok, false, v); assert.equal(r.warning, '', `${v}: no advice to write the break into the baseline`); }
  const major = checkCompat(bl, {}, '1.0.0');
  assert.equal(major.ok, true); assert.equal(major.allowed, true); assert.match(major.warning, /compat:snapshot/);
  assert.equal(checkCompat({ version: '1.4.0', contract: base }, {}, '1.9.0').ok, false);
  const same = checkCompat(bl, base, '0.10.0');
  assert.equal(same.ok, true); assert.match(same.warning, /0\.9\.0 -> 0\.10\.0.*compat:snapshot/);
});

test('the caller templates keep their own rule: they may change between 0.x minors (callers.mjs)', () => {
  assert.equal(majorChanged('0.3.2', '0.3.9'), false);
  assert.equal(majorChanged('0.3.2', '0.4.0'), true);
  assert.equal(majorChanged('1.4.0', '2.0.0'), true);
  assert.equal(majorChanged('1.4.0', '1.9.0'), false);
});

test('a new workflow with a required input breaks nobody (no released project calls it), but the baseline has to learn it', () => {
  const r = checkCompat({ version: '0.9.0', contract: base }, { ...base, fresh: wf(BASE) }, '0.9.1');
  assert.deepEqual(r.violations, []); assert.match(r.warning, /new: fresh/);
});

test('a workflow without workflow_call is rejected', () => {
  assert.throws(() => contractOf('on: push\njobs: {}\n', 'x.yml'), /no on\.workflow_call/);
});

// T74c (#674): permissions of the called jobs
const pw = (top, jobs) => contractOf(`on:\n  workflow_call:\n${top}jobs:\n${jobs}`);
const J = (perm) => `  j:\n    runs-on: x\n${perm ? `    permissions: ${perm}\n` : ''}    steps: []\n`;
const perms = (top, jobs) => pw(top, jobs).permissions;
const viol = (b, h) => diffContract({ w: b }, { w: h });

test('permissions: job block, workflow block, {} and inherit', () => {
  assert.deepEqual(perms('', J('{ contents: read }')), { contents: 'read' });
  assert.deepEqual(perms('permissions: { issues: write }\n', J()), { issues: 'write' });
  assert.deepEqual(perms('permissions: {}\n', J()), {});
  assert.deepEqual(perms('permissions: { issues: write }\n', J('{ contents: read }')), { contents: 'read' });
  assert.equal(perms('', J()), 'inherit');
  assert.deepEqual(perms('', J('{ contents: none }')), {});
});

test('permissions: union over jobs takes the max level per scope; all-undeclared = inherit', () => {
  const two = (a, b) => `  a:\n    permissions: ${a}\n    steps: []\n  b:\n    permissions: ${b}\n    steps: []\n`;
  assert.deepEqual(perms('', two('{ contents: read }', '{ contents: write, issues: read }')), { contents: 'write', issues: 'read' });
  assert.equal(perms('', `  c:\n    steps: []\n`), 'inherit');
});

test('permissions: mixed workflow keeps explicit scopes and marks inheritance', () => {
  const mixed = (a) => pw('', `  a:\n    permissions: ${a}\n    steps: []\n  c:\n    steps: []\n`);
  assert.deepEqual(mixed('{ contents: write }').permissions, { '*': 'inherit', contents: 'write' });
  // job A raises id-token, job B stays undeclared: must not hide behind inherit -> inherit
  assert.deepEqual(viol(mixed('{ contents: write }'), mixed('{ contents: write, id-token: write }')), ['w: permission "id-token" none -> write']);
  assert.deepEqual(viol(mixed('{ contents: write }'), mixed('{ contents: write }')), []);
  assert.deepEqual(viol(pw('', J()), mixed('{ contents: read }')), []);
});

test('permissions: read-all / write-all expand to every known scope', () => {
  const ra = perms('', J('read-all')); const wa = perms('permissions: write-all\n', J());
  assert.ok(Object.values(ra).every((l) => l === 'read'));
  assert.equal(ra['code-quality'], 'read');
  for (const s of ['id-token', 'copilot-requests']) assert.equal(s in ra, false);
  assert.equal(wa['id-token'], 'write'); assert.equal(wa['copilot-requests'], 'write');
  assert.equal(wa.models, 'read'); assert.equal(wa['vulnerability-alerts'], 'read'); assert.equal(wa.contents, 'write');
  assert.deepEqual(Object.keys(wa), [...PERMISSION_SCOPES].sort());
});

test('permissions: read-all -> explicit code-quality: read is not a violation', () => {
  assert.deepEqual(viol(pw('', J('read-all')), pw('', J('{ code-quality: read }'))), []);
  assert.deepEqual(viol(pw('', J('read-all')), pw('', J('{ code-quality: write }'))), ['w: permission "code-quality" read -> write']);
});

test('violation: permission raised (job-level id-token, read -> write); lowered, equal, removed are OK', () => {
  const b = pw('', J('{ contents: read }'));
  assert.ok(viol(b, pw('', J('{ contents: read, id-token: write }'))).includes('w: permission "id-token" none -> write'));
  assert.deepEqual(viol(b, pw('', J('{ contents: write }'))), ['w: permission "contents" read -> write']);
  assert.deepEqual(viol(pw('', J('{ contents: write }')), b), []);
  assert.deepEqual(viol(b, b), []);
  assert.deepEqual(viol(b, pw('', J('{}'))), []);
});

test('permissions: inherit transitions', () => {
  const inh = pw('', J());
  const exp = pw('', J('{ contents: read, issues: write }'));
  assert.deepEqual(viol(exp, inh), []);
  assert.deepEqual(viol(inh, inh), []);
  assert.deepEqual(viol(inh, exp), ['w: permission "issues" none -> write']);
  assert.deepEqual(viol(inh, pw('', J('{ contents: read, issues: read }'))), []);
  const wa = viol(inh, pw('', J('write-all')));
  assert.ok(wa.includes('w: permission "contents" none -> write') && wa.includes('w: permission "id-token" none -> write'));
});

test('permissions: a baseline entry without "permissions" is not checked (backward compatible)', () => {
  const { permissions, ...old } = pw('', J('{ contents: read }'));
  assert.equal(permissions !== undefined, true);
  assert.deepEqual(viol(old, pw('', J('{ contents: write, id-token: write }'))), []);
  assert.deepEqual(diffContract({ w: old }, { w: old }), []);
});

test('a raised permission is a break too: not between 0.x minors, only with a new major version', () => {
  const bl = { version: '0.3.2', contract: { w: pw('', J('{ contents: read }')) } };
  const head = { w: pw('', J('{ contents: write }')) };
  for (const v of ['0.3.9', '0.4.0']) assert.equal(checkCompat(bl, head, v).ok, false, v);
  assert.equal(checkCompat(bl, head, '1.0.0').ok, true);
});
