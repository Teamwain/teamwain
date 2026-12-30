// T24r (#1201): a login stored on the server (auth `home`) starts only Codex. The adapter, doctor and the bash of the workflow must refuse the other four with one sentence. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { sessionsCheck } from '#core/dispatch/dispatcher-context.mjs';
import { checkSessionsAgentCli } from '#core/doctor/checks-sessions.mjs';
import { translator } from '#core/i18n/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { createSessionsAgentCli } from '../index.mjs';
import { AGENT_NAMES } from '../lib/constants.mjs';
import { storedLoginText } from '../lib/stored-login.mjs';

const REFUSED = { opencode: '1.19.6', gemini: '0.74.1', aider: '0.86.2', muse: '' }; // written out on purpose: an agent allowed by mistake must fail here
const WAYS = [/`teamwain ai openai \| gemini \| claude`/, /`teamwain ai own`/, /google-cloud/];
const env = { AGENT_DISPATCH_TOKEN: ['github', 'pat', 'A'.repeat(60)].join('_') };
const configOf = (agent, language = 'en') => {
  const c = starterConfig({ repo: 'acme/demo', deploy: 'none' });
  const o = { agent, ...(REFUSED[agent] ? { agentVersion: REFUSED[agent] } : {}), auth: 'home', agentHome: '/var/lib/a/home', agentEnvironment: 'agent-session', models: { small: 'm-s', medium: 'm-m', large: 'm-l' } };
  return parseProjectConfig({ ...c, project: { ...c.project, language }, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': o } });
};
const fire = async (config) => {
  const calls = [];
  const r = await createSessionsAgentCli({ config, env, fetchImpl: async (url) => { calls.push(url); return new Response(null, { status: 204 }); } }).fire({ routine: 'implementator', payload: '#7' });
  return { r, calls };
};
const errors = (config, tr) => checkSessionsAgentCli({ config, tr }).filter((f) => f.level === 'error');
const WF = parse(readFileSync(new URL('../../../.github/workflows/teamwain-lib-agent-session.yml', import.meta.url), 'utf8'));
const PREPARE = WF.jobs.prepare.steps.find((s) => s.name?.startsWith('Validate inputs')).run;
const workflow = (agent) => {
  const end = PREPARE.indexOf('model=$('); assert.ok(end > 0);
  const r = spawnSync('bash', ['-c', PREPARE.slice(0, end)], { encoding: 'utf8', env: { PATH: process.env.PATH, ISSUE: '1', ROLE: 'implementer', TIER: 'small', KOD: '', AUTH: 'home', AGENT: agent, AGENT_VERSION: REFUSED[agent] ?? '', KEY_ENV: '', RUNS_ON: '["self-hosted","Linux"]', AGENT_HOME_IN: '/var/lib/a/home' } });
  return { code: r.status, out: r.stdout + r.stderr };
};

describe('auth home: a stored login', () => {
  for (const agent of Object.keys(REFUSED)) {
    test(`${agent}: no work starts, and the adapter, the Dispatcher, doctor and the workflow say the same sentence`, async () => {
      const config = configOf(agent); // the file still loads, so doctor can say what to do
      const said = storedLoginText(agent, translator('en'));
      assert.ok(said.includes(agent)); for (const way of WAYS) assert.match(said, way);
      const { r, calls } = await fire(config);
      assert.deepEqual([r.fired, r.error, calls], [false, said, []]);
      assert.equal((await sessionsCheck(config, env))('implementator').error, said);
      assert.deepEqual(errors(config).map((f) => [f.id, f.message]), [['sessions-agent-cli-stored-login', said]]);
      const w = workflow(agent); assert.notEqual(w.code, 0); assert.equal(w.out.trim(), `::error::${said}`);
    });
  }
  test('codex works with it as before', async () => {
    const config = configOf('codex');
    const { r, calls } = await fire(config);
    assert.equal(r.fired, true, r.error); assert.equal(calls.length, 1);
    assert.deepEqual(errors(config), []);
    const w = workflow('codex'); assert.equal(w.code, 0, w.out);
    assert.deepEqual(AGENT_NAMES.filter((a) => !(a in REFUSED)), ['codex']);
  });
  test('the project reads it in its own language, the same from the adapter and from doctor', async () => {
    const texts = new Set();
    for (const lang of ['en', 'cs', 'de']) {
      const config = configOf('aider', lang); const { r } = await fire(config);
      assert.equal(errors(config, translator(lang))[0].message, r.error, lang); for (const way of WAYS) assert.match(r.error, way); texts.add(r.error);
    }
    assert.equal(texts.size, 3);
  });
  test('the schema offers it for codex only', () => {
    const p = loadSchema().properties.adapterOptions.properties['sessions-agent-cli'].properties;
    assert.match(p.auth.description, /home = codex only/); assert.match(p.agentHome.description, /codex only/);
  });
});
