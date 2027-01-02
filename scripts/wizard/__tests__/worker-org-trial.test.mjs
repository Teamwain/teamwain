// T288 (#1653): ORG_PROJECTS = "trial": the projects of a company only for the companies of a list and only for their own people. Everybody else must get what they get with `off`, so most tests compare the two. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { KNOWN_MS, orgOn, orgTrial, targetOf, trialCompanies, TRIAL_MS } from '../../../worker/src/org.mjs';
import { GitHubError } from '../../../worker/src/github.mjs';
import { setup as deskOf, signInDesk } from './desk-harness.mjs';
import { captureConsole, harness, LOGIN, signIn, USER_ID } from './worker-harness.mjs';

const FIRM = 'Pekarna-Novak', OTHER = 'Jina-Firma';
const firm = (login, id) => ({ login, id, type: 'Organization' });
const app = (account, over = {}) => ({ id: account.id, suspended_at: null, account, permissions: { repository_creation: 'write' }, ...over });
const IN = [app(firm(FIRM, 900))], TRIAL = { ORG_PROJECTS: 'trial', ORG_PROJECTS_ONLY: `cvicna, ${FIRM.toUpperCase()}` };
const ANSWERS = { aiMode: 'chat-task' };

async function person(mine, env, more = {}) {
  const gh = { company: () => ({}), accounts: { [FIRM.toLowerCase()]: firm(FIRM, 900), [OTHER.toLowerCase()]: firm(OTHER, 901) }, permissions: {}, generate: () => [201, { id: 5 }], ...(mine && { mine }), ...more.gh };
  const h = harness({ gh, env: { HANDOVER: 'on', ...env }, now: more.now }), { token } = await signIn(h);
  h.github.calls.length = 0;
  const ask = async (method, path, body, as = token) => { const r = await h.req(method, path, { token: as, body }); return { status: r.status, text: await r.text() }; };
  return { h, ask, calls: h.github.calls };
}
/** Every request that names a project of a company. */
const requests = (company) => { const at = `/api/projects/${encodeURIComponent(`${company}/shop`)}`, repo = `${company}/shop`; return [['GET', `${at}/lookup`], ['GET', `${at}/progress`], ['POST', `${at}/handover`, {}], ['POST', '/api/projects', { repo, answers: ANSWERS }], ['POST', '/api/make', { repo }], ['GET', '/api/me'], ['GET', '/api/mine']]; };
const answers = async (p, company, as) => { const out = []; for (const [method, path, body] of requests(company)) out.push([method, path, await p.ask(method, path, body, as)]); return out; };

