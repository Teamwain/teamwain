// T45i (#1144): auth `google-cloud`. Three gates must agree on every case: readOptions (loading in the adapter), the config schema and doctor. No network; the "secrets" are synthetic and assembled at run time.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { checkSessionsAgentCli } from '#core/doctor/checks-sessions.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { createSessionsAgentCli } from '../index.mjs';
import { AGENT_NAMES, AUTH_MODES } from '../lib/constants.mjs';
import { GOOGLE_CLOUD_FIELDS } from '../lib/google-cloud.mjs';
import { readOptions } from '../lib/options.mjs';

const GOOD = { project: 'acme-ai-prod', location: 'eu', provider: 'projects/123456789012/locations/global/workloadIdentityPools/github-pool/providers/github-acme' };
const BASE = { agent: 'gemini', agentVersion: '0.73.0', auth: 'google-cloud', agentEnvironment: 'agent-session', models: { small: 'm-s', medium: 'm-m', large: 'm-l' }, googleCloud: GOOD };
const VERSION = { codex: '', opencode: '1.0.0', gemini: '0.73.0', aider: '0.86.2' };
const google = (over) => ({ ...BASE, googleCloud: { ...GOOD, ...over } });
/** JSON has no `undefined`: drop such keys, as a config file would. */
const configOf = (opts) => { const c = starterConfig({ repo: 'acme/demo', deploy: 'none' }); return JSON.parse(JSON.stringify({ ...c, adapters: { ...c.adapters, sessions: 'agent-cli' }, adapterOptions: { ...c.adapterOptions, 'sessions-agent-cli': opts } })); };
const thrown = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
/** The message(s) of each gate; null = accepted. */
function gates(opts) {
  const config = configOf(opts);
  const findings = checkSessionsAgentCli({ config });
  const errors = findings.filter((f) => f.level === 'error');
  return { adapter: thrown(() => readOptions({ config })), schema: thrown(() => parseProjectConfig(config)), doctor: errors.length ? JSON.stringify(errors) : null, warnings: findings.filter((f) => f.level === 'warn').map((f) => f.id) };
}
const accepted = (opts, name) => { const g = gates(opts); assert.deepEqual([g.adapter, g.schema, g.doctor], [null, null, null], name); return g; };
const refused = (opts, name) => { const g = gates(opts); for (const k of ['adapter', 'schema', 'doctor']) assert.notEqual(g[k], null, `${name}: accepted by ${k}`); return g; };

