// T5a: the loader resolves `adapters.sessions: github-copilot` (fail closed, probe passes, config-bound) and the readiness check knows its token variable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAdapters } from '../load.mjs';
import { sessionsCheck } from '#core/dispatch/dispatcher-context.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';

const config = (opts = {}) => ({ project: { repo: 'acme/app', defaultBranch: 'main' }, adapters: { deploy: 'none', approve: 'none', notify: 'console', sessions: 'github-copilot' }, adapterOptions: { 'sessions-github-copilot': opts } });

test('github-copilot loads; a missing token variable is an error naming the variable', async () => {
  const b = await loadAdapters(config());
  assert.equal(b.sessions.name, 'github-copilot');
  const r = await b.sessions.fire({ routine: 'implementator', payload: '#1' }, { env: {} });
  assert.equal(r.fired, false);
  assert.match(r.error, /missing environment variable: COPILOT_ASSIGN_TOKEN/);
});

test('sessionsCheck: token variable present = ok, absent = named error, custom name respected', async () => {
  const chk = await sessionsCheck(config(), { COPILOT_ASSIGN_TOKEN: 'x' });
  assert.deepEqual(chk('implementator'), { ok: true });
  assert.match((await sessionsCheck(config(), {}))('implementator').error, /COPILOT_ASSIGN_TOKEN/);
  assert.match((await sessionsCheck(config({ assignTokenEnv: 'MY_TOKEN' }), {}))('implementator').error, /MY_TOKEN/);
});

test('the starter config for copilot is valid against the schema and names no secret', () => {
  const c = starterConfig({ repo: 'acme/app', deploy: 'none', sessions: 'copilot' });
  assert.equal(c.adapters.sessions, 'github-copilot');
  parseProjectConfig(c);
});
