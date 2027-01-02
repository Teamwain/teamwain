// T28c (#467): the contract of the backend (wizard/js/api.js) — paths, methods, the Bearer header, the session without a cookie; the fake backend has the same shapes; the OAuth fragment is removed first; the pages workflow is least-privilege.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parse } from 'yaml';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { siteFiles } from '../stage.mjs';
import { wiz, mutant, source, ROOT } from './helpers.mjs';
import { unpinned } from '../../workflows/__tests__/actions-pinned.test.mjs';

const A = wiz('api');
/** A fetch that records the calls and answers from a table. */
function fakeFetch(table) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const hit = table[`${init.method} ${new URL(url, 'https://b.example').pathname}`];
    if (!hit) return { ok: false, status: 404, json: async () => ({}) };
    const [status, body] = hit;
    return { ok: status < 400, status, json: async () => body };
  };
  return { f, calls };
}
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

describe('the real client follows the contract', () => {
  test('session: the code is exchanged for a token, kept in the storage, and sent as Authorization: Bearer; no cookie is sent', async () => {
    const { f, calls } = fakeFetch({ 'POST /api/session': [200, { token: 'tok-1' }], 'GET /api/me': [200, { login: 'jana' }] });
    const st = memory();
    const api = A.createApi({ base: 'https://b.example', fetch: f, storage: st });
    assert.equal(api.hasSession(), false);
    await api.exchangeCode('abc');
    assert.deepEqual(JSON.parse(calls[0].init.body), { code: 'abc' });
    assert.equal(calls[0].init.headers.Authorization, undefined, 'no token yet');
    assert.deepEqual(await api.me(), { login: 'jana' });
    assert.equal(calls[1].init.headers.Authorization, 'Bearer tok-1');
    for (const c of calls) assert.equal(c.init.credentials, 'omit');
    assert.equal(st.m.get(A.SESSION_KEY), 'tok-1');
    assert.equal(A.createApi({ base: 'https://b.example', fetch: f, storage: st }).hasSession(), true, 'a reload of the tab keeps the session');
  });
  test('401 on /me = signed out: the token is forgotten; another error is thrown', async () => {
    const st = memory(); st.setItem(A.SESSION_KEY, 'old');
    const api = A.createApi({ fetch: fakeFetch({ 'GET /api/me': [401, {}] }).f, storage: st });
    assert.equal(await api.me(), null);
    assert.equal(api.hasSession(), false); assert.equal(st.m.has(A.SESSION_KEY), false);
    await assert.rejects(A.createApi({ fetch: fakeFetch({ 'GET /api/me': [500, {}] }).f }).me(), (e) => e.status === 500);
  });
  test('every call: the method, the path and the body of the contract; no call carries a starting code', async () => {
    const t = { 'GET /api/projects/shop/lookup': [200, { exists: true, fromTemplate: true, appInstalled: false, installUrl: 'https://github.com/apps/x' }], 'POST /api/projects': [200, { url: 'https://github.com/jana/shop/issues/1' }], 'GET /api/projects/shop/progress': [200, { steps: [], pulpitUrl: '' }] };
    const { f, calls } = fakeFetch(t);
    const st = memory(); st.setItem(A.SESSION_KEY, 'tok-2');
    const api = A.createApi({ base: 'https://b.example/', fetch: f, storage: st });
    assert.equal((await api.lookup('shop')).exists, true);
    await api.createProject('shop', { projectLanguage: 'cs' });
    assert.equal(api.putSecret, undefined, 'T78a: the Worker takes no starting code');
    await api.progress('shop');
    assert.deepEqual(calls.map((c) => `${c.init.method} ${new URL(c.url).pathname}`), Object.keys(t));
    assert.deepEqual(JSON.parse(calls[1].init.body), { repo: 'shop', answers: { projectLanguage: 'cs' } });
    for (const c of calls) { assert.ok(c.url.startsWith('https://b.example/api/')); assert.equal(c.init.headers.Authorization, 'Bearer tok-2'); }
    assert.equal(st.m.size, 1, 'the only thing stored is the session token');
  });
  test('a repository name is encoded in the path; the login is a navigation to /api/login', async () => {
    const { f, calls } = fakeFetch({});
    const api = A.createApi({ base: 'https://b.example', fetch: f });
    await api.lookup('a/b?c').catch(() => {});
    assert.equal(new URL(calls[0].url).pathname, '/api/projects/a%2Fb%3Fc/lookup');
    assert.equal(api.loginUrl(), 'https://b.example/api/login');
  });
  test('mutation: without the Bearer header the contract test notices', async () => {
    const bad = mutant('api', "if (token) headers.Authorization = 'Bearer ' + token;", '');
    const { f, calls } = fakeFetch({ 'GET /api/me': [200, { login: 'x' }] });
    const st = memory(); st.setItem(A.SESSION_KEY, 'tok');
    await bad.createApi({ fetch: f, storage: st }).me();
    assert.equal(calls[0].init.headers.Authorization, undefined);
  });
  test('mutation: with cookies on (credentials not omitted) the session would no longer be "without a cookie"', async () => {
    const bad = mutant('api', "credentials: 'omit'", "credentials: 'include'");
    const { f, calls } = fakeFetch({ 'GET /api/me': [200, { login: 'x' }] });
    await bad.createApi({ fetch: f }).me();
    assert.equal(calls[0].init.credentials, 'include');
  });
});

