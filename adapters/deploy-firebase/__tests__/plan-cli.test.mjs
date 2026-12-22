// CLI plan (T2g4b0): the sample project with stored fingerprints, a fake endpoint loader and a fake HTTP client - no build, no network, nothing deployed.
// Ported from the upstream fingerprint-plan CLI behaviour (merge of the stored fingerprints, --live, --json, exit codes 0 / 1 / 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/plan.mjs';
import { ENV, REGION, TOKEN, capture, fakeFetch, noSleep } from './cli-fixture.mjs';
import { CFG, currentBaseline, loadEndpointsFake, planProject, write } from './plan-fixture.mjs';
import { REGISTRY } from './fixture.mjs';

const changeCode = (name) => (root) => write(root, `backend/src/${name}.ts`, `export const ${name} = () => 'changed';\n`);
async function run(p, args = [], deps = {}) {
  const c = capture();
  const code = await main(['--config', p.config, ...args], { loadEndpointsFn: loadEndpointsFake, stdout: c.stdout, stderr: c.stderr, sleep: noSleep, ...deps });
  return { code, ...c };
}

test('plan: no change = exit 0, nothing to deploy, the summary says UNCHANGED', async () => {
  const r = await run(planProject());
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /Summary: NEW 0 · MOVED 0 · CHANGED 0 · UNCHANGED 3 .* steps 0/);
  assert.doesNotMatch(r.text(), /── Commands/);
});

test('plan: a changed function = a batch step with the firebase command; the commands are only PRINTED', async () => {
  const r = await run(planProject({ mutate: changeCode('fnCallable') }));
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /CHANGED \(1\): fnCallable/);
  assert.match(r.text(), /── Commands \(PowerShell, from the project root; run by the owner\) ──/);
  assert.match(r.text(), /# 1\/1 batch \(1\) \[default\]\n.*firebase deploy --project acme-demo --only "functions:default:fnCallable"/);
  assert.match(r.text(), /Answer NO to the CLI prompt about deleting functions\. Never --force\./);
});

test('plan: a change in a FROZEN function = exit 1 and no commands; --allow-frozen "<reason>" makes it exit 0 with the reason printed', async () => {
  const mutate = changeCode('fnFrozen');
  const bad = await run(planProject({ mutate }));
  assert.equal(bad.code, 1, bad.text());
  assert.match(bad.err.join('\n'), /change in a frozen function \(1\): fnFrozen/);
  assert.match(bad.err.join('\n'), /The commands are not printed while the error lasts/);
  assert.doesNotMatch(bad.out.join('\n'), /── Commands/);
  const ok = await run(planProject({ mutate }), ['--allow-frozen', 'legacy fix']);
  assert.equal(ok.code, 0, ok.text());
  assert.match(ok.out.join('\n'), /CONSCIOUSLY allowed: "legacy fix"/);
  const noReason = await run(planProject({ mutate }), ['--allow-frozen']);
  assert.equal(noReason.code, 2);
});

test('plan --json: stdout is ONLY the plan (parsable), the notes go to stderr; the exit code is the plan\'s', async () => {
  const mig = { functions: ['fnPublic', 'fnFrozen'] };                     // fnCallable is outside the build-account list -> a note
  const p = planProject({ over: { 'deploy/build-migrated.json': mig }, mutate: changeCode('fnCallable') });
  const r = await run(p, ['--json']);
  assert.equal(r.code, 0, r.text());
  const plan = JSON.parse(r.out.join('\n'));
  assert.equal(plan.exitCode, 0);
  assert.deepEqual(plan.rows.filter((x) => x.status === 'CHANGED').map((x) => x.name), ['fnCallable']);
  assert.equal(plan.live, null);
  assert.match(r.err.join('\n'), /Outside the build-account list .*fnCallable.*403 actAs/);
  const frozen = await run(planProject({ mutate: changeCode('fnFrozen') }), ['--json']);
  assert.equal(frozen.code, 1);
  assert.equal(JSON.parse(frozen.out.join('\n')).exitCode, 1);
});

test('plan: the stored fingerprint is missing = exit 2 with the way out; an old format = exit 2 with the rebaseline hint', async () => {
  const none = await run(planProject({ baseline: false }));
  assert.equal(none.code, 2);
  assert.match(none.err.join('\n'), /the stored fingerprint does not exist .*default\.json/);
  const old = await run(planProject({ baselineOver: { format: 1 } }));
  assert.equal(old.code, 2);
  assert.match(old.err.join('\n'), /has format 1, the tools compute format \d+/);
  assert.match(old.err.join('\n'), /rebaseline\.mjs --ref/);
});

test('plan: --baseline <file> (repeatable) replaces the stored files; a missing value is a usage error', async () => {
  const p = planProject({ baseline: false });
  const { functions, ...head } = currentBaseline(p.root, { commit: 'c0ffee' });
  delete functions.fnCallable;
  write(p.root, 'other/base.json', { ...head, functions });
  const r = await run(p, ['--baseline', join(p.root, 'other/base.json')]);
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /NEW \(1\): fnCallable/);
  assert.match(r.text(), /stored fingerprint \[default\]: commit c0ffee/);
  assert.equal((await run(p, ['--baseline'])).code, 2);
});

test('plan: the registry does not match the code = exit 1 (the plan is not printed)', async () => {
  const p = planProject({ mutate: (root) => write(root, 'backend/src/index.ts', "export { fnPublic } from './fnPublic';\nexport { fnCallable } from './fnCallable';\n") });
  const r = await run(p);
  assert.equal(r.code, 1);
  assert.match(r.err.join('\n'), /fnFrozen: in the registry but not in the code/);
  assert.match(r.err.join('\n'), /the registry does not match the code/);
});