describe('who gets what they get with `off`', () => {
  const same = async (company, mine, env = TRIAL) => {
    const off = await answers(await person(mine, { ORG_PROJECTS: 'off' }), company), p = await person(mine, env), got = await answers(p, company);
    assert.deepEqual(got, off);
    assert.ok(off.slice(0, 5).every(([, , r]) => r.status === 400 && r.text === '{"error":"repo"}'), 'refused before anything is done');
    assert.ok(p.calls.every((c) => c.method === 'GET' && !c.url.includes('/repos/')), 'nothing is written and no project is read');
  };
  test('a company that is not on the list, also for its own owner', () => same(OTHER, [app(firm(OTHER, 901))]));
  test('a company on the list, asked about by a stranger: also by hand they do not learn that it is there', () => same(FIRM, []));
  test('a person of two companies: the one that is not on the list stays closed', async () => {
    const p = await person([...IN, app(firm(OTHER, 901))], TRIAL);
    for (const [method, path, body] of requests(OTHER).slice(0, 5)) assert.equal((await p.ask(method, path, body)).text, '{"error":"repo"}', path);
  });
  test('our app is suspended there, the account of a person has the name, or the list is empty: nobody', async () => {
    await same(FIRM, [app(firm(FIRM, 900), { suspended_at: '2026-12-01T00:00:00Z' })]);
    await same(FIRM, [app({ login: FIRM, id: 7, type: 'User' })]);
    for (const ORG_PROJECTS_ONLY of [undefined, '', ' , ']) await same(FIRM, IN, { ORG_PROJECTS: 'trial', ORG_PROJECTS_ONLY });
  });
  test('any other word than `trial` or `on` opens nothing, whatever the list says', async () => {
    for (const ORG_PROJECTS of [undefined, '', 'off', 'TRIAL', 'trial ', 'true', 'ON']) { assert.ok(!orgOn({ ORG_PROJECTS }) && !orgTrial({ ORG_PROJECTS })); await same(FIRM, IN, { ...TRIAL, ORG_PROJECTS }); }
  });
  test('nobody signed in, or a made-up sign-in: the same as with `off`, and GitHub is not asked', async () => {
    for (const as of [undefined, 'made.up']) {
      const none = async (env) => { const p = await person(IN, env), got = []; for (const [method, path, body] of requests(FIRM)) { const r = await p.h.req(method, path, { token: as, body }); got.push([r.status, await r.text()]); } assert.deepEqual(p.calls, []); return got; };
      const got = await none(TRIAL); assert.deepEqual(got, await none({ ORG_PROJECTS: 'off' })); assert.ok(got.every(([s]) => s === 401));
    }
  });
  test('GitHub does not answer: closed, and the log has a fixed word without a name', async () => {
    const { lines } = await captureConsole(() => same(FIRM, undefined));
    const said = lines.filter((l) => l.includes('trial-unknown')); assert.ok(said.length > 0); assert.ok(!lines.some((l) => new RegExp(`${FIRM}|cvicna`, 'i').test(l)));
  });
  test('GitHub hangs: nobody waits longer than TRIAL_MS, and it is a no', async (t) => {
    const limits = []; t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return AbortSignal.abort(new DOMException('late', 'TimeoutError')); });
    const fetch = async (_url, init) => { init.signal.throwIfAborted(); return new Response('{}'); }, said = [];
    const got = await trialCompanies({ env: TRIAL, fetch, people: new Map(), now: () => 0, session: { sid: 's', token: 'x' }, log: (word) => said.push(word) });
    assert.deepEqual([got.size, limits, said], [0, [TRIAL_MS], ['trial-unknown']]);
  });
  test('a stranger makes our server ask GitHub the same about a company on the list and about any other one', async () => {
    const asked = async (company) => { const p = await person([], TRIAL); await p.ask(...requests(company)[0]); return p.calls.map((c) => c.url); };
    assert.deepEqual(await asked(FIRM), await asked(OTHER)); assert.equal((await asked(FIRM)).length, 1);
  });
});