describe('T92v: the sign-out and a silent server', () => {
  test('it waits 5 s, not the limit of the other calls, and then goes on as after an answer', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const st = memory(); st.setItem(A.SESSION_KEY, 'tok-1');
    const silent = (url, init) => new Promise((ok, no) => { init.signal.addEventListener('abort', () => no(new Error('aborted'))); });
    const api = A.createApi({ base: 'https://b.example', fetch: silent, storage: st });
    let url = null; const going = api.otherAccount().then((u) => { url = u; });
    t.mock.timers.tick(4999); await new Promise(setImmediate); assert.equal(url, null);
    t.mock.timers.tick(1); await new Promise(setImmediate); assert.equal(url, 'https://b.example/api/login?account=other');
    await going; assert.equal(api.hasSession(), false); assert.equal(st.m.has(A.SESSION_KEY), false);
  });
});

describe('the fake backend (?demo=1) has the same shapes', () => {
  test('T125: the walk by hand makes the project with one press, and nothing exists before it', async () => {
    const d = A.createDemoApi({ byHand: true }), before = await d.lookup('shop'); assert.deepEqual([before.exists, before.make], [false, 'now']);
    assert.deepEqual(await d.makeProject('shop'), { repo: 'shop' });
    const after = await d.lookup('shop'); assert.deepEqual([after.exists, after.appInstalled, after.scope, 'make' in after], [true, true, 'selected', false]);
  });
  test('lookup -> repository, then the app; the step `secret` stays pending; progress advances to the dashboard link', async () => {
    const d = A.createDemoApi({ lookupAfter: 2, stepEvery: 1 });
    assert.deepEqual(Object.keys(await d.lookup('shop')).sort(), ['appInstalled', 'exists', 'fromTemplate', 'installUrl', 'installationId', 'private', 'scope']);
    assert.equal((await d.lookup('shop')).exists, true);
    const last = await d.lookup('shop');
    assert.equal(last.appInstalled, true); assert.equal(last.scope, 'selected'); assert.equal(last.installationId, 99);
    assert.deepEqual(await d.me(), { login: 'demo-user' });
    assert.ok((await d.createProject('shop', {}, {})).url.startsWith('https://'));
    assert.equal((await d.progress('shop')).pulpitUrl, '' , 'the first poll: the software is not set up yet');
    for (let i = 0; i < 4; i++) await d.progress('shop');
    const noSecret = await d.progress('shop');
    assert.deepEqual(noSecret.steps.map((s) => s.id), A.STEP_IDS);
    assert.deepEqual(noSecret.steps.map((s) => s.state), ['done', 'done', 'done', 'pending'], 'T50b: the step `secret` stays pending while the rest finishes');
    assert.ok(noSecret.pulpitUrl.startsWith('https://'));
    assert.equal(d.putSecret, undefined, 'T78a: the fake has no such call either');
  });
});

