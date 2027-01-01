// T28c (#467): the page and the backend cannot drift apart: wizard/js/api.js (the REAL client) runs against worker/src/app.mjs (the REAL router) with the fake GitHub of the Worker tests.
// Nothing here knows a route by heart: a change on either side that breaks the contract fails this file. No network (the harness injects a fake GitHub, and a fake KV).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseIssueForm } from '#core/setup/issue-form.mjs';
import { parseAdvisorResult } from '#core/profiles/advisor-result.mjs';
import { harness, ORIGIN, LOGIN, REPO_ID, USER_ID, setCookies, cookiePair, codeOf } from './worker-harness.mjs';
import { ROOT, wiz } from './helpers.mjs';

const A = wiz('api');
const M = wiz('model');
const R = wiz('render');
const BASE = 'https://api.example.test';
const catalog = () => JSON.parse(readFileSync(join(ROOT, 'locales', 'cs', 'wizard.json'), 'utf8'));

/** A `fetch` for the client that talks to the Worker in the same process; the browser adds `Origin` itself, so does this. */
function pageFetch(h) {
  const calls = [];
  const f = (url, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Origin', ORIGIN);
    headers.set('CF-Connecting-IP', '203.0.113.9');
    calls.push({ url: String(url), method: init.method, body: init.body });
    return h.app(new Request(url, { ...init, headers }), h.env);
  };
  return { f, calls };
}

/** What the browser does on the way back from GitHub: /api/login -> /api/callback -> `#code=…`; returns the one-time code. */
async function codeFromLogin(h) {
  const start = await h.req('GET', '/api/login');
  const state = new URL(start.headers.get('Location')).searchParams.get('state');
  const back = await h.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
  const code = codeOf(back);
  assert.ok(code, 'the callback hands over a one-time code in the fragment');
  return code;
}

async function signedClient(gh = {}) {
  const h = harness({ gh });
  const { f, calls } = pageFetch(h);
  const api = A.createApi({ base: BASE, fetch: f });
  assert.equal(await api.exchangeCode(await codeFromLogin(h)), true);
  return { h, api, calls };
}

const ready = (over = {}) => ({ ...M.initialState('cs'), solo: true, login: LOGIN, project: { name: 'shop', lookup: null, waiting: false }, build: { name: 'Obchod', kind: 'web', description: 'Svíčky', firstWin: 'První objednávka' }, ...over });

