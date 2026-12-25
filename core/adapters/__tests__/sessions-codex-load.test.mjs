// T3a: the loader resolves `adapters.sessions: codex` to adapters/sessions-codex (fail closed, probe contract passes, config-bound).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadAdapters } from '../load.mjs';

const config = (opts) => ({ project: { repo: 'acme/app', defaultBranch: 'main' }, adapters: { deploy: 'none', approve: 'none', notify: 'console', sessions: 'codex' }, adapterOptions: { 'sessions-codex': opts } });

test('codex loads and answers with a config error, never a silent success, when its token variable is missing', async () => {
  const b = await loadAdapters(config({ codexHome: '/var/lib/x/home' }));
  assert.equal(b.sessions.name, 'codex');
  const r = await b.sessions.fire({ routine: 'implementator', payload: '#1' }, { env: {} });
  assert.equal(r.fired, false);
  assert.match(r.error, /missing environment variable: CODEX_DISPATCH_TOKEN/);
});

test('an invalid option is reported by fire (fail closed), the loader itself still passes the contract probe', async () => {
  const b = await loadAdapters(config({ auth: 'oidc' }));
  const r = await b.sessions.fire({ routine: 'implementator', payload: '#1' }, { env: { CODEX_DISPATCH_TOKEN: 'x'.repeat(30) } });
  assert.equal(r.fired, false);
  assert.match(r.error, /auth/);
});
