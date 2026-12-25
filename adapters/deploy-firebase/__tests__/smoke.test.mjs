// HTTP smoke (lib/smoke.mjs, bin/smoke.mjs) - node --test. The network is injected: every test passes a fake fetch.
// Ported from the smoke CLI tests of the upstream http-checks test; the CLI is driven through main() with injected pieces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { main } from '../bin/smoke.mjs';
import { revisionVerdict } from '../lib/smoke-revisions.mjs';
import { makeProject } from './fixture.mjs';

const res = (status, body = '', extra = {}) => ({ status, text: async () => body, ...extra });
const CALLABLE_OK = res(401, '{"error":{"status":"UNAUTHENTICATED"}}');
const okFetch = async (url) => (url.includes('/api/public') ? res(200, '{"ok":true}') : CALLABLE_OK);

async function run(args, fetchImpl = okFetch) {
  const dir = makeProject();
  const out = []; const err = [];
  const calls = [];
  const status = await main(['--config', join(dir, 'teamwain.config.json'), ...args], {
    fetchImpl: async (url, init) => { calls.push({ url, init }); return fetchImpl(url, init); }, stdout: (l) => out.push(l), stderr: (l) => err.push(l),
  });
  return { status, stdout: out.join('\n'), stderr: err.join('\n'), calls };
}

test('smoke --http-only --only <funkce bez kontroly> = ČERVENÝ (exit 1), nikdy „zelený“', async () => {
  const r = await run(['--http-only', '--only', 'funkceBezKontroly']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no HTTP check.*funkceBezKontroly/);
  assert.ok(!/smoke: all good/.test(r.stdout));
  assert.equal(r.calls.length, 0);
});

test('smoke --http-only: jedna funkce s kontrolou a jedna bez = pořád červený', async () => {
  assert.equal((await run(['--http-only', '--only', 'fnPublic,funkceBezKontroly'])).status, 1);
});

test('smoke --dry-run: funkce bez kontroly jen varuje (exit 0), nic nevolá', async () => {
  const r = await run(['--dry-run', '--only', 'funkceBezKontroly']);
  assert.equal(r.status, 0);
  assert.match(r.stderr + r.stdout, /no HTTP check/);
  assert.equal(r.calls.length, 0);
});

test('T8-3: smoke --http-only --allow-unchecked s prázdným výběrem = ÚSPĚCH (exit 0) s poznámkou a jmény funkcí', async () => {
  const r = await run(['--http-only', '--allow-unchecked', '--only', 'funkceBezKontroly,druhaBezKontroly']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no HTTP check, ACTIVE verified by the deployer/);
  assert.match(r.stdout, /druhaBezKontroly, funkceBezKontroly/);
  assert.match(r.stderr, /warning:.*no HTTP check.*druhaBezKontroly, funkceBezKontroly/, 'the names are in the warning too');
  assert.ok(!/smoke: all good/.test(r.stdout), 'it does not pretend anything passed HTTP');
});

test('T8-3: bez --allow-unchecked (batch) zůstává prázdný výběr červený (R1)', async () => {
  assert.equal((await run(['--http-only', '--only', 'funkceBezKontroly'])).status, 1);
});

test('T8-3: smoke --no-http a --http-only se pořád vylučují', async () => {
  assert.equal((await run(['--http-only', '--no-http'])).status, 2);
});

test('smoke: checks run read-only (GET, callable POST without a token) and pass', async () => {
  const r = await run(['--http-only']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /smoke: all good/);
  assert.deepEqual(r.calls.map((c) => c.init.method).sort(), ['GET', 'POST']);
  assert.ok(r.calls.every((c) => !c.init.headers.authorization && !c.init.headers.Authorization));
});

test('smoke: redirect is never followed - redirect: manual on every call, 3xx = failed check with a reason', async () => {
  const r = await run(['--http-only'], async (url) => (url.includes('/api/public') ? res(302, '', { headers: { location: 'http://169.254.169.254/' } }) : CALLABLE_OK));
  assert.ok(r.calls.every((c) => c.init.redirect === 'manual'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /fnPublic.*redirect \(302\) refused/);
  assert.ok(!/169\.254/.test(r.stdout + r.stderr), 'the redirect target is not echoed');
});

test('smoke: an opaque redirect (status 0) and a status mismatch fail too; a thrown fetch does not crash the run', async () => {
  const r = await run(['--http-only'], async (url) => { if (url.includes('/api/public')) return res(0, '', { type: 'opaqueredirect' }); throw new Error('boom'); });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /redirect \(0\) refused/);
  assert.match(r.stderr, /fnCallable.*failed: boom/);
});