describe('the page (wizard/js/api.js) against the Worker (worker/src/app.mjs)', () => {
  test('T92v: "another account" ends the sign-in on the server too: the old token is refused and nothing about it stays there', async () => {
    const { h, api, calls } = await signedClient(); const before = [...h.kv.store.keys()]; assert.ok(before.some((k) => !k.startsWith('taken:')));
    assert.deepEqual(await api.me(), { login: LOGIN, uid: 1 });
    assert.equal(await api.otherAccount(), `${BASE}/api/login?account=other`); assert.equal(api.hasSession(), false);
    assert.equal(calls.filter((c) => c.url.endsWith('/api/logout')).length, 1); assert.deepEqual([...h.kv.store.keys()].filter((k) => before.includes(k) && !k.startsWith('taken:')), [], 'only the mark that the one-time code was used');
  });
  test('sign-in: the one-time code becomes a session; /me answers with the login; a second use of the code is refused', async () => {
    const h = harness();
    const { f } = pageFetch(h);
    const api = A.createApi({ base: BASE, fetch: f });
    const code = await codeFromLogin(h);
    assert.equal(api.hasSession(), false);
    await api.exchangeCode(code);
    assert.equal(api.hasSession(), true);
    assert.deepEqual(await api.me(), { login: LOGIN, uid: 1 });
    await assert.rejects(A.createApi({ base: BASE, fetch: f }).exchangeCode(code), (e) => e.status === 401, 'the code works once');
    assert.equal(await A.createApi({ base: BASE, fetch: f }).me(), null, 'no token = no login');
  });

  test('lookup: the shapes of the answer are the ones the page reads; the install address is the Worker\'s /api/install and it leads to GitHub with a state', async () => {
    const { h, api } = await signedClient({ installed: false });
    const look = await api.lookup('shop');
    assert.deepEqual(Object.keys(look).sort(), ['appInstalled', 'exists', 'fromTemplate', 'installUrl', 'installationId', 'private', 'scope']);
    assert.equal(look.exists, true); assert.equal(look.fromTemplate, true); assert.equal(look.appInstalled, false);
    const u = new URL(look.installUrl);
    assert.equal(u.origin + u.pathname, `${BASE}/api/install`);
    assert.equal(u.searchParams.get('target'), String(USER_ID)); assert.equal(u.searchParams.get('repo'), String(REPO_ID));
    assert.ok(M.safeUrl(look.installUrl), 'the page shows the link (https, a host with a dot)');
    const go = await h.req('GET', `${u.pathname}${u.search}`, { origin: null });
    assert.equal(go.status, 302);
    const to = new URL(go.headers.get('Location'));
    assert.equal(to.hostname, 'github.com'); assert.match(to.pathname, /^\/apps\/teamwain-wizard\/installations\/new/);
    assert.match(to.searchParams.get('state') ?? '', /^[A-Za-z0-9_-]{20,}$/, 'the state is passed on and comes back to the callback');
  });

  test('T43: a private repository the app cannot see yet = exists false, yet the page gets an install link WITHOUT a repository, and it leads to GitHub with the account only', async () => {
    const { h, api } = await signedClient({ exists: false });
    const look = await api.lookup('shop');
    assert.equal(look.exists, false); assert.equal(look.scope, null); assert.equal(look.installationId, null);
    const u = new URL(look.installUrl);
    assert.equal(u.origin + u.pathname, `${BASE}/api/install`);
    assert.equal(u.searchParams.get('target'), String(USER_ID)); assert.equal(u.searchParams.has('repo'), false);
    assert.ok(M.safeUrl(look.installUrl));
    const to = new URL((await h.req('GET', `${u.pathname}${u.search}`, { origin: null })).headers.get('Location'));
    assert.equal(to.hostname, 'github.com'); assert.equal(to.searchParams.has('repository_ids[]'), false);
    // the old way (T125: GitHub did not let our server make it): right after "Create the repository" the page shows step 2 with this link and the name to pick
    const html = R.render({ ...ready({ screen: 'project' }), project: { ...M.initialState('en').project, name: 'shop', lookup: look, waiting: true, byHand: true } }, JSON.parse(readFileSync(join(ROOT, 'locales', 'en', 'wizard.json'), 'utf8')), { loginUrl: '/api/login', templateOwner: 'o', templateName: 't' });
    assert.match(html, /data-action="open-install"/); assert.match(html, /Only select repositories[^<]*shop/);
  });

  test('T43, T125: the scope of the installation reaches the page: `all` lets a person through (a new account has nothing to pick) and the last page leads to the settings, `selected` says nothing', async () => {
    const cat = JSON.parse(readFileSync(join(ROOT, 'locales', 'en', 'wizard.json'), 'utf8'));
    const page = async (scope) => {
      const { api } = await signedClient({ scope });
      const look = await api.lookup('shop');
      return { look, html: R.render({ ...ready({ screen: 'project' }), project: { ...M.initialState('en').project, name: 'shop', lookup: look } }, cat, { loginUrl: '/api/login', templateOwner: 'o', templateName: 't' }) };
    };
    const wide = await page('all');
    assert.equal(wide.look.scope, 'all');
    assert.match(wide.html, /data-action="next"/); assert.doesNotMatch(wide.html, /settings\/installations/);
    const last = (look) => R.render({ ...ready({ screen: 'building' }), progress: { steps: ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }, project: { ...M.initialState('en').project, name: 'shop', lookup: look } }, cat, { loginUrl: '/api/login', templateOwner: 'o', templateName: 't' });
    assert.match(last(wide.look), /Only select repositories[^<]*shop[^<]*<a class="link" href="https:\/\/github\.com\/settings\/installations\/77"/); assert.doesNotMatch(last((await page('selected')).look), /settings\/installations/);
    const ok = await page('selected');
    assert.match(ok.html, /data-action="next"/); assert.doesNotMatch(ok.html, /settings\/installations/);
  });

  test('POST /api/projects: the answers of the page are accepted as they are; the idea is in the issue the installation reads (appName, firstWin)', async () => {
    const { h, api } = await signedClient();
    const answers = M.buildAnswers(ready());
    const r = await api.createProject('shop', answers);
    assert.match(r.url, /^https:\/\/github\.com\/alice\/shop\/issues\/1$/);
    const issue = h.github.calls.find((c) => c.method === 'POST' && c.url.endsWith('/issues'));
    const { errors, advisor, answers: parsed } = parseIssueForm(JSON.parse(issue.body).body);
    assert.deepEqual(errors, []);
    assert.equal(parsed.design, 'none');
    const res = parseAdvisorResult(advisor);
    assert.equal(res.ok, true);
    assert.equal(res.result.appName, 'Obchod'); assert.equal(res.result.firstWin, 'Svíčky — První objednávka', 'the description and the first success are ONE line of the first task'); assert.equal(res.result.why, '', 'the description never goes under the reason for the profile'); assert.equal(res.result.profile, 'web-pwa');
  });

  test('the backend refuses a key outside the form (the reason the old `idea` property is gone) and the client reports the code of the refusal', async () => {
    const { api, h } = await signedClient();
    const raw = await h.req('POST', '/api/projects', { token: (await signedToken(h)), body: { repo: 'shop', answers: M.buildAnswers(ready()), idea: { name: 'x' } } });
    assert.equal(raw.status, 400);
    assert.deepEqual(await raw.json(), { error: 'unknown-field' });
    await assert.rejects(api.createProject('shop', { notAField: 'x' }), (e) => e.status === 400 && e.code === 'answers.notAField');
  });

  test('an issue that is already open answers 409 `already-started`: the client exposes the code (the page then goes on to the progress)', async () => {
    const { api } = await signedClient({ issues: [{ title: '[teamwain:start] Install teamwain', user: { login: 'alice' } }] });
    await assert.rejects(api.createProject('shop', M.buildAnswers(ready())), (e) => e.status === 409 && e.code === 'already-started');
  });

  test('progress: ids and states of the Worker are the ones the page knows; a failed bootstrap is `failed` and the screen offers help', async () => {
    const waiting = await signedClient();
    const first = await waiting.api.progress('shop');
    assert.deepEqual(first.steps.map((s) => s.id), A.STEP_IDS);
    assert.deepEqual(first.steps.map((s) => s.state), ['done', 'pending', 'pending', 'pending']);
    assert.match(first.pulpitUrl, /^https:\/\/alice\.github\.io\//);
    const done = await (await signedClient({ issues: [{ title: '[teamwain:start] Install teamwain', user: { login: 'alice' } }], configExists: true, secretExists: true })).api.progress('shop');
    assert.ok(done.steps.every((s) => s.state === 'done'));
    const failed = await (await signedClient({ issues: [{ title: '[teamwain:start] Install teamwain', user: { login: 'alice' } }], run: { status: 'completed', conclusion: 'failure' } })).api.progress('shop');
    assert.equal(failed.steps.find((s) => s.id === 'install').state, 'failed');
    // what the page makes of it
    const html = (progress, extra = {}) => R.render({ ...ready({ screen: 'building', progress }), ...extra }, catalog(), { claudeUrl: '' });
    const bad = html(failed, { issueUrl: 'https://github.com/alice/shop/issues/1' });
    assert.match(bad, /class="card failure"/); assert.match(bad, /Požádat o pomoc/); assert.match(bad, /href="https:\/\/github\.com\/alice\/shop\/issues\/1"/);
    assert.doesNotMatch(html(first), /failure/);
    assert.doesNotMatch(html(first), /alice\.github\.io/, 'the dashboard link waits until every step is done');
    assert.match(html(done), /alice\.github\.io/);
  });

  test('a session that the Worker no longer knows: 401 on a call, the client forgets the token on /me', async () => {
    const { api, h } = await signedClient();
    h.kv.store.clear();
    assert.equal(await api.me(), null);
    assert.equal(api.hasSession(), false);
  });

  test('the Worker refuses a request without the Origin of the wizard (so the page cannot be replaced by another origin)', async () => {
    const { h } = await signedClient();
    const res = await h.req('POST', '/api/projects', { token: await signedToken(h), origin: 'https://evil.example', body: { repo: 'shop', answers: {} } });
    assert.equal(res.status, 403);
  });
});

async function signedToken(h) {
  const code = await codeFromLogin(h);
  const res = await h.req('POST', '/api/session', { body: { code } });
  return (await res.json()).token;
}
