// T5b: doctor checks of the `agent-cli` sessions adapter (offline). Facts are synthetic; the patch is applied AFTER schema validation (the checks must hold on what the schema lets through).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSessionsAgentCli } from '../checks-sessions.mjs';
import { runInit } from '#core/init/init.mjs';
import { runDoctor } from '../run.mjs';
import { REPO_ROOT, baseFacts, errorIds, ids, patchJson, tmp } from './helpers.mjs';

const OPTS = { agent: 'aider', agentVersion: '0.86.2', auth: 'api-key', apiKeyEnv: 'ANTHROPIC_API_KEY', agentEnvironment: 'agent-session', models: { small: 'm-s', medium: 'm-m', large: 'm-l' } };
const agentCli = (opts = {}) => {
  const facts = baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' } }));
  const o = { ...OPTS, ...opts };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  facts.config = { ...facts.config, adapterOptions: { ...facts.config.adapterOptions, 'sessions-agent-cli': o } };
  return facts;
};
const only = (f) => f.filter((x) => x.level === 'error');

describe('doctor: sessions agent-cli (offline)', () => {
  test('a healthy project (aider, verified) has no finding; opencode / gemini only the "experimental" warning; a project on another adapter has no finding; codex has none', () => {
    assert.deepEqual(checkSessionsAgentCli(agentCli()), []);
    for (const agent of ['opencode', 'gemini']) assert.deepEqual(ids(checkSessionsAgentCli(agentCli({ agent, apiKeyEnv: 'SOME_KEY' }))), ['warn:sessions-agent-cli-experimental'], agent);
    assert.deepEqual(checkSessionsAgentCli(baseFacts()), []);
    assert.deepEqual(checkSessionsAgentCli(agentCli({ agent: 'codex', agentVersion: undefined, apiKeyEnv: undefined })), []);
  });
  test('unknown or missing agent → error', () => {
    for (const agent of ['claude', 'x; id', undefined]) assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ agent }))), ['sessions-agent-cli-agent'], String(agent));
  });
  test('a package agent without an exact version → error (empty, range, tag); codex with a version → error', () => {
    for (const v of [undefined, '', 'latest', '^1.0.0', '1.0']) assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ agentVersion: v }))), ['sessions-agent-cli-version'], String(v));
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ agent: 'codex', agentVersion: '1.0.0', apiKeyEnv: undefined }))), ['sessions-agent-cli-version']);
  });
  test('missing environment → error; a missing model of a tier → error naming the tier, never a value', () => {
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ agentEnvironment: '' }))), ['sessions-agent-cli-environment']);
    const r = only(checkSessionsAgentCli(agentCli({ models: { small: 'm-s', medium: '' } })));
    assert.deepEqual(r.map((f) => f.id), ['sessions-agent-cli-models']);
    assert.match(r[0].message ?? r[0].text ?? JSON.stringify(r[0]), /medium, large/);
    assert.ok(!JSON.stringify(r).includes('m-s'));
  });
  test('api-key: the key variable is required (opencode / aider) and must not be a GitHub / runner / loader variable; gemini has a default', () => {
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ apiKeyEnv: undefined }))), ['sessions-agent-cli-key-env']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ apiKeyEnv: 'GITHUB_TOKEN' }))), ['sessions-agent-cli-key-env']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ agent: 'gemini', apiKeyEnv: undefined }))), []);
  });
  const CODEX = { agent: 'codex', agentVersion: undefined, apiKeyEnv: undefined };
  test('auth home (codex) needs a self-hosted runner and a home; an unknown auth is an error', () => {
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...CODEX, auth: 'home', runsOn: 'ubuntu-24.04', agentHome: '/var/lib/a' }))), ['sessions-agent-cli-runner']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...CODEX, auth: 'home', agentHome: undefined }))), ['sessions-agent-cli-home']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...CODEX, auth: 'home', agentHome: '/var/lib/a' }))), []);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ auth: 'oidc' }))), ['sessions-agent-cli-auth']);
  });
  test('registered in the real run: a project made by `init --sessions agent-cli --agent opencode` reports the check (no crash)', async () => {
    const dir = tmp();
    const r = runInit({ dir, repo: 'acme/demo', teamwainDir: REPO_ROOT, sessions: 'agent-cli', agent: 'opencode' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const d = await runDoctor({ dir, online: false, json: true, env: {} });
    const out = JSON.parse(d.lines.join('\n'));
    const found = (out.findings ?? out).map((f) => f.id);
    assert.ok(found.includes('sessions-agent-cli-experimental'), found.join(','));
  });
  test('auth endpoint (T76a, offline): a valid address is fine; invalid address, codex / gemini, forbidden key variable, private address on a hosted runner → error', () => {
    const E = { auth: 'endpoint', endpoint: 'https://openrouter.ai/api/v1', apiKeyEnv: undefined };
    assert.deepEqual(checkSessionsAgentCli(agentCli(E)), []);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...E, endpoint: 'https://user:pw@host.example/v1' }))), ['sessions-agent-cli-endpoint']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...E, endpoint: 'https://host.example/v1?k=1' }))), ['sessions-agent-cli-endpoint']);
    assert.ok(errorIds(checkSessionsAgentCli(agentCli({ ...E, agent: 'gemini', agentVersion: '0.73.0' }))).includes('sessions-agent-cli-endpoint-agent'));
    assert.ok(errorIds(checkSessionsAgentCli(agentCli({ ...E, agent: 'codex', agentVersion: undefined }))).includes('sessions-agent-cli-endpoint-agent'));
    for (const k of ['LD_PRELOAD', 'GITHUB_TOKEN', 'PATH', 'lower']) assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...E, apiKeyEnv: k }))), ['sessions-agent-cli-key-env'], k);
    const priv = { ...E, endpoint: 'http://192.168.1.5:11434/v1' };
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...priv, runsOn: 'ubuntu-24.04' }))), ['sessions-agent-cli-runner']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...priv, runsOn: ['self-hosted', 'ubuntu-24.04'] }))), ['sessions-agent-cli-runner']);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli({ ...priv, runsOn: ['self-hosted', 'Linux'] }))), []);
    assert.deepEqual(errorIds(checkSessionsAgentCli(agentCli(priv))), []); // default runner of a private address = self-hosted
  });
  test('auth google-cloud (T45i) in the real run: valid settings = the "untested" warning; a secret in a field, or as its name, stops the config, is not printed and the person reads which field it is', async () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: REPO_ROOT, sessions: 'agent-cli', agent: 'gemini' }).code, 0);
    const secret = `${['AI', 'za'].join('')}SyntheticKey0123456789abcdefghijklm`;
    const run = async (project, more = {}) => {
      patchJson(dir, 'teamwain.config.json', (c) => {
        const { apiKeyEnv: _, ...o } = c.adapterOptions['sessions-agent-cli'];
        const googleCloud = { project, location: 'eu', provider: 'projects/123456789012/locations/global/workloadIdentityPools/github-pool/providers/github-acme', ...more };
        return { ...c, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': { ...o, auth: 'google-cloud', googleCloud } } };
      });
      return (await runDoctor({ dir, online: false, json: true, env: {} })).lines.join('\n');
    };
    const good = await run('acme-ai-prod');
    assert.match(good, /sessions-agent-cli-google-untested/);
    assert.match(good, /has not been tried live/);
    const bad = await run(secret);
    assert.match(bad, /"id": "config"/); // the schema refuses the file before any check runs
    assert.match(bad, /sessions-agent-cli\.googleCloud\.project: does not match/, 'T45j: not only "invalid", but what to repair');
    const named = await run('acme-ai-prod', { [secret]: 'x' });
    assert.match(named, /sessions-agent-cli\.googleCloud\.\(not shown, it could be a secret\): unknown field/);
    for (const out of [bad, named]) assert.ok(!out.includes('Synthetic'));
  });
});
