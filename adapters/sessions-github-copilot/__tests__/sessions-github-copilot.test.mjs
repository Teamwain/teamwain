// T5a: sessions-github-copilot. No network: every HTTP call goes through an injected fake fetch; credentials are synthetic and assembled at run time.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSessionsAdapter, probeSessionsAdapter } from '#core/adapters/contract.mjs';
import { TIERS } from '#core/dispatch/model-tier.mjs';
import { createSessionsGithubCopilot, create } from '../index.mjs';
import { TIERS as ADAPTER_TIERS } from '../lib/constants.mjs';
import { agentsSection } from '../lib/instructions.mjs';
import { redact, retrySeconds } from '../lib/fire.mjs';
import { readOptions } from '../lib/options.mjs';

const GH = ['gh', 'p'].join('') + '_SYNTHETIC0123456789abcdefgh';
const KOD = '0123456789abcdef0123456789abcdef';
const NOW = new Date('2026-12-10T10:00:00Z');
const root = mkdtempSync(join(tmpdir(), 'copilot-'));
mkdirSync(join(root, '.claude', 'routines'), { recursive: true });
writeFileSync(join(root, '.claude', 'routines', 'implementator.md'), '# Role implementator\nPostupuj podle pravidel.\n');
const cfg = (opts = {}) => ({ project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-github-copilot': { roleTiers: { implementator: 'large' }, models: { large: 'model-large' }, ...opts } } });
const env = { COPILOT_ASSIGN_TOKEN: GH };
const gql = (nodes) => ({ status: 200, json: async () => ({ data: { repository: { suggestedActors: { nodes } } } }), headers: new Map() });
/** Fake fetch: GraphQL → `graphql` answer, REST assignees → `assign` answer. */
const fake = ({ assign = { status: 201 }, graphql = gql([{ login: 'copilot-swe-agent' }]) } = {}) => {
  const seen = [];
  const f = async (url, init) => { seen.push({ url, init, body: JSON.parse(init.body) }); const a = url.endsWith('/graphql') ? graphql : assign; return { status: a.status, json: a.json ?? (async () => ({})), headers: new Map(Object.entries(a.headers ?? {})) }; };
  f.seen = seen; f.assigns = () => seen.filter((s) => !s.url.endsWith('/graphql'));
  return f;
};
const mk = (fetchImpl, opts, e = env) => createSessionsGithubCopilot({ config: cfg(opts), env: e, fetchImpl, clock: () => NOW, root });
const fire = (a, payload = '#7', routine = 'implementator') => a.fire({ routine, payload });

describe('contract', () => {
  test('passes the adapter and probe contract; the probe uses neither network nor environment', async () => {
    const a = createSessionsGithubCopilot({ config: cfg(), env: new Proxy({}, { get() { throw new Error('env read in a probe'); } }), fetchImpl: () => { throw new Error('network in a probe'); } });
    assertSessionsAdapter(a, 'github-copilot');
    await probeSessionsAdapter(a);
    assert.equal(create(cfg()).name, 'github-copilot');
  });
  test('tiers equal the dispatcher tiers', () => assert.deepEqual(ADAPTER_TIERS, [...TIERS]));
  test('payload: only #N is accepted; a reviewer code is refused (no request)', async () => {
    const f = fake();
    for (const p of ['7', '#0', 'run: x', `#7 kod:${KOD}`, null, undefined]) assert.equal((await mk(f).fire({ routine: 'implementator', payload: p })).fired, false, String(p));
    assert.equal(f.seen.length, 0);
  });
});

describe('fire', () => {
  test('201 → fired, outcome ceka; the request carries the assignee, agent_assignment, model of the tier, and the role template + output contract', async () => {
    const f = fake();
    const r = await fire(mk(f));
    assert.deepEqual(r, { fired: true, started: true, http: 201, outcome: 'ceka' });
    const [a] = f.assigns();
    assert.equal(a.url, 'https://api.github.com/repos/acme/app/issues/7/assignees');
    assert.deepEqual(a.body.assignees, ['copilot-swe-agent[bot]']);
    const ag = a.body.agent_assignment;
    assert.equal(ag.target_repo, 'acme/app'); assert.equal(ag.base_branch, 'main'); assert.equal(ag.model, 'model-large');
    assert.match(ag.custom_instructions, /# Role implementator/);
    assert.match(ag.custom_instructions, /Refs #7/);
    assert.match(ag.custom_instructions, /## REPORT pro Chat.*do těla PR/s);
    assert.equal(a.init.headers.Authorization, `Bearer ${GH}`);
    assert.equal(JSON.stringify(a.body).includes(GH), false);
  });
  test('an empty model map = Copilot default (empty model), default tier medium', async () => {
    const f = fake();
    await fire(mk(f, { models: {}, roleTiers: {} }));
    assert.equal(f.assigns()[0].body.agent_assignment.model, '');
  });
  test('Copilot not enabled (GraphQL) → chyba, no assignment; an unreadable GraphQL answer does not block', async () => {
    const f = fake({ graphql: gql([{ login: 'someone' }]) });
    const r = await fire(mk(f));
    assert.equal(r.fired, false); assert.equal(r.outcome, 'chyba'); assert.equal(f.assigns().length, 0);
    const g = fake({ graphql: { status: 502 } });
    assert.equal((await fire(mk(g))).fired, true);
  });
  test('result classes equal the other adapters: 4xx chyba, 5xx nezname, 429 retryAfterTs, network nezname', async () => {
    assert.equal((await fire(mk(fake({ assign: { status: 422, json: async () => ({ message: 'nope' }) } })))).outcome, 'chyba');
    assert.equal((await fire(mk(fake({ assign: { status: 500 } })))).outcome, 'nezname');
    const r = await fire(mk(fake({ assign: { status: 429, headers: { 'retry-after': '600' } } })));
    assert.equal(r.retryAfterTs, new Date(NOW.getTime() + 600000).toISOString());
    const boom = async () => { throw Object.assign(new Error(`connect ${GH}`), { name: 'FetchError' }); };
    const n = await fire(mk(boom));
    assert.equal(n.outcome, 'nezname'); assert.equal(JSON.stringify(n).includes('SYNTHETIC'), false);
  });
  test('never throws: missing token / bad token / bad role / missing instructions / bad options', async () => {
    const f = fake();
    for (const r of [await fire(mk(f, {}, {})), await fire(mk(f, {}, { COPILOT_ASSIGN_TOKEN: 'short' })), await fire(mk(f), '#7', 'Bad Role'), await fire(mk(f), '#7', 'recenzent-a'), await fire(mk(f, { roleTiers: { x: 'huge' } }))]) { assert.equal(r.fired, false); assert.ok(r.error); }
    assert.equal(f.seen.length, 0);
  });
  test('instructions fall back to the AGENTS.md section of the role', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'copilot-agents-'));
    writeFileSync(join(dir, 'AGENTS.md'), 'úvod\n<!-- zdroj: routine/opravar.md -->\nPravidla opraváře\n<!-- zdroj: routine/jiny.md -->\njiné\n');
    const f = fake();
    await createSessionsGithubCopilot({ config: cfg(), env, fetchImpl: f, root: dir }).fire({ routine: 'opravar', payload: '#3' });
    const ins = f.assigns()[0].body.agent_assignment.custom_instructions;
    assert.match(ins, /Pravidla opraváře/); assert.doesNotMatch(ins, /jiné/);
    assert.equal(agentsSection('x', 'opravar'), null);
  });
});

describe('helpers', () => {
  test('options: defaults and refusals (a token value instead of a name is refused, not echoed)', () => {
    const o = readOptions({ config: cfg() });
    assert.equal(o.assignTokenEnv, 'COPILOT_ASSIGN_TOKEN'); assert.equal(o.tierOf('x'), 'medium');
    assert.throws(() => readOptions({ config: cfg({ assignTokenEnv: GH }) }), (e) => !e.message.includes('SYNTHETIC'));
  });
  test('redact + retrySeconds', () => {
    assert.equal(redact(`a ${GH}`).includes('SYNTHETIC'), false);
    assert.equal(retrySeconds({ status: 403, headers: new Map([['x-ratelimit-remaining', '0']]) }, NOW.getTime()), 3600);
    assert.equal(retrySeconds({ status: 404, headers: new Map() }, 0), null);
  });
});