describe('the fake backend scenarios of ?demo=1&scenario= (T43)', () => {
  test('all: the app first sees ALL repositories, later only the selected one; errors: the first checks fail; expired: 401', async () => {
    const all = A.createDemoApi({ lookupAfter: 2, scenario: 'all' });
    const scopes = [];
    for (let i = 0; i < 9; i++) scopes.push((await all.lookup('shop')).scope);
    assert.deepEqual(scopes.slice(0, 3), [null, null, 'all']); assert.equal(scopes[8], 'selected');
    const err = A.createDemoApi({ lookupAfter: 2, scenario: 'errors' });
    for (let i = 0; i < 3; i++) await assert.rejects(err.lookup('shop'), (e) => e.status === undefined);
    await assert.rejects(err.lookup('shop'), (e) => e.status === 502 && e.code === 'installation');
    assert.equal((await err.lookup('shop')).exists, true);
    await assert.rejects(A.createDemoApi({ scenario: 'expired' }).lookup('shop'), (e) => e.status === 401);
  });
});

describe('OAuth return and the page glue', () => {
  const app = source('js/app.js');
  test('the fragment with the code is removed from the address BEFORE the code is exchanged', () => {
    const take = /function takeCode\(\) \{[\s\S]*?\n  \}/.exec(app)[0];
    assert.match(take, /replaceState/);
    assert.ok(take.indexOf('replaceState') < take.indexOf('return m[1]'));
    assert.ok(app.indexOf('var code = takeCode();') < app.indexOf('api.exchangeCode(code)'));
    assert.ok(take.includes('/^#(?:code=([A-Za-z0-9._~-]{1,200})|signin=(denied|failed))$/'), 'a strict shape, nothing else is taken from the fragment');
  });
  test('T50b: the page keeps no secret (no code field, no putSecret call) and the demo mode never reaches a real backend', () => {
    assert.doesNotMatch(app, /putSecret|data-field="token"|routineUrl/);
    assert.match(app, /demo \? A\.createDemoApi/);
  });
  test('the answers go through buildAnswers only (the form fields); the backend refuses any other key, so there is no `idea` next to them', () => {
    assert.match(app, /answers = M\.buildAnswers\(Object\.assign\(\{\}, state, \{ build: Object\.assign\(\{\}, state\.build, \{ audience: DF\.audienceOf\(state\) \}\) \}\)\);/);
    assert.match(app, /api\.createProject\(M\.refOf\(state, name\), answers\)/);
    assert.doesNotMatch(app, /buildIdea|idea:/);
  });
  test('the block of the idea is read by the existing parser BEFORE anything is sent', () => {
    const finish = /function startInstall\(\) \{[\s\S]*?\n  \}/.exec(app)[0];
    assert.ok(finish.indexOf('advisor.parse(answers.advisor') > 0);
    assert.ok(finish.indexOf('if (!v.ok)') < finish.indexOf('watch(p) : send()'), 'sent only after the parser said yes');
    assert.equal(finish.split('api.createProject').length, 2); assert.match(finish, /var send = function \(\) \{[\s\S]*?api\.createProject/); assert.equal(finish.split('send()').length, 2, 'from one place');
  });
});

describe('workflow pages.yml', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/pages.yml'), 'utf8');
  const code = wf.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  test('triggers: a merge into main that touches the wizard, or by hand; never a pull request', () => {
    assert.match(code, /^on:\n {2}push:\n {4}branches: \[main\]\n {4}paths:\n/m);
    assert.match(code, /workflow_dispatch:/);
    assert.doesNotMatch(code, /pull_request|issue_comment|pull_request_target/);
  });
  test('T86m: a change of any file the site is made of starts it', () => {
    const paths = parse(wf).on.push.paths.map((p) => globToRegExp(p));
    const missed = siteFiles().map(([from]) => relative(ROOT, from).split(sep).join('/')).filter((f) => !paths.some((re) => re.test(f)));
    assert.deepEqual(missed, []);
  });
  test('least privilege: nothing by default, build reads only, deploy has pages + id-token only; actions pinned; no secret; the deploy is opt-in', () => {
    assert.match(code, /^permissions: \{\}$/m);
    assert.match(code, /build:[\s\S]*?permissions:\n {6}contents: read\n {4}steps:/);
    assert.match(code, /deploy:[\s\S]*?permissions:\n {6}pages: write\n {6}id-token: write\n/);
    assert.deepEqual(unpinned(wf), []);
    assert.doesNotMatch(code, /secrets\./);
    assert.match(code, /deploy:\n {4}needs: build\n {4}if: \$\{\{ vars\.WIZARD_PAGES == 'on' \}\}/);
    assert.match(code, /persist-credentials: false/);
    assert.match(code, /node scripts\/wizard\/stage\.mjs _site\/wizard/);
    assert.match(code, /concurrency:\n {2}group: pages-wizard\n {2}cancel-in-progress: false/);
  });
  test('T24i (#738): build and deploy are both gated by WIZARD_PAGES (off = no hosted minutes) and both run on a GitHub-hosted runner', () => {
    const gated = code.match(/^ {4}if: \$\{\{ vars\.WIZARD_PAGES == 'on' \}\}\n {4}runs-on: ubuntu-24\.04$/gm) ?? [];
    assert.equal(gated.length, 2);
    assert.equal((code.match(/^ {4}runs-on:/gm) ?? []).length, 2, 'no further job without the gate');
  });
});

