// T45i (#1144): auth `google-cloud` has no key, so setup never asks for AGENT_API_KEY; the other modes ask as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { read, tmp } from '#core/init/__tests__/helpers.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';
import { adoptPlan } from '../adopt.mjs';
import { wantedSecrets } from '../steps/secret-names.mjs';

test('AGENT_API_KEY: required for api-key, optional for endpoint, never for home and google-cloud', () => {
  const c = starterConfig({ repo: 'acme/demo', deploy: 'none' });
  const asks = (auth) => wantedSecrets({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { 'sessions-agent-cli': { agent: 'gemini', auth, agentEnvironment: 'agent-session' } } }).filter((s) => s.name === 'AGENT_API_KEY').map((s) => (s.optional ? 'optional' : 'required'));
  assert.deepEqual([undefined, 'api-key', 'endpoint', 'home', 'google-cloud'].map(asks), [['required'], ['required'], ['optional'], [], []]);
});

test('T45j: `setup` never adds a key to a project with this login, it would make its settings invalid; a project with a key still gets the missing name', () => {
  const GOOGLE = { agent: 'gemini', agentVersion: '0.73.0', auth: 'google-cloud', agentEnvironment: 'agent-session', googleCloud: { project: 'acme-ai-prod', location: 'eu', provider: 'projects/123456789012/locations/global/workloadIdentityPools/github-pool/providers/github-acme' } };
  const after = (own) => {
    const dir = tmp(); assert.equal(runInit({ dir, repo: 'acme/demo', language: 'en', sessions: 'agent-cli', agent: 'gemini' }).code, 0);
    const c = JSON.parse(read(dir, CONFIG_FILE)); writeFileSync(join(dir, CONFIG_FILE), JSON.stringify({ ...c, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': own } }));
    const p = adoptPlan({ root: dir, a: { repo: 'acme/demo', sessions: 'agent-cli', agent: 'gemini', projectLanguage: 'en' } }); assert.equal(p.error, undefined);
    return parseProjectConfig(JSON.parse(p.config.text)).adapterOptions['sessions-agent-cli'];
  };
  assert.deepEqual([after(GOOGLE).auth, after(GOOGLE).apiKeyEnv, Object.keys(after(GOOGLE).models).length], ['google-cloud', undefined, 3]);
  assert.equal(after({ agent: 'gemini', agentVersion: '0.73.0', agentEnvironment: 'agent-session' }).apiKeyEnv, 'GEMINI_API_KEY');
});