describe('a person of a company on the list', () => {
  test('gets the same as with `on`; the page learns only that there is one', async () => {
    const on = await answers(await person(IN, { ORG_PROJECTS: 'on' }), FIRM), got = await answers(await person(IN, TRIAL), FIRM), me = 5;
    assert.deepEqual(got.filter((_, i) => i !== me), on.filter((_, i) => i !== me));
    assert.ok(got.slice(0, 5).every(([, , r]) => r.status !== 400), JSON.stringify(got));
    assert.deepEqual(JSON.parse(got[me][2].text), { login: LOGIN, uid: USER_ID, companies: true }); assert.deepEqual(JSON.parse(on[me][2].text), { login: LOGIN, uid: USER_ID });
    assert.ok(!JSON.stringify(got).toLowerCase().includes('cvicna'), 'the list is in no answer');
  });
  test('CH66: a company of the list without our app, for a person of another company of the list: the same as with `on`, so the first installation can be tried', async () => {
    const both = { ...TRIAL, ORG_PROJECTS_ONLY: `${FIRM},${OTHER}` }, strip = (all) => all.filter((_, i) => i !== 5); // /api/me says `companies` only in the trial
    const got = await answers(await person(IN, both), OTHER); assert.deepEqual(strip(got), strip(await answers(await person(IN, { ORG_PROJECTS: 'on' }), OTHER))); assert.notEqual(got[0][2].status, 400);
    const off = await answers(await person([], { ORG_PROJECTS: 'off' }), OTHER); assert.deepEqual(await answers(await person([], both), OTHER), off, 'a person of none of them: closed');
    assert.equal((await (await person(IN, TRIAL)).ask(...requests(OTHER)[0])).text, '{"error":"repo"}', 'not on the list: closed');
  });
  test('the rights are still proven at GitHub for the one project', async () => {
    const p = await person(IN, TRIAL, { gh: { admin: false } });
    for (const [method, path, body] of requests(FIRM).slice(0, 4)) assert.equal((await p.ask(method, path, body)).status, 403, path);
  });
  test('a yes is remembered for a minute, then GitHub is asked again; a no is asked again at once', async () => {
    let t = Date.parse('2026-12-29T12:00:00Z'); const mine = [...IN], p = await person(mine, TRIAL, { now: () => t }), look = async () => (await p.ask(...requests(FIRM)[0])).status;
    assert.equal(await look(), 200); mine.length = 0; t += KNOWN_MS - 1; assert.equal(await look(), 200); t += 1; assert.equal(await look(), 400);
    mine.push(...IN); assert.equal(await look(), 200);
  });
  test('GitHub stops answering a person who has had a yes: they are told so, not that the project is wrong', async () => {
    for (const status of [503, 401]) {
      const ctx = { env: TRIAL, people: new Map([['trial//s', { said: new Set([FIRM.toLowerCase()]), at: 0 }]]), now: () => KNOWN_MS, session: { sid: 's', token: 'x', login: 'jana' }, log: () => {}, fetch: async () => new Response('{}', { status }) };
      await assert.rejects(targetOf(ctx, encodeURIComponent(`${FIRM}/shop`)), (e) => e instanceof GitHubError && e.status === status);
      await assert.rejects(targetOf({ ...ctx, fetch: async () => { throw new DOMException('late', 'TimeoutError'); } }, encodeURIComponent(`${FIRM}/shop`)), (e) => e instanceof GitHubError && e.status !== 401, 'too late is an answer of GitHub that did not come, not our fault');
      assert.equal(await targetOf({ ...ctx, people: new Map() }, encodeURIComponent(`${FIRM}/shop`)), null, 'everybody else: as with `off`');
    }
  });
  test('the same moment on the page: /api/me still says who is signed in, only without the companies', async () => {
    let t = Date.parse('2026-12-29T12:00:00Z'); const mine = [...IN], p = await person(mine, TRIAL, { now: () => t }); assert.ok(JSON.parse((await p.ask('GET', '/api/me')).text).companies);
    t += KNOWN_MS; mine.length = 0; mine.push(new Proxy({}, { get() { throw new TypeError('no answer'); } }));
    const r = await p.ask('GET', '/api/me'); assert.deepEqual([r.status, JSON.parse(r.text)], [200, { login: LOGIN, uid: USER_ID }]);
  });
  test('the memory of one person never opens the company to another one', async () => {
    const p = await person(IN, TRIAL); assert.equal((await p.ask(...requests(FIRM)[0])).status, 200);
    const second = await signIn(p.h), before = p.calls.length; await p.ask(...requests(FIRM)[0], undefined, second.token);
    assert.ok(p.calls.slice(before).some((c) => c.url.includes('/user/installations')), 'asked again for the other sign-in');
  });
  test('a sign-in of the project overview is not told about the companies, and GitHub is not asked', async () => {
    const h = deskOf({ mine: IN }, { ...TRIAL, DESK: 'on' }), { token } = await signInDesk(h); h.github.calls.length = 0;
    const r = await h.req('GET', '/api/me', { token }); assert.equal(r.status, 200); assert.ok(!('companies' in await r.json())); assert.deepEqual(h.github.calls, []);
  });
  test('without an invitation nothing is said about the company', async () => {
    const env = { ...TRIAL, INVITES: 'on', INVITES_DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) } }, p = await person(IN, env), r = await p.ask('GET', '/api/me');
    assert.ok(!r.text.includes('companies'), r.text);
  });
});
