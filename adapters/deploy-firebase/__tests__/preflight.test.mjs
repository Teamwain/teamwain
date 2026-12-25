// preflight (node_modules and vendored core before a manual batch) and deploy-state - node --test over temporary directories, no network.
// New tests of the port (T2e3b): upstream has no tests for lib/preflight.mjs and lib/deploy-state.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_AGE_MS, defaultStateDir, readState, statePath, updateState } from '../lib/deploy-state.mjs';
import { checkVendoredCore, formatPreflight, hasInstalledModules, installCommand, runPreflight, treesFor } from '../lib/preflight.mjs';

const tree = (root, dir, { modules = false, pkg = true } = {}) => {
  mkdirSync(join(root, dir), { recursive: true });
  if (pkg) writeFileSync(join(root, dir, 'package.json'), '{"name":"x","dependencies":{"@acme/core":"1.0.0"}}');
  if (modules) { mkdirSync(join(root, dir, 'node_modules/a'), { recursive: true }); }
};
const CBS = [{ rel: 'backend', codebase: 'default' }];

test('preflight: strom bez node_modules je problém s příkazem, strom bez package.json se nekontroluje', () => {
  const root = mkdtempSync(join(tmpdir(), 'preflight-'));
  tree(root, '.', { modules: true }); tree(root, 'backend'); tree(root, 'admin', { pkg: false });
  const extra = { deployTrees: [{ dir: 'admin', why: 'hosting' }], pushTrees: [{ dir: 'backend', why: 'pre-push' }] };
  const r = runPreflight(root, { mode: 'all', codebases: CBS, extra });
  assert.deepEqual(r.checked, ['.', 'backend']);
  assert.deepEqual(r.problems.map((p) => [p.dir, p.fix]), [['backend', 'npm --prefix backend ci']]);
  assert.match(formatPreflight(r), /preflight FAILED: 1 problems[\s\S]*npm --prefix backend ci/);
  assert.equal(runPreflight(root, { mode: 'push', codebases: CBS, extra }).problems.length, 1, 'push mode: the push tree');
  assert.deepEqual(runPreflight(root, { mode: 'deploy', codebases: [], extra: {} }).problems, []);
  assert.match(formatPreflight({ problems: [], checked: ['.'] }), /preflight OK/);
});

test('preflight: adresář z dat musí být bezpečný (do příkazu, který člověk vloží do terminálu); neznámý režim = chyba', () => {
  const root = mkdtempSync(join(tmpdir(), 'preflight-'));
  for (const dir of ['a; rm -rf /', '../x', '/abs', '$(x)', 'a b']) assert.throws(() => installCommand(dir), /not a safe tree directory/, dir);
  assert.throws(() => treesFor(root, 'all', { extra: { pushTrees: [{ dir: '`x`', why: 'w' }] } }), /not a safe tree directory/);
  assert.throws(() => treesFor(root, 'bogus'), /unknown preflight mode/);
  assert.equal(installCommand('.'), 'npm ci');
  assert.equal(hasInstalledModules(join(root, 'nothing')), false);
});

test('preflight: vendorované jádro — chybí tarball, integrity v lockfilu, nainstalovaná kopie ≠ tarball (prepare)', () => {
  const root = mkdtempSync(join(tmpdir(), 'preflight-'));
  tree(root, 'backend', { modules: true });
  const prepare = 'node tools/vendor-core.mjs --prepare --codebase=default';
  const vendor = { PKG_NAME: '@acme/core', VENDOR_FILE: 'core.tgz', tarballContent: () => 'T', lockIntegrity: () => null, installedDiff: () => [], prepareFix: (cb) => `node tools/vendor-core.mjs --prepare --codebase=${cb}` };
  const missing = checkVendoredCore(root, CBS, vendor)[0];
  assert.match(missing.problem, /vendor\/core\.tgz is missing/);
  assert.equal(missing.fix, prepare); // a missing tarball is fixed by prepare (DLUH-135 cut 1)
  mkdirSync(join(root, 'backend/vendor')); writeFileSync(join(root, 'backend/vendor/core.tgz'), 'x');
  assert.deepEqual(checkVendoredCore(root, CBS, vendor), []);
  assert.match(checkVendoredCore(root, CBS, { ...vendor, lockIntegrity: () => 'sha-B' })[0].problem, /integrity of the core/); // cut 4: any integrity is a problem
  const diff = checkVendoredCore(root, CBS, { ...vendor, installedDiff: () => ['a', 'b', 'c', 'd'] })[0];
  assert.match(diff.problem, /installed copy of @acme\/core != tarball.*a, b, c, \.\.\./);
  assert.equal(diff.fix, prepare);
  assert.match(checkVendoredCore(root, CBS, { ...vendor, prepareFix: undefined, installedDiff: () => ['a'] })[0].fix, /prepare mode/);
});

test('deploy-state: adresář nese jméno projektu, ID a jméno z dat se validují, záznam stárne', () => {
  const dir = defaultStateDir('acme-demo');
  assert.match(dir, /acme-demo-deploy-state$/);
  assert.doesNotMatch(dir, /^deploy-state$|\/deploy-state$/);
  for (const bad of ['', '..', 'a/b', 'a b', '.']) assert.throws(() => defaultStateDir(bad), /invalid project name/, JSON.stringify(bad));
  for (const bad of ['', 'a/b', '../x', 'x'.repeat(41), 's 3']) assert.throws(() => statePath(bad, dir), /invalid state id/, JSON.stringify(bad));
  assert.throws(() => statePath('s3', ''), /state directory is required/);
  const tmp = join(mkdtempSync(join(tmpdir(), 'state-')), 'st');
  assert.match(readState('s3', { dir: tmp }).error, /no record of step "s3"/);
  updateState('s3', { rc: 0 }, { dir: tmp, now: 1000 });
  assert.deepEqual(readState('s3', { dir: tmp, now: 2000 }).state, { rc: 0, updatedAt: 1000 });
  updateState('s3', { revisions: ['r1'] }, { dir: tmp, now: 1500 });
  assert.deepEqual(readState('s3', { dir: tmp, now: 2000 }).state, { rc: 0, revisions: ['r1'], updatedAt: 1500 }, 'a patch is merged');
  assert.match(readState('s3', { dir: tmp, now: 1500 + MAX_AGE_MS + 1 }).error, /older than 12 h/);
});
