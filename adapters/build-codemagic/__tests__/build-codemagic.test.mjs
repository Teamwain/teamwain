// Tests of the build-codemagic adapter. No network: fetch is injected, the token below is a fake value built at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertBuildAdapter, probeBuildAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import { REDACTED, REDACTION_PROBE } from '#core/adapters/redact.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { create, createBuildCodemagic, diagnose } from '../index.mjs';
import { API_BASE } from '../lib/constants.mjs';
import { parseRef } from '../lib/options.mjs';

const TOKEN = `cm${'q'.repeat(30)}`;
const OPTS = { tokenEnv: 'CM_TEST_TOKEN', appId: 'app123', workflowId: 'ios-release', workflows: { android: 'android-release' } };
const config = (o = OPTS) => ({ adapters: { deploy: 'none', approve: 'none', notify: 'console', build: 'codemagic' }, adapterOptions: { 'build-codemagic': o } });
const env = { CM_TEST_TOKEN: TOKEN };

function fakeNet(steps = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const s = steps[calls.length - 1] ?? { status: 200, json: { buildId: 'b1' } };
    if (s.throw) throw Object.assign(new Error(s.throw), s.cause ? { cause: s.cause } : {});
    return { ok: s.status < 300, status: s.status, text: async () => (s.raw ?? JSON.stringify(s.json ?? {})) };
  };
  return { calls, fetchImpl };
}
const adapter = (net, cfg = config()) => createBuildCodemagic({ config: cfg, env, fetchImpl: net.fetchImpl });

test('satisfies the contract; the probe starts nothing and touches no network', async () => {
  const net = fakeNet();
  await probeBuildAdapter(assertBuildAdapter(adapter(net), 'codemagic'));
  assert.equal(net.calls.length, 0);
  assert.equal((await adapter(net).start({ ref: 'main', probe: true })).started, false);
});

test('redact removes the probe credential, the token and the auth header', () => {
  const a = adapter(fakeNet());
  assert.ok(!a.redact(`x ${REDACTION_PROBE}`).includes(REDACTION_PROBE));
  const out = a.redact(`failed with ${TOKEN} and x-auth-token: ${TOKEN}`);
  assert.ok(out.includes(REDACTED));
  assert.ok(!out.includes('x-auth-token: cm'));
});

test('start: POST to the documented v3 path with the header, workflow_id and branch; never echoes the token', async () => {
  const net = fakeNet();
  const r = await adapter(net).start({ ref: 'main', labels: ['nightly'] });
  assert.deepEqual(r, { started: true, outcome: 'spusteno', id: 'b1' });
  const [c] = net.calls;
  assert.equal(c.url, `${API_BASE}/apps/app123/builds`);
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers['x-auth-token'], TOKEN);
  assert.equal(c.init.redirect, 'error');
  assert.deepEqual(c.body, { workflow_id: 'ios-release', branch: 'main', labels: ['nightly'] });
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});

test('start: a tag ref sends `tag`, a named workflow maps to its id, an unknown name is refused before any request', async () => {
  const net = fakeNet();
  await adapter(net).start({ ref: 'refs/tags/v1.2.0', workflow: 'android' });
  assert.deepEqual(net.calls[0].body, { workflow_id: 'android-release', tag: 'v1.2.0' });
  const bad = await adapter(net).start({ ref: 'main', workflow: 'ios-release-x' });
  assert.equal(bad.started, false);
  assert.equal(bad.outcome, 'chyba');
  assert.equal(net.calls.length, 1);
});

test('start: bad input never reaches the network (ref, labels)', async () => {
  const net = fakeNet();
  for (const ref of ['', '--evil', 'a..b', 'x y', 'a//b', undefined, 'main\nX']) assert.equal((await adapter(net).start({ ref })).started, false, String(ref));
  assert.equal((await adapter(net).start({ ref: 'main', labels: ['ok', 'no spaces'] })).started, false);
  assert.equal((await adapter(net).start({ ref: 'main', labels: 'x' })).started, false);
  assert.equal(net.calls.length, 0);
  assert.deepEqual(parseRef('refs/heads/release/1'), { branch: 'release/1' });
});

