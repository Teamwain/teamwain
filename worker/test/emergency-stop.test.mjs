// T88i (#871): EMERGENCY_STOP stops the whole Worker (HTTP and cron) before any session, KV or GitHub is touched.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';
import { REQUIRED_ENV, createApp, isStopped } from '../src/app.mjs';

const ORIGIN = 'https://api.example.test';
const ROUTES = [
  ['GET', '/api/login'], ['GET', '/api/install'], ['GET', '/api/callback?code=x&state=y'], ['POST', '/api/session'], ['GET', '/api/me'], ['POST', '/api/logout'],
  ['POST', '/api/projects'], ['GET', '/api/projects/proj/progress'], ['GET', '/api/copilot/authorize'], ['POST', '/api/copilot/assign'],
  ['POST', '/api/runner/registration-token'], ['GET', '/nothing/here'], ['OPTIONS', '/api/projects'], ['OPTIONS', '/nothing/here'],
];
const INVALID = ['', ' ', 'On', 'ON', 'OFF', 'off ', 'true', 'false', '0', 'SET_EMERGENCY_STOP', true, false, null, 0];

let touched;
let lines;
const real = { fetch: globalThis.fetch, log: console.log };
beforeEach(() => {
  touched = [];
  lines = [];
  globalThis.fetch = async (url) => { touched.push(`fetch ${url}`); throw new Error('network'); };
  console.log = (line) => { lines.push(String(line)); };
});
afterEach(() => { globalThis.fetch = real.fetch; console.log = real.log; });

const kv = Object.fromEntries(['get', 'put', 'delete', 'list'].map((op) => [op, async (key) => { touched.push(`kv.${op} ${key}`); return null; }]));
const configured = { ...Object.fromEntries(REQUIRED_ENV.map((n) => [n, 'x'])), WIZARD_ORIGIN: 'https://start.example.test', SESSION_KEY: Buffer.alloc(32, 1).toString('base64'), COPILOT_RELAY: 'on', RUNNER_REG: 'on' };
const bindings = { SESSIONS: kv, RATE_LIMIT: { limit: async () => { touched.push('limit'); return { success: true }; } } };
const envWith = (value) => ({ ...configured, ...bindings, ...(value === undefined ? {} : { EMERGENCY_STOP: value }) });
const request = (method, path) => new Request(ORIGIN + path, {
  method,
  headers: { Origin: configured.WIZARD_ORIGIN, Authorization: 'Bearer abc.def', 'Content-Type': 'application/json' },
  ...(method === 'POST' ? { body: '{}' } : {}),
});
async function cron(env) {
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: (p) => pending.push(p) });
  await Promise.allSettled(pending);
  return pending.length;
}
async function assertStopped(res, label) {
  assert.equal(res.status, 503, label);
  assert.match(res.headers.get('Retry-After') ?? '', /^[1-9]\d*$/, label);
  assert.equal(await res.text(), '{"error":"stopped"}', label);
  assert.deepEqual(touched, [], label);
}

test('on: every route, an unknown path and OPTIONS answer the same 503 and touch nothing', async () => {
  for (const [method, path] of ROUTES) await assertStopped(await worker.fetch(request(method, path), envWith('on')), `${method} ${path}`);
});

test('on: the router itself stops, before its injected dependencies', async () => {
  const deps = { fetch: globalThis.fetch, kv, limits: { general: bindings.RATE_LIMIT.limit }, sink: console };
  for (const [method, path] of ROUTES) await assertStopped(await createApp(deps)(request(method, path), envWith('on')), `${method} ${path}`);
});

test('on: works on a Worker with no other configuration', async () => {
  await assertStopped(await worker.fetch(request('GET', '/api/me'), { EMERGENCY_STOP: 'on' }), 'fetch');
  assert.equal(await cron({ EMERGENCY_STOP: 'on' }), 0);
  assert.deepEqual(touched, []);
});

test('on: the cron starts nothing and writes one line', async () => {
  assert.equal(await cron(envWith('on')), 0);
  assert.deepEqual(touched, []);
  assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ evt: 'emergency-stop', route: 'cron' }]);
});

test('off or missing: requests and the cron run as before', async () => {
  for (const value of [undefined, 'off']) {
    const env = envWith(value);
    assert.equal((await worker.fetch(request('GET', '/nothing/here'), env)).status, 404);
    assert.equal((await worker.fetch(request('GET', '/api/me'), env)).status, 401);
    assert.equal((await worker.fetch(request('OPTIONS', '/api/projects'), env)).status, 204);
    assert.equal((await worker.fetch(request('GET', '/api/me'), { ...bindings })).status, 500);
    lines = [];
    assert.equal(await cron(env), 1);
    assert.ok(!lines.some((l) => l.includes('emergency-stop')));
  }
});

test('any other value, an empty one too, is stopped (fail closed)', async () => {
  for (const value of INVALID) {
    const label = JSON.stringify(value);
    assert.equal(isStopped({ EMERGENCY_STOP: value }), true, label);
    await assertStopped(await worker.fetch(request('GET', '/api/me'), envWith(value)), label);
    assert.equal(await cron(envWith(value)), 0, label);
  }
  assert.deepEqual(touched, []);
});