describe('auth google-cloud: the adapter, the schema and doctor agree', () => {
  test('valid settings pass all three; doctor always says the way is untested, `global` adds the EU warning', () => {
    for (const location of ['eu', 'us', 'europe-west4', 'us-central1', 'northamerica-northeast1']) assert.deepEqual(accepted(google({ location }), location).warnings, ['sessions-agent-cli-experimental', 'sessions-agent-cli-google-untested'], location);
    accepted(google({ serviceAccount: 'teamwain-ai@acme-ai-prod.iam.gserviceaccount.com' }), 'service account');
    assert.deepEqual(accepted(google({ location: 'global' }), 'global').warnings, ['sessions-agent-cli-experimental', 'sessions-agent-cli-google-location', 'sessions-agent-cli-google-untested']);
    const o = readOptions({ config: configOf(BASE) });
    assert.deepEqual([o.auth, o.apiKeyEnv, o.googleCloud], ['google-cloud', '', GOOD]);
  });
  const BAD = {
    project: [undefined, '', 'Acme-Prod', 'short', '1abcdef', 'acme-prod-', `a${'b'.repeat(30)}`, 'acme prod', 'acme-prod\n', 7, null],
    location: [undefined, '', 'EU', 'europe', 'europe-west', 'eu;id', 'https://eu', 'eu\n', 7, null],
    provider: [undefined, '', 'github-pool', GOOD.provider.replace('123456789012', 'acme-ai-prod'), GOOD.provider.replace('locations/global', 'locations/eu'), `https://iam.googleapis.com/${GOOD.provider}`, `${GOOD.provider}/x`, GOOD.provider.replace('github-pool', 'gcp-pool'), `${GOOD.provider}\n`, 7, null],
    serviceAccount: ['', 'someone@example.com', 'teamwain-ai@acme-ai-prod.iam.gserviceaccount.com.example.com', '123-compute@developer.gserviceaccount.com', 7, null],
  };
  for (const [field, values] of Object.entries(BAD)) {
    test(`${field}: every wrong value is refused by all three`, () => { for (const v of values) refused(google({ [field]: v }), `${field}=${JSON.stringify(v)}`); });
  }
  test('the section is missing, is not an object or has an unknown field: refused by all three', () => {
    for (const googleCloud of [undefined, null, 'x', [], {}, { ...GOOD, region: 'eu' }]) refused({ ...BASE, googleCloud }, JSON.stringify(googleCloud));
  });
  test('only gemini: every other agent is refused by all three', () => {
    for (const agent of AGENT_NAMES.filter((a) => a !== 'gemini')) refused({ ...BASE, agent, agentVersion: VERSION[agent] }, agent);
  });
  test('a key variable and an address do not belong here: refused by all three', () => {
    for (const apiKeyEnv of ['GEMINI_API_KEY', '']) refused({ ...BASE, apiKeyEnv }, `apiKeyEnv=${apiKeyEnv}`);
    refused({ ...BASE, endpoint: 'https://host.example/v1' }, 'endpoint');
  });
  test('`googleCloud` with any other auth is refused by all three', () => {
    for (const auth of [undefined, 'api-key']) refused({ ...BASE, auth }, String(auth));
    refused({ ...BASE, agent: 'codex', agentVersion: '', auth: 'home', agentHome: '/var/lib/a' }, 'home');
    refused({ ...BASE, agent: 'aider', agentVersion: '0.86.2', auth: 'endpoint', endpoint: 'https://host.example/v1' }, 'endpoint');
  });
  test('a secret pasted instead of a value is in no message', () => {
    const secrets = [['AI', 'za'].join('') + 'SyntheticKey0123456789abcdefghijklm', ['gh', 'p'].join('') + '_SYNTHETIC0123456789abcdefgh', JSON.stringify({ type: 'service_account', marker: 'SyntheticMarker' })];
    for (const secret of secrets) for (const opts of [...Object.keys(GOOGLE_CLOUD_FIELDS).map((f) => google({ [f]: secret })), { ...BASE, googleCloud: secret }, { ...BASE, apiKeyEnv: secret }, { ...google({ provider: secret }), auth: 'api-key' }]) {
      const g = refused(opts, 'secret');
      for (const k of ['adapter', 'schema', 'doctor']) assert.ok(!/Synthetic|SYNTHETIC/.test(g[k]), k);
    }
  });
  test('one source: the patterns, the required fields and the auth modes of the schema are those of the adapter', () => {
    const p = loadSchema().properties.adapterOptions.properties['sessions-agent-cli'].properties;
    assert.deepEqual(p.auth.enum, AUTH_MODES);
    assert.deepEqual(Object.keys(p.googleCloud.properties), Object.keys(GOOGLE_CLOUD_FIELDS));
    for (const [k, f] of Object.entries(GOOGLE_CLOUD_FIELDS)) assert.equal(new RegExp(p.googleCloud.properties[k].pattern).source, f.re.source, k);
    assert.deepEqual(p.googleCloud.required, Object.keys(GOOGLE_CLOUD_FIELDS).filter((k) => GOOGLE_CLOUD_FIELDS[k].required));
  });
});

describe('auth google-cloud: a session starts like with any other login', () => {
  test('the same file, the same inputs; the settings of Google are not among them', async () => {
    const calls = [];
    const a = createSessionsAgentCli({ config: configOf(BASE), env: { AGENT_DISPATCH_TOKEN: ['github', 'pat', 'A'.repeat(60)].join('_') }, fetchImpl: async (url, init) => { calls.push([url, JSON.parse(init.body)]); return new Response(null, { status: 204 }); } });
    const r = await a.fire({ routine: 'implementator', payload: '#7' });
    assert.equal(r.fired, true, r.error);
    assert.deepEqual(calls, [['https://api.github.com/repos/acme/demo/actions/workflows/agent-session.yml/dispatches', { ref: 'main', inputs: { issue: '7', role: 'implementator', tier: 'medium', kod: '' } }]]);
  });
});

describe('the other auth modes are unchanged', () => {
  const OLD = [
    ['api-key', { agent: 'aider', agentVersion: '0.86.2', apiKeyEnv: 'ANTHROPIC_API_KEY' }, 'ANTHROPIC_API_KEY'],
    ['api-key', { agent: 'gemini', agentVersion: '0.73.0' }, 'GEMINI_API_KEY'],
    ['home', { agent: 'codex', agentHome: '/var/lib/a' }, 'OPENAI_API_KEY'],
    ['endpoint', { agent: 'aider', agentVersion: '0.86.2', endpoint: 'https://openrouter.ai/api/v1' }, 'OPENAI_API_KEY'],
  ];
  test('they still pass all three with the same key variable and carry no `googleCloud`', () => {
    for (const [auth, opts, keyEnv] of OLD) {
      const full = { ...opts, auth, agentEnvironment: 'agent-session', models: BASE.models };
      assert.ok(!accepted(full, auth).warnings.some((id) => id.includes('google')), auth);
      const o = readOptions({ config: configOf(full) });
      assert.deepEqual([o.auth, o.apiKeyEnv, 'googleCloud' in o], [auth, keyEnv, false]);
    }
  });
  test('an unknown auth keeps its own message of the schema', () => assert.match(gates({ ...BASE, auth: 'oidc', googleCloud: undefined }).schema, /auth: expected one of/));
});
