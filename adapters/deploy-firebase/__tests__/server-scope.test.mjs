// DEPLOY-BATCH-SKIP-1 (#991 upstream, T2g4a2): the server leaves out functions it must not deploy - lib/server-scope.mjs over a synthetic map.
// Ported from the upstream server-scope test; the guard test over the real registry and the ci-steps process tests are replaced by the CLI test in
// ci-steps.test.mjs (in-process, no `spawnSync` of a project script).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOnly, checkOnlyCli, formatSkipped, partitionServerScope, routeOf, ROUTES, SKIPPED_MARK } from '../lib/server-scope.mjs';
import { boundSecrets } from '../lib/secrets-scope.mjs';
import { STATUS } from '../lib/plan.mjs';

// A synthetic map: every blocking reason once + a function the server may deploy.
const map = {
  accounts: {
    'svc-web': { deployerActAs: true },
    'svc-admin': { deployerActAs: false, wideRights: true },
    'svc-copy': { deployerActAs: false },
    'svc-other': { deployerActAs: false },
  },
  functions: {
    ok: { current: 'svc-web', target: 'svc-web' },
    adm: { current: 'svc-admin', target: 'svc-admin' },
    copy: { current: 'svc-copy', target: 'svc-copy' },
    other: { current: 'svc-other', target: 'svc-other' },
    moving: { current: 'compute', target: 'svc-web' },
    fresh: { current: 'svc-web', target: 'svc-web' },
  },
};
const buildMigrated = new Set(['ok', 'adm', 'copy', 'other', 'moving']);
const row = (name, status = STATUS.changed, codebase = 'default') => ({ name, codebase, status, class: 'normal' });
const names = ['ok', 'adm', 'copy', 'other', 'moving', 'fresh'];
const plan = () => ({ rows: [...names.map((n) => row(n)), row('same', STATUS.same)], steps: [{ kind: 'batch', codebase: 'default', names }], errors: [], exitCode: 0 });
const ARGS = { map, buildMigrated, appcopyAccount: 'svc-copy' };

test('admin / appcopy / move / a new function are left out with a reason and a route; the rest of the plan stays', () => {
  const r = partitionServerScope({ plan: plan(), ...ARGS });
  assert.deepEqual(r.errors, []);
  const by = Object.fromEntries(r.skipped.map((s) => [s.name, s]));
  assert.equal(by.adm.route, ROUTES.admin);
  assert.match(by.adm.reason, /dedicated admin path/);
  assert.equal(by.copy.route, ROUTES.appcopy);
  assert.equal(by.other.route, ROUTES.manual);
  assert.equal(by.moving.route, ROUTES.manual);
  assert.match(by.moving.reason, /first move of the runtime account compute -> svc-web/);
  assert.equal(by.fresh.route, ROUTES.newFn);
  assert.match(by.fresh.routeText, /new-function path/);
  assert.deepEqual(r.plan.steps, [{ kind: 'batch', codebase: 'default', names: ['ok'] }]);
  assert.deepEqual(r.plan.rows.map((x) => x.name), ['ok', 'same']);
});

test('without the app-copy account of the project the app-copy function goes the manual way (no PM account name is built in)', () => {
  assert.equal(routeOf('copy', { map, buildMigrated }).route, ROUTES.manual);
  assert.equal(routeOf('copy', { map, buildMigrated, appcopyAccount: 'svc-copy' }).route, ROUTES.appcopy);
});

test('output: SKIPPED lines grouped by route x codebase x reason (a new function without its name in the reason); the marker word is the upstream one', () => {
  const lines = formatSkipped(partitionServerScope({ plan: plan(), ...ARGS }).skipped);
  assert.equal(lines.length, 5);
  assert.equal(SKIPPED_MARK, 'PŘESKOČENO');
  assert.ok(lines.every((l) => new RegExp(`⏭️ {2}${SKIPPED_MARK} \\(goes another way: [^)]+\\) \\[default\\]: `).test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /new function\) \[default\]: fresh - new function: the build account is still the default compute account/.test(l)), lines.join('\n'));
});

test('only with a blocked function = an input error; only with allowed ones only = unchanged', () => {
  const bad = partitionServerScope({ plan: plan(), ...ARGS, only: ['ok', 'adm'] });
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /^only: adm cannot be deployed from this workflow \(.+\) - the dedicated admin path \(wide rights\); remove it from only$/);
  assert.deepEqual(partitionServerScope({ plan: plan(), ...ARGS, only: ['ok'] }).errors, []);
  assert.deepEqual(checkOnly(['unknown'], { map, buildMigrated }), [], 'a function outside the map is decided by the step selection (a plan error), not by this check');
});

test('nothing left -> an empty plan without an error (0 steps)', () => {
  const p = { rows: [row('adm'), row('copy')], steps: [{ kind: 'batch', codebase: 'default', names: ['adm', 'copy'] }], errors: [], exitCode: 0 };
  const r = partitionServerScope({ plan: p, ...ARGS });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.plan.steps, []);
  assert.equal(r.skipped.length, 2);
});

test('a missing build-account list = an error (fail closed); a plan error is not rewritten', () => {
  assert.match(partitionServerScope({ plan: plan(), map, buildMigrated: null }).errors.join(), /build-account list is missing or empty/);
  const broken = { ...plan(), errors: ['change in frozen (1): x'], exitCode: 1 };
  const r = partitionServerScope({ plan: broken, ...ARGS });
  assert.deepEqual(r.errors, []);
  assert.equal(r.plan, broken, 'the step selection reports the plan error');
});

test('codebase limits only the list of the skipped, not the filter', () => {
  const p = { rows: [row('adm', STATUS.changed, 'tech'), row('copy')], steps: [], errors: [], exitCode: 0 };
  assert.deepEqual(partitionServerScope({ plan: p, ...ARGS, codebase: 'default' }).skipped.map((s) => s.name), ['copy']);
});

test('the ONE rule: the set left out equals the one `--server` of the secrets check leaves out (boundSecrets)', () => {
  const registry = { functions: names.map((n) => ({ name: n, secrets: [] })) };
  const all = { rows: names.map((n) => row(n)), steps: [], errors: [], exitCode: 0 };
  const ours = partitionServerScope({ plan: all, ...ARGS }).skipped.map((s) => s.name).sort();
  const secrets = boundSecrets(registry, { server: true, map, buildMigrated }).skipped.map((s) => s.name).sort();
  assert.ok(ours.length > 0);
  assert.deepEqual(ours, secrets);
});

test('checkOnlyCli: empty / allowed = 0; a blocked function = 1 with the text; an unreadable list = 1', () => {
  const inputs = { map, buildMigrated, appcopyAccount: 'svc-copy' };
  assert.equal(checkOnlyCli('', inputs).code, 0);
  assert.equal(checkOnlyCli('ok', inputs).code, 0);
  const bad = checkOnlyCli('ok, adm', inputs);
  assert.equal(bad.code, 1);
  assert.match(bad.err[0], /^❌ only: adm cannot be deployed from this workflow/);
  assert.equal(checkOnlyCli('ok', { map, buildMigrated: null, error: 'the build-account list is missing' }).code, 1);
});

test('#1256 upstream: deployerActAs "false" (a string) does not give the server route', () => {
  const m = { accounts: { 'svc-web': { deployerActAs: 'false' } }, functions: { f: { current: 'svc-web', target: 'svc-web' } } };
  assert.equal(routeOf('f', { map: m, buildMigrated: new Set(['f']) }).route, ROUTES.manual);
});
