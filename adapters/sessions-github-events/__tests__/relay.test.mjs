import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter } from '../index.mjs';

const ORIGIN = 'https://w.example.com';
const JWT = 'jwt.secret.value';
const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example/token?x=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'reqtok' };
const cfg = (extra = {}) => ({ project: { repo: 'o/r' }, adapterOptions: { 'sessions-github-events': { provider: 'copilot', copilot: { relay: ORIGIN }, ...extra } } });
const resp = (status, body = {}, headers = {}) => ({ status, ok: status < 300, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } });
function fake(status = 200, body, headers) {
  const calls = [];
  const fetch = async (url, init) => { calls.push([url, init]); return url.startsWith('https://oidc') ? resp(200, { value: JWT }) : resp(status, body, headers); };
  return { calls, fetch };
}
const fire = (f, e = env, extra) => createAdapter({ config: cfg(extra), env: e, fetch: f.fetch, makeClient: () => { throw new Error('no GitHub client for relay'); }, clock: () => 1000000 }).fire({ routine: 'implementator', payload: '#7' });

test('exactly one OIDC GET (audience=origin) and one relay POST with {issue} + Bearer', async () => {
  const f = fake(200);
  const r = await fire(f);
  assert.deepEqual(r, { fired: true, started: true, outcome: 'ceka' });
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0][0], `https://oidc.example/token?x=1&audience=${encodeURIComponent(ORIGIN)}`);
  assert.equal(f.calls[0][1].method, 'GET'); assert.equal(f.calls[0][1].headers.authorization, 'Bearer reqtok');
  assert.equal(f.calls[1][0], `${ORIGIN}/api/copilot/assign`);
  assert.equal(f.calls[1][1].method, 'POST'); assert.equal(f.calls[1][1].body, '{"issue":7}');
  assert.equal(f.calls[1][1].headers.authorization, `Bearer ${JWT}`);
});
test('status mapping', async () => {
  assert.deepEqual(await fire(fake(404)), { fired: false, error: 'copilot-relay-not-authorized' });
  assert.deepEqual(await fire(fake(401, { error: 'reauthorize' })), { fired: false, error: 'copilot-relay-reauthorize' });
  assert.deepEqual(await fire(fake(401, { error: 'unauthorized' })), { fired: false, error: 'copilot-relay-oidc-refused' });
  assert.deepEqual(await fire(fake(401)), { fired: false, error: 'copilot-relay-oidc-refused' });
  const l = await fire(fake(429, { retryAfter: 60 }));
  assert.equal(l.fired, false); assert.equal(l.outcome, 'nezname'); assert.equal(l.retryAfterTs, new Date(1060000).toISOString());
  assert.deepEqual(await fire(fake(502)), { fired: false, outcome: 'chyba', error: 'copilot-relay-502' });
  assert.deepEqual(await fire(fake(403)), { fired: false, outcome: 'chyba', error: 'copilot-relay-403' });
});
test('missing OIDC variables -> oidc-unavailable, no network', async () => {
  const f = fake(200);
  assert.deepEqual(await fire(f, {}), { fired: false, error: 'oidc-unavailable' });
  assert.equal(f.calls.length, 0);
});
test('JWT never in the result or in logs', async () => {
  const logs = []; const orig = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = (...a) => logs.push(a.join(' '));
  try { for (const s of [200, 401, 404, 429, 500]) assert.ok(!JSON.stringify(await fire(fake(s, { echo: JWT }))).includes(JWT)); }
  finally { [console.log, console.error, console.warn] = orig; }
  assert.ok(!logs.join('').includes(JWT));
});
test('maxPerHour applies to the relay', async () => {
  const f = fake(200);
  const a = createAdapter({ config: cfg({ maxPerHour: 1 }), env, fetch: f.fetch, clock: () => 1000000 });
  assert.equal((await a.fire({ routine: 'implementator', payload: '#7' })).fired, true);
  const r = await a.fire({ routine: 'implementator', payload: '#8' });
  assert.equal(r.fired, false); assert.equal(r.outcome, 'nezname'); assert.equal(f.calls.length, 2);
});
test('a failed relay call does not use the cap', async () => {
  const f = fake(502);
  const a = createAdapter({ config: cfg({ maxPerHour: 1 }), env, fetch: f.fetch, clock: () => 1000000 });
  await a.fire({ routine: 'implementator', payload: '#7' });
  assert.equal((await a.fire({ routine: 'implementator', payload: '#7' })).error, 'copilot-relay-502');
});
