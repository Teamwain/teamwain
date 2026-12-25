// T5e core tests: the build contract, `runBuild`, the generic starter and the generic doctor hook. A stand-in adapter is used: core knows no build service by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADAPTER_TYPES, BUILD_FUNCTIONS, assertBuildAdapter, probeBuildAdapter } from '#core/adapters/contract.mjs';
import { redactSecrets } from '#core/adapters/redact.mjs';
import { checkBuild, loadBuildDiagnose } from '#core/doctor/checks-build.mjs';
import { runBuild } from '../run.mjs';
import { buildAdapterKnown, buildStarter } from '../starter.mjs';

const fake = (over = {}) => ({
  kind: 'build', name: 'fake', redact: redactSecrets,
  start: async ({ probe }) => ({ started: !probe, outcome: probe ? 'vypnuto' : 'spusteno', id: 'b1' }),
  status: async ({ id }) => ({ state: id === 'f' ? 'failed' : id === 'q' ? 'queued' : id === 'u' ? 'weird' : 'finished', url: 'https://ci.example.test/b' }),
  ...over,
});

test('contract: `build` is an adapter type; a broken adapter is rejected', async () => {
  assert.ok(ADAPTER_TYPES.includes('build'));
  assert.deepEqual(BUILD_FUNCTIONS, ['start', 'status', 'redact']);
  await probeBuildAdapter(assertBuildAdapter(fake(), 'fake'));
  const { status, ...rest } = fake();
  assert.throws(() => assertBuildAdapter(rest), /status must be a function/);
  assert.throws(() => assertBuildAdapter(fake({ redact: (t) => t })), /redact must return/);
  assert.throws(() => assertBuildAdapter(fake({ diagnose: 1 })), /diagnose must be a function/);
  await assert.rejects(probeBuildAdapter(fake({ start: async () => ({ started: true, outcome: 'spusteno' }) })), /must not start a build/);
  await assert.rejects(probeBuildAdapter(fake({ start: async () => ({ started: false, outcome: 'maybe' }) })), /known outcome/);
  await assert.rejects(probeBuildAdapter(fake({ status: async () => ({ state: 'done' }) })), /known state/);
});

test('runBuild start: exit 0 started, 1 not started, 2 bad input; --json prints one object', async () => {
  const a = fake();
  const ok = await runBuild({ action: 'start', adapter: a, ctx: {}, ref: 'main' });
  assert.equal(ok.code, 0);
  assert.match(ok.lines[0], /started \(spusteno\), id b1/);
  const no = await runBuild({ action: 'start', adapter: fake({ start: async () => ({ started: false, outcome: 'chyba', error: 'HTTP 401' }) }), ctx: {}, ref: 'main' });
  assert.equal(no.code, 1);
  assert.match(no.lines.join('\n'), /HTTP 401/);
  assert.equal((await runBuild({ action: 'start', adapter: a, ctx: {} })).code, 2);
  assert.equal((await runBuild({ action: 'nope', adapter: a, ctx: {} })).code, 2);
  const j = await runBuild({ action: 'start', adapter: a, ctx: {}, ref: 'main', json: true });
  assert.deepEqual(JSON.parse(j.lines[0]), { started: true, outcome: 'spusteno', id: 'b1' });
});

test('runBuild status: exit 0 queued/building/finished, 1 failed/canceled, 3 unknown, 2 bad input', async () => {
  const a = fake();
  assert.equal((await runBuild({ action: 'status', adapter: a, ctx: {}, id: 'ok' })).code, 0);
  assert.equal((await runBuild({ action: 'status', adapter: a, ctx: {}, id: 'q' })).code, 0);
  assert.equal((await runBuild({ action: 'status', adapter: a, ctx: {}, id: 'f' })).code, 1);
  assert.equal((await runBuild({ action: 'status', adapter: a, ctx: {}, id: 'u' })).code, 3);
  assert.equal((await runBuild({ action: 'status', adapter: a, ctx: {} })).code, 2);
});