test('plan: a config without firebase.json is a usage error (exit 2), a broken config too', async () => {
  const p = planProject({ baseline: false, over: { 'firebase.json': 'not json' } });
  assert.equal((await run(p)).code, 2);
  const c = capture();
  assert.equal(await main(['--config', join(p.root, 'nope.json')], { stdout: c.stdout, stderr: c.stderr }), 2);
  assert.match(c.err.join('\n'), /plan: config:/);
});

// ── --live: a fake Google REST API, the token only from the caller ──
const FN = (name, over = {}) => ({ name: `projects/acme-demo/locations/${REGION}/functions/${name}`, state: 'ACTIVE', buildConfig: {}, serviceConfig: { secretEnvironmentVariables: [], environmentVariables: {}, ...over } });
function liveApi(fns) {
  return fakeFetch(({ url }) => {
    if (url.includes('/v1/projects/') && url.includes('/functions')) return { json: { functions: [] } };
    if (url.includes('/v2/projects/') && url.includes('/functions')) return { json: { functions: fns } };
    return { status: 404, json: {} };
  });
}

test('plan --live: LIVE-ONLY functions and the live report are added; only GET requests, the token is sent and never printed', async () => {
  const api = liveApi([FN('fnPublic'), FN('fnCallable'), FN('fnFrozen'), FN('strayFn')]);
  const r = await run(planProject(), ['--live'], { env: ENV, fetchImpl: api.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /LIVE-ONLY \(1\): strayFn/);
  assert.match(r.text(), /Live vs the registry \(read only/);
  assert.match(r.text(), /LIVE DIFFERENCES: \d+/);
  assert.ok(api.calls.length >= 2 && api.calls.every((c) => c.method === 'GET'));
  assert.ok(api.calls.every((c) => c.url.startsWith('https://cloudfunctions.googleapis.com/')));
  assert.ok(api.calls.every((c) => JSON.stringify(c.headers).includes(TOKEN)), 'the caller\'s token is the one that is sent');
  assert.ok(!r.text().includes(TOKEN));
  const json = await run(planProject(), ['--live', '--json'], { env: ENV, fetchImpl: api.fetchImpl });
  const plan = JSON.parse(json.out.join('\n'));
  assert.ok(plan.live && Array.isArray(plan.live.lines) && typeof plan.live.diffs === 'number');
});

test('plan --live: no client / no token = exit 2 and nothing is read (no fallback to ambient credentials)', async () => {
  const api = liveApi([]);
  const noClient = await run(planProject(), ['--live'], { env: ENV });
  assert.equal(noClient.code, 2);
  assert.match(noClient.err.join('\n'), /no HTTP client was injected/);
  const noToken = await run(planProject(), ['--live'], { env: {}, fetchImpl: api.fetchImpl });
  assert.equal(noToken.code, 2);
  assert.match(noToken.err.join('\n'), /GCP_ACCESS_TOKEN is empty or not set/);
  const badName = await run(planProject(), ['--live', '--token-env', 'bad name'], { env: ENV, fetchImpl: api.fetchImpl });
  assert.equal(badName.code, 2);
  assert.equal(api.calls.length, 0);
  const own = await run(planProject(), ['--live', '--token-env', 'MY_TOKEN'], { env: { MY_TOKEN: 'abc-123-token-value' }, fetchImpl: api.fetchImpl });
  assert.equal(own.code, 0, own.text());
  assert.ok(api.calls.every((c) => JSON.stringify(c.headers).includes('abc-123-token-value')));
});

test('plan --live: without the runtime-account map or the build-account list the report would be false = exit 2 (fail closed)', async () => {
  const api = liveApi([FN('fnPublic')]);
  const noMap = planProject();
  const cfg = JSON.parse(readFileSync(noMap.config, 'utf8'));
  delete cfg.files.runtimeSa;
  write(noMap.root, 'teamwain.config.json', cfg);
  const r = await run(noMap, ['--live'], { env: ENV, fetchImpl: api.fetchImpl });
  assert.equal(r.code, 2);
  assert.match(r.err.join('\n'), /--live needs files\.runtimeSa/);
  const noList = planProject({ over: { 'deploy/build-migrated.json': { functions: [] } } });
  const r2 = await run(noList, ['--live'], { env: ENV, fetchImpl: api.fetchImpl });
  assert.equal(r2.code, 2);
  assert.match(r2.err.join('\n'), /--live needs files\.buildMigrated/);
  assert.equal(api.calls.length, 0, 'nothing was read');
});

// T2g4b2 (#104): `adapterOptions.deploy-firebase.webPrefix` reaches the plan notes (the gap of #109): with it a changed function whose extraInputs start with the prefix gets the SSR-bundle warning, without it there is none.
test('plan: webPrefix of the config switches the SSR-bundle warning on (off without it)', async () => {
  const registry = { ...REGISTRY, functions: REGISTRY.functions.map((f) => (f.name === 'fnCallable' ? { ...f, extraInputs: ['site/src/page.ts'] } : f)) };
  const withPrefix = { ...CFG, adapterOptions: { 'deploy-firebase': { ...CFG.adapterOptions['deploy-firebase'], webPrefix: 'site/' } } };
  const on = await run(planProject({ over: { 'deploy/registry.json': registry, 'site/src/page.ts': 'export const page = 1;\n', 'teamwain.config.json': withPrefix }, mutate: changeCode('fnCallable') }));
  assert.match(on.text(), /fnCallable serves the web SSR bundle/);
  const off = await run(planProject({ over: { 'deploy/registry.json': registry, 'site/src/page.ts': 'export const page = 1;\n' }, mutate: changeCode('fnCallable') }));
  assert.doesNotMatch(off.text(), /serves the web SSR bundle/);
});
