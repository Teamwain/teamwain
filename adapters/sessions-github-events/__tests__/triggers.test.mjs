import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTrigger } from '../lib/triggers.mjs';

const target = { repo: 'o/r', number: 5, labels: [] };
const options = { codex: { prompts: { implementator: 'Implement issue #5.', opravar: 'Fix the PR.' } } };

test('claude: label per role, POST only when not present', () => {
  assert.deepEqual(planTrigger({ provider: 'claude', role: 'implementator', target, options }).calls, [{ method: 'POST', path: 'repos/o/r/issues/5/labels', body: { labels: ['prompt:pripraveno'] } }]);
  assert.equal(planTrigger({ provider: 'claude', role: 'opravar', target, options }).calls[0].body.labels[0], 'needs-fix');
});
test('claude: already present label -> DELETE then POST', () => {
  const r = planTrigger({ provider: 'claude', role: 'implementator', target: { ...target, labels: ['prompt:pripraveno'] }, options });
  assert.deepEqual(r.calls.map((c) => c.method), ['DELETE', 'POST']);
});
test('codex: @codex comment; gemini: Jules has ended; copilot: unsupported', () => {
  assert.equal(planTrigger({ provider: 'codex', role: 'opravar', target, options }).calls[0].body.body, '@codex Fix the PR.');
  for (const role of ['implementator', 'opravar']) for (const o of [options, { ...options, jules: { label: 'ai-jules' } }])
    assert.deepEqual(planTrigger({ provider: 'gemini', role, target, options: o }), { unsupported: 'jules-ended' });
  assert.deepEqual(planTrigger({ provider: 'copilot', role: 'implementator', target, options }), { unsupported: 'needs-user-token' });
});
test('invalid input sends nothing', () => {
  for (const a of [{ provider: 'x' }, { provider: 'claude', role: 'Bad Role', target }, { provider: 'claude', role: 'opravar', target: { repo: 'o/r', number: 0 } }, { provider: 'codex', role: 'opravar', target, options: {} }])
    assert.ok(planTrigger({ target, options, ...a }).error);
});
test('copilot + relay: pure relay plan; without relay still unsupported', () => {
  const o = { copilot: { relay: 'https://w.example.com' } };
  assert.deepEqual(planTrigger({ provider: 'copilot', role: 'implementator', target, options: o }), { relay: { origin: 'https://w.example.com', issue: 5 } });
  assert.deepEqual(planTrigger({ provider: 'copilot', role: 'implementator', target, options: { copilot: {} } }), { unsupported: 'needs-user-token' });
});
test('relay option: only an https origin', async () => {
  const { readOptions } = await import('../lib/options.mjs');
  const c = (relay) => ({ adapterOptions: { 'sessions-github-events': { copilot: { relay } } } });
  assert.equal(readOptions(c('https://w.example.com')).copilot.relay, 'https://w.example.com');
  assert.equal(readOptions(c('https://w.example.com:8443')).copilot.relay, 'https://w.example.com:8443');
  for (const bad of ['http://w.example.com', 'https://w.example.com/x', 'https://w.example.com/', 'https://w.example.com?a=1', 'https://u@w.example.com', 'https://W.Example.com', 'https://w.example.com:443', 'nope', 5])
    assert.throws(() => readOptions(c(bad)), /https origin/);
});
