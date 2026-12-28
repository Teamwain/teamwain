// T45j (#1179): auth `google-cloud` installs its own variant of agent-session.yml; T45i (#1144): the other modes render the same lines as before.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentCliValues } from '#adapters/sessions-agent-cli/lib/workflow-values.mjs';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { buildPlan } from '../plan.mjs';
import { runSync } from '../sync.mjs';
import { read, tmp, tree } from './helpers.mjs';

const MODELS = { small: 'm-s', medium: 'm-m', large: 'm-l' };
const GOOGLE = { agent: 'gemini', agentVersion: '0.73.0', auth: 'google-cloud', agentEnvironment: 'agent-session', models: MODELS, googleCloud: { project: 'acme-ai-prod', location: 'eu', provider: 'projects/123456789012/locations/global/workloadIdentityPools/github-pool/providers/github-acme' } };
const WORKFLOW = '.github/workflows/agent-session.yml';
const plan = (opts, language = 'en') => {
  const c = starterConfig({ repo: 'acme/demo', deploy: 'none', language });
  return buildPlan(parseProjectConfig({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': opts } }), { vars: { teamwainDir: '/srv/pin', reviewChecklist: 'REVIEW.md' }, ref: 'v1' });
};

/** The lines of the job that calls the library workflow, without comments. */
const called = (text) => text.split(/^  tests:$/m)[0].split('\n').map((l) => l.trim()).filter((l) => /^(uses|runs-on|agent[a-z-]*|auth|google-[a-z-]+|id-token): /.test(l));
const PROVIDER = GOOGLE.googleCloud.provider;

describe('init with auth google-cloud (T45j)', () => {
  test('the variant for Google Cloud is installed under the name of the common one, with its four values and no key', () => {
    const p = plan({ ...GOOGLE, googleCloud: { ...GOOGLE.googleCloud, serviceAccount: 'teamwain-ai@acme-ai-prod.iam.gserviceaccount.com' } });
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.files.filter((f) => /agent-session/.test(f.path)).map((f) => [f.path, f.template]), [[WORKFLOW, 'workflows/agent-session-google.yml']]);
    assert.deepEqual(called(p.files.find((f) => f.path === WORKFLOW).text), ['id-token: write', 'uses: teamwain/teamwain/.github/workflows/teamwain-lib-agent-session-google.yml@v1', `runs-on: '"ubuntu-24.04"'`, "agent-version: '0.73.0'", "google-project: 'acme-ai-prod'", "google-location: 'eu'", `google-provider: '${PROVIDER}'`, "google-service-account: 'teamwain-ai@acme-ai-prod.iam.gserviceaccount.com'", "agent-environment: 'agent-session'"]);
    assert.ok(called(plan(GOOGLE).files.find((f) => f.path === WORKFLOW).text).includes("google-service-account: ''"));
  });
  test('switching the login there and back changes the one file, and doctor finds nothing to repair', async () => {
    const dir = tmp(); const ref = 'v1.2.3';
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref, sessions: 'agent-cli', agent: 'gemini' }).code, 0);
    const start = tree(dir).map((f) => [f, read(dir, f)]); const c = JSON.parse(read(dir, CONFIG_FILE)); const own = c.adapterOptions['sessions-agent-cli'];
    const use = (o) => { writeFileSync(join(dir, CONFIG_FILE), `${JSON.stringify({ ...c, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': o } }, null, 2)}\n`); const r = runSync({ dir, ref }); assert.equal(r.code, 0, r.lines.join('\n')); };
    use(GOOGLE);
    const now = tree(dir).map((f) => [f, read(dir, f)]);
    assert.deepEqual(now.filter(([f, text], i) => f !== start[i][0] || text !== start[i][1]).map(([f]) => f).filter((f) => f !== CONFIG_FILE && !/manifest/.test(f)), [WORKFLOW]);
    assert.match(read(dir, WORKFLOW), /id-token: write/);
    const found = JSON.parse((await runDoctor({ dir, online: false, json: true, env: {}, ref })).lines.join('\n')).findings;
    assert.deepEqual(found.filter((f) => f.level === 'error' || /drift|google/.test(f.id)).map((f) => f.id), ['sessions-agent-cli-google-untested']);
    use(own);
    assert.equal(read(dir, WORKFLOW), start.find(([f]) => f === WORKFLOW)[1]);
  });
  test('a project that took over only the checks renders them, whatever its login is; its AI part stays out', () => {
    const c = starterConfig({ repo: 'acme/demo', deploy: 'none' });
    const config = parseProjectConfig({ ...c, takeover: { parts: ['checks'] }, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': GOOGLE } });
    const p = buildPlan(config, { vars: { teamwainDir: '/srv/pin', reviewChecklist: 'REVIEW.md' }, ref: 'v1' });
    assert.deepEqual(p.errors, []); assert.ok(p.files.some((f) => f.path.endsWith('pr-tests.yml'))); assert.ok(!p.files.some((f) => f.path === WORKFLOW));
    for (const o of [undefined, {}, { auth: 'google-cloud' }]) assert.doesNotThrow(() => agentCliValues({ adapterOptions: { 'sessions-agent-cli': o } }));
  });
});

test('api-key, home and endpoint render the same agent lines as before', () => {
  const lines = (runsOn, agent, version, auth, home, key) => [`runs-on: '${runsOn}'`, `agent: ${agent}`, `agent-version: '${version}'`, `auth: ${auth}`, `agent-home: '${home}'`, `agent-key-env: '${key}'`, "agent-environment: 'agent-session'"];
  const CASES = [
    [{ agent: 'aider', agentVersion: '0.86.2', apiKeyEnv: 'ANTHROPIC_API_KEY' }, lines('"ubuntu-24.04"', 'aider', '0.86.2', 'api-key', '', 'ANTHROPIC_API_KEY')],
    [{ agent: 'gemini', agentVersion: '0.73.0', auth: 'api-key' }, lines('"ubuntu-24.04"', 'gemini', '0.73.0', 'api-key', '', '')],
    [{ agent: 'codex', auth: 'home', agentHome: '/var/lib/a' }, lines('["self-hosted","Linux"]', 'codex', '', 'home', '/var/lib/a', '')],
    [{ agent: 'aider', agentVersion: '0.86.2', auth: 'endpoint', endpoint: 'http://192.168.1.5:11434/v1' }, lines('["self-hosted","Linux"]', 'aider', '0.86.2', 'endpoint', '', 'OPENAI_API_KEY')],
    [{ agent: 'opencode', agentVersion: '1.0.0', auth: 'endpoint', endpoint: 'https://openrouter.ai/api/v1', apiKeyEnv: 'ROUTER_KEY' }, lines('"ubuntu-24.04"', 'opencode', '1.0.0', 'endpoint', '', 'ROUTER_KEY')],
  ];
  for (const [opts, want] of CASES) {
    const p = plan({ ...opts, agentEnvironment: 'agent-session', models: MODELS });
    assert.deepEqual(p.errors, []);
    const text = p.files.find((f) => f.path === WORKFLOW).text;
    assert.doesNotMatch(text, /id-token|google/, 'nothing of the other login');
    const session = text.split(/^  tests:$/m)[0]; // the job `tests` (T59-G14) has its own runner
    const got = session.split('\n').map((l) => l.trim()).filter((l) => /^(runs-on|agent|agent-version|auth|agent-home|agent-key-env|agent-environment): /.test(l));
    assert.deepEqual(got, want, JSON.stringify(opts));
  }
});