test('smoke: checks without the `unchecked` list are refused (fail closed, JSON.stringify drops the property)', async () => {
  const { runSmoke } = await import('../lib/smoke.mjs');
  const r = await runSmoke({ checks: JSON.parse(JSON.stringify(Object.assign([], { unchecked: [] }))), flags: { httpOnly: true }, fetchImpl: okFetch });
  assert.equal(r.code, 1);
  assert.match(r.err[0], /unchecked/);
});

test('revisionVerdict: rc 0 + nová revize + 100 % provozu = ok; jinak červený s důvodem', () => {
  const before = { a: { revision: 'r1', percent: 100 }, b: { revision: 'r1', percent: 100 }, c: { revision: 'r1', percent: 100 } };
  const after = new Map([['a', { revision: 'r2', percent: 100 }], ['b', { revision: 'r1', percent: 100 }], ['c', { revision: 'r2', percent: 50 }]]);
  const v = revisionVerdict({ names: ['a', 'b', 'c', 'd'], before, after, deployRc: 0 });
  assert.deepEqual(v.okNames, ['a']);
  assert.deepEqual(v.notDeployed, ['b', 'c', 'd']);
  assert.match(v.results[1].reason, /did not change/);
  assert.ok(revisionVerdict({ names: ['a'], before, after }).results[0].reason.match(/not recorded/));
  assert.match(revisionVerdict({ names: ['a'], before, after, deployRc: 1 }).results[0].reason, /rc=1/);
});

// Review of PR #41: the GCP state check is not ported, so no mode may turn green without an HTTP check that ran.
test('smoke bez --http-only/--dry-run nebo s --no-http = exit 2 (GCP část není portovaná), nic nevolá', async () => {
  for (const args of [[], ['--only', 'fnPublic'], ['--no-http'], ['--only', 'nonexistent,alsoNot']]) {
    const r = await run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.calls.length, 0);
    assert.ok(!/all good/.test(r.stdout));
  }
});

test('smoke: bez files.publicEndpoints = exit 1; konfigurace jde přes schéma', async () => {
  const { CONFIG } = await import('./fixture.mjs');
  const { publicEndpoints, ...files } = CONFIG.files; void publicEndpoints;
  const dir = makeProject({ 'teamwain.config.json': { ...CONFIG, files } });
  const err = [];
  assert.equal(await main(['--config', join(dir, 'teamwain.config.json'), '--http-only'], { fetchImpl: okFetch, stdout: () => {}, stderr: (l) => err.push(l) }), 1);
  assert.match(err.join(), /publicEndpoints is not configured/);
  const bad = makeProject({ 'teamwain.config.json': { ...CONFIG, unknownKey: 1 } });
  assert.equal(await main(['--config', join(bad, 'teamwain.config.json'), '--http-only'], { fetchImpl: okFetch, stdout: () => {}, stderr: () => {} }), 2);
});

// ─── #993 SMOKE-HTTP-1: critical functions without a check (ported; the PM function names and workflow are project data) ───
import { blockingUnchecked, loadCriticalExemptions } from '../lib/http-checks.mjs';
import { runSmoke } from '../lib/smoke.mjs';

test('#993: blockingUnchecked — výchozí = vše, fast = nic, batch = jen critical bez kontroly a bez výjimky', () => {
  const crit = new Set(['critA', 'critExempt', 'critExempt2']);
  const exempt = { critExempt: 'on purpose: no request can be made safely', critExempt2: 'on purpose: queue consumer, no HTTP' };
  const unchecked = ['bezna', 'critA', 'critExempt', 'critExempt2'];
  assert.deepEqual(blockingUnchecked({ unchecked }), unchecked);
  assert.deepEqual(blockingUnchecked({ unchecked, allowUnchecked: true }), []);
  assert.deepEqual(blockingUnchecked({ unchecked, allowNoncritical: true, criticalNames: crit, exempt }), ['critA']);
  assert.deepEqual(blockingUnchecked({ unchecked, allowNoncritical: true, criticalNames: null, exempt }), ['bezna', 'critA'], 'registry unreadable = fail closed');
});

