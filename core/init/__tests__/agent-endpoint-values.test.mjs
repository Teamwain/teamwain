// T76a: placeholders of agent-session.yml for auth "endpoint" (default runner and key variable) and for the old modes (unchanged).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { workflowValues } from '#core/init/workflows.mjs';

const MODELS = { small: 'qwen', medium: 'qwen', large: 'qwen' };
function values(opts) {
  const base = starterConfig({ repo: 'acme/demo', ...BEGINNER });
  const config = parseProjectConfig({ ...base, adapters: { ...base.adapters, sessions: 'agent-cli' }, adapterOptions: { ...base.adapterOptions, 'sessions-agent-cli': { agent: 'aider', agentVersion: '0.86.2', agentEnvironment: 'agent-session', models: MODELS, ...opts } } });
  return workflowValues(config, { ref: 'v1', releaseTrain: undefined });
}

describe('workflowValues: sessions agent-cli auth modes', () => {
  test('endpoint: public address → hosted runner, private → self-hosted; key variable defaults to OPENAI_API_KEY and an explicit one wins', () => {
    const pub = values({ auth: 'endpoint', endpoint: 'https://openrouter.ai/api/v1' });
    assert.equal(pub.__RUNS_ON_AGENT__, JSON.stringify('ubuntu-24.04'));
    assert.equal(pub.__AGENT_KEY_ENV__, 'OPENAI_API_KEY');
    const priv = values({ auth: 'endpoint', endpoint: 'http://192.168.1.5:11434/v1', apiKeyEnv: 'OLLAMA_KEY' });
    assert.equal(priv.__RUNS_ON_AGENT__, JSON.stringify(['self-hosted', 'Linux']));
    assert.equal(priv.__AGENT_KEY_ENV__, 'OLLAMA_KEY');
    assert.equal(priv.__AGENT_AUTH__, 'endpoint');
  });
  test('old modes unchanged: api-key keeps the hosted runner and its key variable, home keeps self-hosted and an empty key variable', () => {
    const a = values({ auth: 'api-key', apiKeyEnv: 'ANTHROPIC_API_KEY' });
    assert.deepEqual([a.__RUNS_ON_AGENT__, a.__AGENT_KEY_ENV__], [JSON.stringify('ubuntu-24.04'), 'ANTHROPIC_API_KEY']);
    const h = values({ auth: 'home', agentHome: '/var/lib/a/home' });
    assert.deepEqual([h.__RUNS_ON_AGENT__, h.__AGENT_KEY_ENV__], [JSON.stringify(['self-hosted', 'Linux']), '']);
  });
});
