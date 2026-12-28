// Parity port of the localChecks.test.mjs / parallelGroups.test.mjs cases that assert on the REAL PM checks list (FAST_CHECKS):
// here they run on the full-featured example data (examples/full-featured/deploy/local-checks.json). Lives outside core/ because it names the project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { checksOf, loadChecksFile, prePushChecks } from '#core/checks/checks-file.mjs';
import { keepChecks } from '#core/checks/keep.mjs';
import { splitChecks } from '#core/checks/lib/parallel-groups.mjs';
import { isNodeTestCheck } from '#core/checks/run.mjs';
import { mergeEnv } from '#core/checks/run.mjs';

const PM = fileURLToPath(new URL('../../../examples/full-featured', import.meta.url));
const pm = loadChecksFile(PM);
const FAST_CHECKS = checksOf(pm, 'fast');
const FULL_ONLY = new Set(FAST_CHECKS.filter((c) => c.fullOnly).map((c) => c.name));

test('rychlá sada = FAST_CHECKS bez FULL_ONLY, ve stejném pořadí; check:full dál pouští všechno', () => {
  const fast = prePushChecks(pm);
  assert.deepEqual(fast.map((c) => c.name), FAST_CHECKS.map((c) => c.name).filter((n) => !FULL_ONLY.has(n)));
  assert.equal(fast.length + FULL_ONLY.size, FAST_CHECKS.length);
});

test('rychlá sada nepouští build, tsc ani testy nástrojů — kromě legal tools (Docs Verify je pouští na PR)', () => {
  for (const { name, argv: [cmd, ...args] } of prePushChecks(pm)) {
    assert.notEqual(cmd, 'npm', `${name}: npm (build/typecheck/test) patří do check:full`);
    assert.ok(!args.some((a) => /typescript\/bin\/tsc/.test(a)), `${name}: tsc patří do check:full`);
    if (isNodeTestCheck(cmd, args)) assert.equal(name, 'legal tools (node --test)', `${name}: node --test patří do check:full`);
  }
  const names = new Set(prePushChecks(pm).map((c) => c.name));
  for (const n of ['frontmatter', 'protected-phrases', 'ci-parity', 'processors-check', 'legal tools (node --test)', 'findings:lint']) {
    assert.ok(names.has(n), `${n} chybí v rychlé sadě`);
  }
});

test('jest funkcí zůstává JEDEN proces s heapem 4 GB (P4: paralelně se pouštějí skupiny, ne jest workery)', () => {
  const jest = checksOf(pm, 'functions-tests');
  assert.equal(jest.length, 1);
  const { name, argv: [cmd, ...args], env } = jest[0];
  assert.equal(cmd, 'npm');
  assert.ok(args.includes('--runInBand'), name);
  assert.ok(!args.some((a) => /maxWorkers|workers/i.test(a)), 'žádné workery');
  assert.equal(env.NODE_OPTIONS.append, '--max-old-space-size=4096');
});

test('PM příklad: zdroj každé kontroly je soubor:řádek a seznam se shoduje s upstreamem (73 kontrol, 8 SEC-GATE)', () => {
  assert.equal(pm.checks.length, 73);
  assert.ok(pm.checks.every((c) => /^scripts\/local-checks\.mjs:\d+$/.test(c.source)));
  assert.equal(pm.checks.filter((c) => c.secGate).length, 8);
  assert.deepEqual(pm.siblings.APP, { path: '../example-mobile', marker: 'scripts/docs-verify/index.js' });
});

test('skutečné FAST_CHECKS: všech 8 SEC-GATE kontrol jde do secGate, žádná neskončí v „ostatní“ ani v předpokladech', () => {
  const fast = FAST_CHECKS;
  const r = splitChecks(fast);
  assert.equal(r.secGate.length, 8);
  assert.ok(r.secGate.every((c) => c.secGate) && [...r.prereq, ...r.rest].every((c) => !c.secGate));
  assert.ok(r.prereq.some((c) => c.prerequisite));
  assert.equal(r.secGate.length + r.prereq.length + r.rest.length, fast.length);
});

test('PM příklad: teamwain.config.json ukazuje na soubor kontrol', async () => {
  const { loadProjectConfig, protectedProjectPaths } = await import('#core/config/index.mjs');
  assert.equal(loadProjectConfig(PM).files.localChecks, 'deploy/local-checks.json');
  assert.ok(protectedProjectPaths(PM).includes('deploy/local-checks.json'));
});

// T2r1: full-featured example data after the import of 52b4414 (DLUH-3B5 #1113, MK7-WP3b, SMYČKA-1). Names equal the upstream localChecks.test.mjs tests.
test('DLUH-3B5 (#1113): admin vitest jen v check:full (WEB-122), engines (Node) v rychlé sadě', () => {
  assert.ok(FAST_CHECKS.some((c) => c.name === 'admin vitest'));
  assert.ok(FULL_ONLY.has('admin vitest'));
  const fast = new Set(prePushChecks(pm).map((c) => c.name));
  assert.ok(!fast.has('admin vitest'));
  assert.ok(fast.has('engines (Node)'));
});

test('MK7-WP3b: testy měření jsou ve FAST_CHECKS i FULL_ONLY, ale ne v rychlé sadě pre-push', () => {
  const fast = new Set(prePushChecks(pm).map((c) => c.name));
  for (const n of ['modules-functions/analytics test', 'web test (node --test)', 'geo-redirect-worker test (node --test)']) {
    assert.ok(FAST_CHECKS.some((c) => c.name === n), `${n} ve FAST_CHECKS`);
    assert.ok(FULL_ONLY.has(n), `${n} ve FULL_ONLY`);
    assert.ok(!fast.has(n), `${n} není v prePushChecks()`);
  }
});

test('SMYČKA-1 (#924): změna evidence funkcí vynutí v rychlé sadě „deploy tools“ (keepWhenChanged); jiná změna ne', () => {
  const keep = keepChecks(pm.keepWhenChanged, ['deploy/functions-registry.json']);
  assert.deepEqual([...keep], ['deploy tools (node --test)']);
  assert.ok(prePushChecks(pm, { keep }).some((c) => c.name === 'deploy tools (node --test)'));
  assert.ok(!prePushChecks(pm).some((c) => c.name === 'deploy tools (node --test)'));
  assert.deepEqual([...keepChecks(pm.keepWhenChanged, ['README.md'])], []);
});
