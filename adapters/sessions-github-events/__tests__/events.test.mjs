import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter } from '../index.mjs';
import { readOptions } from '../lib/options.mjs';
import { fireVia } from '#core/dispatch/dispatcher-io.mjs';
import { sessionsCheck } from '#core/dispatch/dispatcher-context.mjs';
import { isStarted } from '#core/dispatch/started.mjs';

const cfg = (opts = {}) => ({ project: { repo: 'o/r' }, adapterOptions: { 'sessions-github-events': { codex: { prompts: { implementator: 'Implement.', opravar: 'Fix.' } }, ...opts } } });
function fake(labels = []) {
  const calls = [];
  return { calls, makeClient: () => ({ call: async (method, path, body) => { calls.push([method, path, body]); return method === 'GET' ? { labels: labels.map((name) => ({ name })) } : {}; } }) };
}
const run = async (provider, role, labels, extra = {}) => { const f = fake(labels); const a = createAdapter({ config: cfg({ provider, ...extra }), makeClient: f.makeClient }); const r = await a.fire({ routine: role, payload: '#5' }); return { r, calls: f.calls.slice(1) }; };

test('provider x role gives the right calls', async () => {
  for (const [role, label] of [['implementator', 'prompt:pripraveno'], ['opravar', 'needs-fix']]) {
    assert.deepEqual((await run('claude', role)).calls, [['POST', '/repos/o/r/issues/5/labels', { labels: [label] }]]);
  }
  assert.equal((await run('codex', 'opravar')).calls[0][2].body, '@codex Fix.');
  assert.equal((await run('claude', 'opravar')).r.fired, true);
});
test('already present label -> DELETE then POST', async () => {
  assert.deepEqual((await run('claude', 'opravar', ['needs-fix'])).calls.map((c) => c[0]), ['DELETE', 'POST']);
});
test('copilot: unsupported, no call, no client', async () => {
  let built = false;
  const a = createAdapter({ config: cfg({ provider: 'copilot' }), makeClient: () => { built = true; } });
  const r = await a.fire({ routine: 'implementator', payload: '#5' });
  assert.equal(r.fired, false); assert.equal(r.unsupported, 'needs-user-token'); assert.equal(built, false);
});
test('gemini (Google Jules has ended): 0 GitHub calls, the Dispatcher row is not a start and says why', async () => {
  let built = 0; const f = fake();
  for (const extra of [{}, { jules: { label: 'ai-jules' } }]) for (const role of ['implementator', 'opravar']) {
    const a = createAdapter({ config: cfg({ provider: 'gemini', ...extra }), makeClient: () => { built += 1; return f.makeClient(); } });
    const r = await a.fire({ routine: role, payload: '#5' });
    assert.equal(r.fired, false); assert.equal(r.unsupported, 'jules-ended');
    const row = await fireVia(a, role, 5);
    assert.equal(isStarted(row), false); assert.equal(row.vysledek, 'chyba'); assert.match(row.error, /Google Jules has ended.*another AI/);
  }
  assert.equal(built, 0); assert.deepEqual(f.calls, []);
});
test('readiness for the Dispatcher: gemini is skipped with a reason, the other providers stay ready', async () => {
  const check = async (provider, o = {}) => (await sessionsCheck({ ...cfg(o), adapters: { sessions: 'github-events' }, adapterOptions: { 'sessions-github-events': { provider, ...o } } }, {}))('implementator');
  assert.match((await check('gemini', { jules: { label: 'ai-jules' } })).error, /Google Jules has ended/);
  for (const [provider, o] of [['claude'], ['codex'], ['copilot'], ['copilot', { copilot: { relay: 'https://w.example.com' } }]]) assert.equal((await check(provider, o)).error, undefined, provider);
});
test('the old Jules settings still load and nothing is dropped', () => {
  const o = readOptions(cfg({ provider: 'gemini', jules: { label: 'ai-jules' } }));
  assert.equal(o.provider, 'gemini'); assert.equal(o.jules.label, 'ai-jules');
});
test('probe and invalid payload touch nothing', async () => {
  let built = false;
  const a = createAdapter({ config: cfg(), makeClient: () => { built = true; } });
  assert.equal((await a.fire({ routine: 'opravar', payload: '#5', probe: true })).fired, false);
  assert.equal((await a.fire({ routine: 'opravar', payload: 'x' })).fired, false);
  assert.equal(built, false);
});
test('hourly cap -> nezname + retryAfterTs, window slides', async () => {
  let t = 1000000; const f = fake();
  const a = createAdapter({ config: cfg({ maxPerHour: 1 }), makeClient: f.makeClient, clock: () => t });
  assert.equal((await a.fire({ routine: 'opravar', payload: '#5' })).fired, true);
  const r = await a.fire({ routine: 'opravar', payload: '#5' });
  assert.equal(r.fired, false); assert.equal(r.outcome, 'nezname'); assert.ok(r.retryAfterTs);
  t += 3600001;
  assert.equal((await a.fire({ routine: 'opravar', payload: '#5' })).fired, true);
});
test('missing token -> github-token-missing; API error is redacted and trimmed', async () => {
  const a = createAdapter({ config: cfg(), env: {} });
  assert.deepEqual(await a.fire({ routine: 'opravar', payload: '#5' }), { fired: false, error: 'github-token-missing' });
  const secret = ['ghp', 'a'.repeat(36)].join('_');
  const b = createAdapter({ config: cfg(), makeClient: () => ({ call: async () => { throw new Error(`HTTP 500 ${secret} ${'x'.repeat(500)}`); } }) });
  const r = await b.fire({ routine: 'opravar', payload: '#5' });
  assert.equal(r.fired, false); assert.ok(!r.error.includes(secret)); assert.ok(r.error.length <= 200);
});
