// Lesson upstream: the secrets check on the automated deployer must not stop a deploy because of a secret of a function the deployer
// does not deploy. Pure functions over a synthetic registry and map - node --test. Ported from the upstream secrets-scope test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundSecrets, requiredSecrets, checkSecrets } from '../lib/secrets-scope.mjs';
import { serverDeployBlocker } from '../lib/server-blocker.mjs';

const map = {
  accounts: { 'svc-platform': { deployerActAs: true }, 'svc-admin': { deployerActAs: false, wideRights: true } },
  functions: {
    old: { current: 'svc-platform', target: 'svc-platform' },
    fresh: { current: 'svc-platform', target: 'svc-platform' },
    adm: { current: 'svc-admin', target: 'svc-admin' },
    moving: { current: 'compute', target: 'svc-platform' },
  },
};
const registry = { functions: [
  { name: 'old', secrets: ['A', 'SHARED'] },
  { name: 'fresh', secrets: ['NEW_TOKEN', 'SHARED'] }, // a new function: not in the build-account list
  { name: 'adm', secrets: ['ADM'] },
  { name: 'moving', secrets: ['MOV'] },
  { name: 'unmapped', secrets: ['U'] },
] };
const migrated = new Set(['old', 'adm', 'moving', 'unmapped']);

test('bez --server platí všechny funkce jako dřív', () => {
  const { bound, skipped } = boundSecrets(registry, { server: false, map, buildMigrated: migrated });
  assert.deepEqual([...bound.keys()].sort(), ['A', 'ADM', 'MOV', 'NEW_TOKEN', 'SHARED', 'U']);
  assert.equal(skipped.length, 0);
});

test('--server: secret nové funkce mimo build-sa-migrated.json se nevyžaduje, sdílený secret zůstává kvůli funkci, kterou server nasadí', () => {
  const { bound, skipped } = boundSecrets(registry, { server: true, map, buildMigrated: migrated });
  assert.ok(!bound.has('NEW_TOKEN'));
  assert.deepEqual(bound.get('SHARED'), ['old']);
  assert.match(skipped.find((s) => s.name === 'fresh').reason, /build account is still the default compute account/);
  assert.deepEqual(skipped.map((s) => s.name).sort(), ['adm', 'fresh', 'moving']);
  assert.ok(bound.has('U'), 'a function missing from the account map is not skipped');
});

test('chybějící secret nenasazované funkce okno neshodí; chybějící secret nasazované funkce ano', () => {
  const present = new Set(['A', 'SHARED']);
  // `defined` = names from source (defineSecret); it carries names of functions the deployer does not deploy as well
  const defined = ['A', 'SHARED', 'NEW_TOKEN', 'ADM', 'MOV', 'U'];
  const missing = (opts) => { const r = boundSecrets(registry, opts); return requiredSecrets(r.bound, defined, r.skippedOnly).filter((k) => !present.has(k)); };
  assert.deepEqual(missing({ server: true, map, buildMigrated: migrated }), ['U']);   // U is deployed by the server and its secret is missing -> red
  assert.deepEqual(missing({ server: false, map, buildMigrated: migrated }), ['ADM', 'MOV', 'NEW_TOKEN', 'U']);
  const withoutU = { functions: registry.functions.filter((f) => f.name !== 'unmapped') };
  const r = boundSecrets(withoutU, { server: true, map, buildMigrated: migrated });
  assert.deepEqual(requiredSecrets(r.bound, defined.filter((k) => k !== 'U'), r.skippedOnly).filter((k) => !present.has(k)), []);
});

test('fail closed: bez mapy nebo seznamu build účtů se nic nepřeskakuje', () => {
  for (const opts of [{ server: true, map: null, buildMigrated: migrated }, { server: true, map, buildMigrated: null }]) {
    const { bound, skipped } = boundSecrets(registry, opts);
    assert.equal(skipped.length, 0);
    assert.ok(bound.has('NEW_TOKEN'));
  }
});

test('serverDeployBlocker je tentýž výběr jako okno (přesun účtu, široká práva, actAs, build účet)', () => {
  assert.equal(serverDeployBlocker('old', { map, buildMigrated: migrated }), null);
  assert.match(serverDeployBlocker('moving', { map, buildMigrated: migrated }), /first move of the runtime account compute -> svc-platform/);
  assert.match(serverDeployBlocker('adm', { map, buildMigrated: migrated }), /wide rights/);
  assert.match(serverDeployBlocker('fresh', { map, buildMigrated: migrated }), /build account is still the default compute account/);
  assert.equal(serverDeployBlocker('neznama', { map, buildMigrated: migrated }), null);
  const noActAs = { accounts: { x: {} }, functions: { f: { current: 'x', target: 'x' } } };
  assert.match(serverDeployBlocker('f', { map: noActAs }), /no actAs/);
});

test('checkSecrets: seznam existujících secretů je vstup (bez volání GCP); chybí, nadbytečné, přeskočené', () => {
  const r = checkSecrets({ registry, defined: ['A', 'U'], present: ['A', 'SHARED', 'EXTRA'], server: true, map, buildMigrated: migrated });
  assert.deepEqual(r.missing, [{ key: 'U', boundBy: ['unmapped'] }]);
  assert.deepEqual(r.unused, ['EXTRA']);
  assert.deepEqual(r.skipped.map((s) => s.name).sort(), ['adm', 'fresh', 'moving']);
});
