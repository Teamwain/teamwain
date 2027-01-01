// T76a: RUNS the bash of agent-session's `prepare` step (validation part) against valid and invalid addresses. A text grep is not enough: ERE bracket rules decide what the regex accepts.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = parse(readFileSync(new URL('../../../.github/workflows/teamwain-lib-agent-session.yml', import.meta.url), 'utf8'));
const steps = (job) => WF.jobs[job].steps;
const prepare = steps('prepare').find((s) => s.name?.startsWith('Validate inputs')).run;
const VALIDATION = prepare.slice(0, prepare.indexOf('          model=$(') >= 0 ? prepare.indexOf('          model=$(') : prepare.indexOf('model=$('));
const runStep = Object.values(WF.jobs).flatMap((j) => j.steps ?? []).find((s) => s.name?.startsWith('Run the agent')).run;
const KEYS = runStep.slice(runStep.indexOf('key="$AGENT_KEY"'), runStep.indexOf('# T76a: an OpenAI-compatible server'));

function validate({ endpoint, runsOn = 'ubuntu-24.04', agent = 'aider', keyEnv = '', auth = 'endpoint' }) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-wf-'));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ adapterOptions: { 'sessions-agent-cli': { endpoint } } }));
  const env = { PATH: process.env.PATH, ISSUE: '1', ROLE: 'implementer', TIER: 'small', KOD: '', AUTH: auth, AGENT: agent, AGENT_VERSION: agent === 'codex' ? '' : '1.2.3', KEY_ENV: keyEnv, RUNS_ON: runsOn, AGENT_HOME_IN: '' };
  const r = spawnSync('bash', ['-c', VALIDATION], { cwd: dir, env, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout + r.stderr };
}

describe('agent-session prepare: the endpoint branch is executed', () => {
  test('valid addresses pass; only the host is printed', () => {
    for (const e of ['https://openrouter.ai/api/v1', 'https://llm.example.com', 'https://203.0.113.7:8000/v1']) {
      const r = validate({ endpoint: e });
      assert.ok(r.ok, `${e}: ${r.out}`);
      assert.doesNotMatch(r.out, /\/v1|https?:\/\//);
      assert.match(r.out, /endpoint host: /);
    }
  });
  test('private addresses: refused on a hosted runner, accepted on self-hosted', () => {
    for (const e of ['http://192.168.1.5:11434/v1', 'http://localhost:11434/v1', 'http://10.0.0.2/v1', 'http://gpu.local:8000/v1', 'http://[fd12:3456::1]:8000/v1']) {
      assert.ok(!validate({ endpoint: e }).ok, e);
      assert.ok(validate({ endpoint: e, runsOn: '["self-hosted","Linux"]' }).ok, e);
    }
  });
  test('http to a public host is refused (the key would travel in clear text); http to a private host on self-hosted passes; host case does not matter', () => {
    assert.ok(!validate({ endpoint: 'http://api.example.com/v1' }).ok);
    assert.ok(!validate({ endpoint: 'http://203.0.113.7:8000/v1', runsOn: '["self-hosted"]' }).ok);
    assert.ok(validate({ endpoint: 'http://192.168.1.5:11434/v1', runsOn: '["self-hosted"]' }).ok);
    assert.ok(!validate({ endpoint: 'http://GPU.LOCAL:8000/v1' }).ok, 'GPU.LOCAL is private → hosted runner refused');
    assert.ok(validate({ endpoint: 'http://GPU.LOCAL:8000/v1', runsOn: '["self-hosted"]' }).ok);
  });
  test('the run step exports the key as OPENAI_API_KEY for aider (whatever apiKeyEnv is)', () => {
    assert.match(runStep, /if \[ "\$AGENT" = aider \]; then export OPENAI_API_KEY="\$key"; fi/);
  });
  test('password, query, fragment, other scheme, space, empty → refused', () => {
    for (const e of ['https://user:pw@host.example/v1', 'https://host.example/v1?k=1', 'https://host.example/v1#x', 'ftp://host.example', 'host.example', 'https://host example/v1', '']) assert.ok(!validate({ endpoint: e }).ok, e);
  });
  test('codex / gemini with an endpoint → refused', () => {
    for (const agent of ['codex', 'gemini']) assert.ok(!validate({ endpoint: 'https://llm.example.com/v1', agent }).ok, agent);
  });
  test('a forbidden key variable is refused in api-key AND endpoint, a plain one passes', () => {
    for (const k of ['LD_PRELOAD', 'GITHUB_TOKEN', 'PATH', 'BASH_ENV', 'NODE_OPTIONS']) {
      assert.ok(!validate({ endpoint: 'https://llm.example.com/v1', keyEnv: k }).ok, `endpoint ${k}`);
      assert.ok(!validate({ endpoint: '', auth: 'api-key', keyEnv: k }).ok, `api-key ${k}`);
    }
    assert.ok(validate({ endpoint: 'https://llm.example.com/v1', keyEnv: 'OPENROUTER_API_KEY' }).ok);
  });
  test('the run step refuses a forbidden key variable name of the endpoint mode (also with the default name filled in)', () => {
    const go = (keyEnv) => spawnSync('bash', ['-c', `set -euo pipefail\nAGENT_KEY=''\n${KEYS}\necho "name=$keyname"`], { env: { PATH: process.env.PATH, AUTH: 'endpoint', KEY_ENV: keyEnv }, encoding: 'utf8' });
    assert.notEqual(go('LD_PRELOAD').status, 0);
    const d = go(''); assert.equal(d.status, 0); assert.match(d.stdout, /name=OPENAI_API_KEY/);
  });
  test('endpoint.txt is written only in the endpoint mode, and not from a step env (the whole address stays out of the step header)', () => {
    assert.match(prepare, /if \[ "\$AUTH" = endpoint \]; then printf '%s' "\$ENDPOINT" > out\/endpoint\.txt; else : > out\/endpoint\.txt; fi/);
    const env = steps('prepare').find((s) => s.name?.startsWith('Validate inputs')).env;
    assert.equal(env.ENDPOINT, undefined);
  });
});