describe('T69b2b: runnerToken', () => {
  test('the real client POSTs the repository to the registration-token path; an error carries the status', async () => {
    const { f, calls } = fakeFetch({ 'POST /api/runner/registration-token': [200, { token: 'T', expiresAt: '2026-12-19T15:30:00Z' }] });
    const api = A.createApi({ base: 'https://b.example', fetch: f });
    assert.deepEqual(await api.runnerToken('jana/shop'), { token: 'T', expiresAt: '2026-12-19T15:30:00Z' });
    assert.equal(calls[0].init.method, 'POST'); assert.equal(new URL(calls[0].url).pathname, '/api/runner/registration-token');
    assert.deepEqual(JSON.parse(calls[0].init.body), { repo: 'jana/shop' });
    assert.ok(!calls[0].url.includes('jana'), 'the repository is in the body, not in the URL');
    const off = A.createApi({ base: 'https://b.example', fetch: fakeFetch({}).f });
    await assert.rejects(off.runnerToken('jana/shop'), (e) => e.status === 404);
  });
  test('the fake backend answers with an obviously fake token and records the call', async () => {
    const d = A.createDemoApi({});
    const r = await d.runnerToken('demo-user/shop');
    assert.match(r.token, /^DEMO-/); assert.ok(!Number.isNaN(Date.parse(r.expiresAt)));
    assert.deepEqual(d.calls.at(-1), ['runnerToken', 'demo-user/shop']);
  });
});

test('a server that is silent ends in an error after the limit; a caller with a limit of its own keeps it; an answer in time stops the clock', async () => {
  const asked = [];
  const silent = (url, init) => { asked.push(init); return new Promise((ok, no) => { init.signal.addEventListener('abort', () => no(new Error('aborted'))); }); };
  const api = A.createApi({ base: 'https://b.example', fetch: silent, limitMs: 10 });
  for (const call of [() => api.progress('shop'), () => api.createProject('shop', {}), () => api.lookup('shop')]) await assert.rejects(call(), /aborted/);
  const own = new AbortController();
  const p = api.lookup('shop', own.signal);
  assert.equal(asked.at(-1).signal, own.signal);
  own.abort();
  await assert.rejects(p, /aborted/);
  let signal;
  const quick = A.createApi({ base: 'https://b.example', limitMs: 10, fetch: async (url, init) => { signal = init.signal; return new Response('{}', { status: 200 }); } });
  await quick.progress('shop');
  await new Promise((ok) => { setTimeout(ok, 30); });
  assert.equal(signal.aborted, false);
});