test('start: a missing token variable / missing options / placeholder ids are errors naming the variable, not a silent success', async () => {
  const net = fakeNet();
  const noEnv = createBuildCodemagic({ config: config(), env: {}, fetchImpl: net.fetchImpl });
  const r = await noEnv.start({ ref: 'main' });
  assert.equal(r.started, false);
  assert.match(r.error, /CM_TEST_TOKEN/);
  const placeholder = await adapter(net, config({ ...OPTS, appId: 'SET-CODEMAGIC-APP-ID' })).start({ ref: 'main' });
  assert.match(placeholder.error, /appId/);
  const none = await adapter(net, { adapterOptions: {} }).start({ ref: 'main' });
  assert.match(none.error, /missing/);
  assert.equal(net.calls.length, 0);
});

test('start: HTTP errors and network errors are returned, one attempt only, secrets redacted', async () => {
  const net = fakeNet([{ status: 401, json: { message: TOKEN } }]);
  const r = await adapter(net).start({ ref: 'main' });
  assert.deepEqual(r, { started: false, outcome: 'chyba', error: 'HTTP 401' });
  const net2 = fakeNet([{ throw: `connect failed for ${TOKEN}`, cause: { code: 'ECONNRESET' } }]);
  const r2 = await adapter(net2).start({ ref: 'main' });
  assert.equal(r2.started, false);
  assert.ok(!r2.error.includes(TOKEN) && r2.error.includes('ECONNRESET'));
  assert.equal(net2.calls.length, 1);
  const net3 = fakeNet([{ status: 302 }]);
  assert.match((await adapter(net3).start({ ref: 'main' })).error, /redirect refused/);
});

test('start: accepted but no id in the response is still started, with a note', async () => {
  const r = await adapter(fakeNet([{ status: 200, raw: 'not json' }])).start({ ref: 'main' });
  assert.equal(r.started, true);
  assert.equal(r.id, undefined);
  assert.match(r.error, /no build id/);
  assert.equal((await adapter(fakeNet([{ status: 200, json: { build: { _id: 'nested9' } } }])).start({ ref: 'main' })).id, 'nested9');
});

test('status: GET /builds/{id}, statuses map to states, an unknown value is `unknown`', async () => {
  const cases = { queued: 'queued', preparing: 'queued', building: 'building', finished: 'finished', failed: 'failed', canceled: 'canceled', exotic: 'unknown' };
  for (const [raw, state] of Object.entries(cases)) {
    const net = fakeNet([{ status: 200, json: { build: { status: raw } } }]);
    assert.equal((await adapter(net).status({ id: 'b1' })).state, state, raw);
    assert.equal(net.calls[0].url, `${API_BASE}/builds/b1`);
    assert.equal(net.calls[0].init.method, 'GET');
  }
  const url = await adapter(fakeNet([{ status: 200, json: { status: 'finished', url: 'https://codemagic.io/app/app123/build/b1' } }])).status({ id: 'b1' });
  assert.deepEqual(url, { state: 'finished', url: 'https://codemagic.io/app/app123/build/b1' });
  const evil = await adapter(fakeNet([{ status: 200, json: { status: 'finished', url: 'https://evil.example/x' } }])).status({ id: 'b1' });
  assert.equal(evil.url, undefined);
});

test('status: bad id, missing token and HTTP failure never throw', async () => {
  const net = fakeNet([{ status: 500 }]);
  assert.equal((await adapter(net).status({ id: '../x' })).state, 'unknown');
  assert.equal(net.calls.length, 0);
  assert.equal((await createBuildCodemagic({ config: config(), env: {}, fetchImpl: net.fetchImpl }).status({ id: 'b1' })).state, 'unknown');
  const r = await adapter(net).status({ id: 'b1' });
  assert.deepEqual(r, { state: 'unknown', error: 'HTTP 500' });
});