test('runBuild: every output line passes through the adapter redaction', async () => {
  const secret = 'ghp_0123456789abcdefghijABCDEFGHIJ';
  const a = fake({ start: async () => ({ started: false, outcome: 'chyba', error: `failed ${secret}` }) });
  const r = await runBuild({ action: 'start', adapter: a, ctx: {}, ref: 'main' });
  assert.ok(!r.lines.join('\n').includes(secret));
  const rj = await runBuild({ action: 'start', adapter: a, ctx: {}, ref: 'main', json: true });
  assert.ok(!rj.lines.join('\n').includes(secret));
});

function adaptersDir() {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-build-'));
  mkdirSync(join(dir, 'build-fake'));
  writeFileSync(join(dir, 'build-fake', 'starter.json'), JSON.stringify({ adapterOptions: { 'build-fake': { appId: 'SET-ID' } } }));
  writeFileSync(join(dir, 'build-fake', 'index.mjs'), "export const diagnose = ({ env }) => [{ level: 'error', id: 'build-x', message: 'bad' }, { level: 'warn', id: 'build-y', message: env.T ? 'set' : 'unset' }];\n");
  mkdirSync(join(dir, 'build-plain'));
  writeFileSync(join(dir, 'build-plain', 'index.mjs'), 'export default {};\n');
  return dir;
}

test('starter: read from adapters/build-<name>/starter.json; unknown / unsafe names are refused', () => {
  const dir = adaptersDir();
  assert.equal(buildAdapterKnown('fake', dir), true);
  assert.deepEqual(buildStarter('fake', dir), { adapterOptions: { 'build-fake': { appId: 'SET-ID' } } });
  for (const bad of ['plain', 'none', '../x', '', undefined, 'A']) assert.equal(buildAdapterKnown(bad, dir), false, String(bad));
  assert.throws(() => buildStarter('plain', dir), /unknown build adapter/);
});

test('doctor hook: the adapter diagnoses, core maps levels; none / no hook / a broken adapter', async () => {
  const dir = adaptersDir();
  const cfg = (build) => ({ adapters: { build } });
  const d = await loadBuildDiagnose(cfg('fake'), dir);
  assert.deepEqual(checkBuild({ config: cfg('fake'), env: {}, buildDiagnose: d }).map((f) => `${f.level}:${f.id}`), ['error:build-x', 'warn:build-y']);
  assert.deepEqual(checkBuild({ config: cfg('none') }), []);
  assert.deepEqual(checkBuild({ config: {} }), []);
  assert.deepEqual(checkBuild({ config: cfg('plain'), buildDiagnose: await loadBuildDiagnose(cfg('plain'), dir) }), []);
  const missing = checkBuild({ config: cfg('ghost'), buildDiagnose: await loadBuildDiagnose(cfg('ghost'), dir) });
  assert.deepEqual(missing.map((f) => `${f.level}:${f.id}`), ['error:build-adapter']);
  const evil = await loadBuildDiagnose(cfg('../x'), dir);
  assert.match(evil.error, /not a valid adapter name/);
});

test('runBuild status: shows timeout reason and failed step (text and --json); no step line otherwise', async () => {
  const a = fake({ status: async () => ({ state: 'failed', reason: 'timeout', failedStep: { name: 'Build iOS', status: 'failed' } }) });
  const t = await runBuild({ action: 'status', adapter: a, ctx: {}, id: 'x' });
  assert.equal(t.code, 1);
  assert.equal(t.lines[0], 'build status: failed (timeout)');
  assert.equal(t.lines[1], '  failed step: Build iOS (failed)');
  const j = JSON.parse((await runBuild({ action: 'status', adapter: a, ctx: {}, id: 'x', json: true })).lines[0]);
  assert.equal(j.failedStep.name, 'Build iOS');
  const ok = await runBuild({ action: 'status', adapter: fake(), ctx: {}, id: 'ok' });
  assert.ok(!ok.lines.join('\n').includes('failed step'));
});