test('#993: CRITICAL_WITHOUT_HTTP_CHECK = jen existující critical funkce, s důvodem, bez kontroly', () => {
  // the exemptions are PROJECT DATA now (criticalWithoutHttpCheck in the endpoints file): the loader insists on a name and a real reason
  assert.deepEqual(loadCriticalExemptions({}), {});
  assert.deepEqual(loadCriticalExemptions({ criticalWithoutHttpCheck: { fnQueue: 'queue consumer, no HTTP surface' } }), { fnQueue: 'queue consumer, no HTTP surface' });
  assert.throws(() => loadCriticalExemptions({ criticalWithoutHttpCheck: { fnQueue: 'short' } }), /reason/);
  assert.throws(() => loadCriticalExemptions({ criticalWithoutHttpCheck: ['x'] }), /object/);
  assert.throws(() => loadCriticalExemptions({ criticalWithoutHttpCheck: { 'bad name': 'a long enough reason' } }), /function name/);
});

test('#993: smoke --dry-run --only <4 funkce> už nehlásí „bez HTTP kontroly“', async () => {
  const r = await run(['--dry-run', '--only', 'fnPublic,fnCallable']);
  assert.equal(r.status, 0);
  assert.ok(!/no HTTP check/.test(r.stderr + r.stdout));
  assert.match(r.stdout, /HTTP \(2;/);
});

test('#993 batch: --allow-unchecked-noncritical — běžná funkce bez kontroly = exit 0 s poznámkou', async () => {
  const r = await run(['--http-only', '--allow-unchecked-noncritical', '--only', 'funkceBezKontroly']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no HTTP check/);
  assert.match(r.stdout, /funkceBezKontroly/);
  assert.ok(!/smoke: all good/.test(r.stdout));
});

test('#993 batch: critical funkce s výjimkou (processEmailQueue) projde, červeně jen critical bez kontroly i bez výjimky', async () => {
  const flags = { httpOnly: true, allowNoncritical: true, only: ['critExempt'] };
  const ok = await runSmoke({ checks: Object.assign([], { unchecked: ['critExempt'] }), flags, fetchImpl: okFetch, criticalNames: new Set(['critExempt', 'critBare']), exempt: { critExempt: 'queue consumer, no HTTP surface' } });
  assert.equal(ok.code, 0, ok.err.join('\n'));
  const bare = await runSmoke({ checks: Object.assign([], { unchecked: ['critBare'] }), flags: { ...flags, only: ['critBare'] }, fetchImpl: okFetch, criticalNames: new Set(['critExempt', 'critBare']), exempt: { critExempt: 'queue consumer, no HTTP surface' } });
  assert.equal(bare.code, 1, 'a critical function without a check and without an exemption stays red');
  // without the switch (default) it is an error as before (R1)
  assert.equal((await run(['--http-only', '--only', 'funkceBezKontroly'])).status, 1);
});

test('smoke: --only without a value (or followed by a flag) is a usage error, exit 2, nothing fetched', async () => {
  const r = await run(['--only', '--no-http']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--only needs a value/);
  assert.equal(r.calls.length, 0);
});

test('smoke: the ACTIVE check of the default mode uses the injected states (missing / not ACTIVE / extra live function = red)', async () => {
  const checks = Object.assign([], { unchecked: [] });
  const base = { checks, flags: {}, fetchImpl: okFetch };
  const green = await runSmoke({ ...base, gcp: { states: new Map([['a', 'ACTIVE']]), exported: new Set(['a']) } });
  assert.equal(green.code, 0, green.err.join('\n'));
  const red = await runSmoke({ ...base, gcp: { states: new Map([['a', 'DEPLOYING'], ['x', 'ACTIVE']]), exported: new Set(['a', 'b']) } });
  assert.equal(red.code, 1);
  assert.match(red.err.join('\n'), /a: state DEPLOYING[\s\S]*b: not found in production[\s\S]*x: live but not exported/);
});