test('loadAdapters loads it bound to the config (create) and parseProjectConfig accepts the options', async () => {
  const cfg = config();
  const all = await loadAdapters(cfg);
  assert.equal(all.build.name, 'codemagic');
  assert.equal(typeof create(cfg).start, 'function');
  const parsed = parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo' }, trust: { actors: ['acme'] }, adapters: { build: 'codemagic' }, adapterOptions: { 'build-codemagic': OPTS } });
  assert.equal(parsed.adapters.build, 'codemagic');
  assert.throws(() => parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo' }, trust: { actors: ['acme'] }, adapters: { build: 'jenkins' } }));
});

test('diagnose reports every problem with names only', () => {
  assert.equal(diagnose({ config: config(), env }).length, 0);
  const found = diagnose({ config: config({ tokenEnv: 'lower', appId: 'SET-CODEMAGIC-APP-ID', workflows: { a: '' } }), env: {} });
  assert.deepEqual(found.map((f) => f.id).sort(), ['build-app-id', 'build-token-env', 'build-workflow-id']);
  const warnOnly = diagnose({ config: config(), env: {} });
  assert.deepEqual(warnOnly.map((f) => [f.level, f.id]), [['warn', 'build-token-missing']]);
  assert.equal(diagnose({ config: {}, env })[0].id, 'build-options');
  assert.ok(!JSON.stringify(diagnose({ config: config({ ...OPTS, appId: 'SET-X' }), env })).includes(TOKEN));
});

// T5f: failed step + timeout reason (the /actions shape is UNVERIFIED, so the reading is tolerant).
const ACTIONS = { actions: [{ name: 'Install', status: 'success' }, { name: 'Build iOS', status: 'failed' }, { name: 'Test', status: 'skipped' }] };

test('status: timeout -> state failed + reason timeout + the step it ended on', async () => {
  const net = fakeNet([{ status: 200, json: { status: 'timeout' } }, { status: 200, json: ACTIONS }]);
  const r = await adapter(net).status({ id: 'b1' });
  assert.equal(r.state, 'failed');
  assert.equal(r.reason, 'timeout');
  assert.deepEqual(r.failedStep, { name: 'Build iOS', status: 'failed' });
  assert.equal(net.calls[1].url, `${API_BASE}/builds/b1/actions`);
  assert.equal(net.calls[1].init.method, 'GET');
});

test('status: plain failed has failedStep but no reason; canceled asks for steps too', async () => {
  const f = await adapter(fakeNet([{ status: 200, json: { status: 'failed' } }, { status: 200, json: ACTIONS.actions }])).status({ id: 'b1' });
  assert.equal(f.reason, undefined);
  assert.equal(f.failedStep.name, 'Build iOS');
  const net = fakeNet([{ status: 200, json: { status: 'canceled' } }, { status: 200, json: ACTIONS }]);
  assert.equal((await adapter(net).status({ id: 'b1' })).state, 'canceled');
  assert.equal(net.calls.length, 2);
});

test('status: missing / odd /actions -> no failedStep, no throw', async () => {
  for (const second of [{ status: 404 }, { status: 200, raw: 'not json' }, { status: 200, json: { actions: 'x' } }, { status: 200, json: [null, 5, { status: 'failed' }] }, { throw: 'boom' }]) {
    const r = await adapter(fakeNet([{ status: 200, json: { status: 'failed' } }, second])).status({ id: 'b1' });
    assert.equal(r.state, 'failed');
    assert.equal(r.failedStep, undefined);
  }
});

test('status: no /actions call while queued / building / finished / unknown', async () => {
  for (const status of ['queued', 'building', 'finished', 'weird']) {
    const net = fakeNet([{ status: 200, json: { status } }]);
    const r = await adapter(net).status({ id: 'b1' });
    assert.equal(net.calls.length, 1, status);
    assert.equal(r.failedStep, undefined);
    assert.equal(r.reason, undefined);
  }
});

test('status: a token in a step name is redacted', async () => {
  const net = fakeNet([{ status: 200, json: { status: 'failed' } }, { status: 200, json: { actions: [{ name: `deploy ${TOKEN}`, status: 'failed' }] } }]);
  const r = await adapter(net).status({ id: 'b1' });
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});
