// T76a: doctor check of auth "endpoint": GET <endpoint>/models through a FAKE fetch (no network). Messages carry the host only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEndpointOnline } from '../checks-endpoint.mjs';
import { baseFacts, ids } from './helpers.mjs';

const OPTS = { agent: 'aider', agentVersion: '0.86.2', auth: 'endpoint', endpoint: 'https://llm.example.com/v1', agentEnvironment: 'agent-session', models: { small: 'qwen', medium: 'qwen', large: 'qwen' } };
const facts = (opts = {}, env = {}) => {
  const f = baseFacts({ env }, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' } }));
  f.config = { ...f.config, adapterOptions: { ...f.config.adapterOptions, 'sessions-agent-cli': { ...OPTS, ...opts } } };
  return f;
};
const reply = (status, body) => { const f = async (url, init) => { f.seen.push({ url, init }); return { status, ok: status >= 200 && status < 300, json: async () => body }; }; f.seen = []; return f; };
const list = (...m) => ({ data: m.map((id) => ({ id })) });

describe('doctor: endpoint /models', () => {
  test('the model is listed → no finding; the URL is <endpoint>/models; the key goes only as a header', async () => {
    const fx = reply(200, list('qwen', 'other'));
    assert.deepEqual(await checkEndpointOnline(facts({ apiKeyEnv: 'OPENAI_API_KEY' }, { OPENAI_API_KEY: 'k-synthetic' }), { fetchImpl: fx }), []);
    assert.equal(fx.seen[0].url, 'https://llm.example.com/v1/models');
    assert.equal(fx.seen[0].init.headers.authorization, 'Bearer k-synthetic');
    assert.equal((await checkEndpointOnline(facts({ endpoint: 'https://llm.example.com/v1/' }), { fetchImpl: fx })).length, 0);
    assert.equal(fx.seen[1].url, 'https://llm.example.com/v1/models');
    assert.equal(fx.seen[1].init.headers.authorization, undefined);
  });
  test('the model is missing → error naming the model and the host only', async () => {
    const r = await checkEndpointOnline(facts({ models: { medium: 'llama3' } }), { fetchImpl: reply(200, list('qwen')) });
    assert.deepEqual(ids(r), ['error:sessions-agent-cli-endpoint-model']);
    assert.match(r[0].message, /llama3/); assert.match(r[0].message, /llm\.example\.com/); assert.doesNotMatch(r[0].message, /https?:\/\//);
  });
  test('login refused → error; other status / unreadable body → warning; timeout and network error → warning', async () => {
    assert.deepEqual(ids(await checkEndpointOnline(facts(), { fetchImpl: reply(401, {}) })), ['error:sessions-agent-cli-endpoint-login']);
    assert.deepEqual(ids(await checkEndpointOnline(facts(), { fetchImpl: reply(502, {}) })), ['warn:sessions-agent-cli-endpoint-status']);
    assert.deepEqual(ids(await checkEndpointOnline(facts(), { fetchImpl: reply(200, 'nope') })), ['error:sessions-agent-cli-endpoint-model']);
    const hang = () => new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), 10));
    assert.deepEqual(ids(await checkEndpointOnline(facts(), { fetchImpl: hang, timeoutMs: 20 })), ['warn:sessions-agent-cli-endpoint-unreachable']);
    const down = async () => { throw new TypeError('fetch failed'); };
    assert.deepEqual(ids(await checkEndpointOnline(facts(), { fetchImpl: down })), ['warn:sessions-agent-cli-endpoint-unreachable']);
  });
  test('other adapters / auth modes: no call; a private address on a GitHub-hosted runner is not called', async () => {
    const never = reply(200, list());
    assert.deepEqual(await checkEndpointOnline(facts({ auth: 'api-key', endpoint: undefined }), { fetchImpl: never }), []);
    assert.deepEqual(await checkEndpointOnline(baseFacts(), { fetchImpl: never }), []);
    const r = await checkEndpointOnline(facts({ endpoint: 'http://192.168.1.5:11434/v1' }, { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' }), { fetchImpl: never });
    assert.deepEqual(ids(r), ['warn:sessions-agent-cli-endpoint-skipped']);
    assert.equal(never.seen.length, 0);
  });
  test('http to a public host is an error without any call; the default key variable is OPENAI_API_KEY (as in the workflow)', async () => {
    const fx = reply(200, list('qwen'));
    assert.deepEqual(ids(await checkEndpointOnline(facts({ endpoint: 'http://llm.example.com/v1' }), { fetchImpl: fx })), ['error:sessions-agent-cli-endpoint']);
    assert.equal(fx.seen.length, 0);
    await checkEndpointOnline(facts({}, { OPENAI_API_KEY: 'k-synthetic' }), { fetchImpl: fx });
    assert.equal(fx.seen[0].init.headers.authorization, 'Bearer k-synthetic');
  });
  test('the key is sent only when apiKeyEnv is named, never over http to a public host, never from a forbidden variable name', async () => {
    const env = { OPENAI_API_KEY: 'k-synthetic', GITHUB_TOKEN: 'g-synthetic' };
    const auth = async (opts) => { const fx = reply(200, list('qwen')); await checkEndpointOnline(facts(opts, env), { fetchImpl: fx }); return fx.seen.length ? fx.seen[0].init.headers.authorization : 'no-call'; };
    assert.equal(await auth({}), 'Bearer k-synthetic'); // apiKeyEnv not named: the workflow default OPENAI_API_KEY
    assert.equal(await auth({ apiKeyEnv: 'OPENAI_API_KEY', endpoint: 'http://llm.example.com/v1' }), 'no-call'); // clear text to a public host: refused before any call
    assert.equal(await auth({ apiKeyEnv: 'OPENAI_API_KEY', endpoint: 'http://192.168.1.5:11434/v1' }), 'Bearer k-synthetic'); // private network
    assert.equal(await auth({ apiKeyEnv: 'GITHUB_TOKEN' }), undefined);
  });
  test('no network call without --online: runDoctor calls fetch only with online=true', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const { runDoctor } = await import('../run.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'tw-ep-'));
    const f = facts();
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(f.config));
    const fx = reply(200, list('qwen'));
    await runDoctor({ dir, online: false, env: { OPENAI_API_KEY: 'k-synthetic' }, fetchImpl: fx });
    assert.equal(fx.seen.length, 0);
  });
  test('an untagged model matches the Ollama id `<name>:latest`, another tag does not', async () => {
    assert.deepEqual(await checkEndpointOnline(facts({ models: { medium: 'qwen2.5-coder' } }), { fetchImpl: reply(200, list('qwen2.5-coder:latest')) }), []);
    const r = await checkEndpointOnline(facts({ models: { medium: 'qwen2.5-coder' } }), { fetchImpl: reply(200, list('qwen2.5-coder:7b')) });
    assert.equal(r[0].id, 'sessions-agent-cli-endpoint-model');
    const tagged = await checkEndpointOnline(facts({ models: { medium: 'qwen2.5-coder:7b' } }), { fetchImpl: reply(200, list('qwen2.5-coder:latest')) });
    assert.equal(tagged[0].id, 'sessions-agent-cli-endpoint-model');
  });
});
