// Wizard backend (T101c, #1141): a project of a company account. The danger is writing into somebody else's company, so most tests say what must NOT happen. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CI_ASSOCIATIONS as CORE } from '#core/setup/ci.mjs';
import { AI_CONNECTED_MARK, repoOfPath, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { ISSUES_PAGE } from '../../../worker/src/github.mjs';
import { ASK_MAX, CI_ASSOCIATIONS, orgOn } from '../../../worker/src/org.mjs';
import { CLAIM_TITLE } from '../../../worker/src/projects.mjs';
import { DAY, NOW, stepsDatabase } from './worker-steps-helpers.mjs';
import { measure, stepsOf } from '../../../worker/src/steps.mjs';
import project from '../../../wizard/js/project.js';
import { cookiePair, fakeKv, harness, REPO_ID, setCookies, signIn, USER_ID } from './worker-harness.mjs';

const ON = { ORG_PROJECTS: 'on' };
const FIRM = 'Pekarna-Novak';
const REPO = `${FIRM}/objednavky`;
const same = () => ({});
const ACCOUNTS = { 'pekarna-novak': { login: FIRM, id: 900, type: 'Organization' }, bob: { login: 'bob', id: 7, type: 'User' } };
const issue = (over = {}) => ({ number: 3, title: `${START_TITLE_PREFIX} x`, state: 'open', user: { login: 'alice' }, author_association: 'NONE', created_at: '2026-12-26T10:00:00Z', body: '### AI mode\n\nchat-task\n', ...over });

async function open(gh = {}, env = ON) {
  const github = { company: same, accounts: ACCOUNTS, permissions: {}, ...gh };
  const h = harness({ gh: github, env });
  const { token } = await signIn(h);
  h.github.calls.length = 0;
  const ask = async (method, path, body) => { const r = await h.req(method, path, { token, body }); return { status: r.status, body: await r.json() }; };
  return {
    h, github, calls: h.github.calls, token,
    lookup: (repo = REPO) => ask('GET', `/api/projects/${encodeURIComponent(repo)}/lookup`), progress: (repo = REPO) => ask('GET', `/api/projects/${encodeURIComponent(repo)}/progress`),
    start: (repo = REPO) => ask('POST', '/api/projects', { repo, answers: { aiMode: 'chat-task' } }),
  };
}
const writes = (calls) => calls.filter((c) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(c.method) && c.url.includes('/repos/'));
const titled = (calls) => writes(calls).filter((c) => String(JSON.parse(c.body).title ?? '').startsWith(START_TITLE_PREFIX)).length;
const permissionCalls = (calls) => calls.filter((c) => c.url.endsWith('/permission')).length;
const aiStep = (r) => r.body.steps.find((s) => s.id === 'ai').state;

describe('the switch', () => {
  test('anything but exactly `on` = only projects of the signed-in person, and GitHub is not asked about the company', async () => {
    for (const ORG_PROJECTS of [undefined, '', 'off', 'ON', 'true']) {
      assert.equal(orgOn({ ORG_PROJECTS }), false);
      const o = await open({}, { ORG_PROJECTS });
      for (const r of [await o.lookup(), await o.progress(), await o.start()]) assert.deepEqual(r, { status: 400, body: { error: 'repo' } });
      assert.deepEqual(o.calls, []);
    }
    assert.match(readFileSync(new URL('../../../worker/wrangler.toml', import.meta.url), 'utf8'), /^ORG_PROJECTS = "off"$/m);
  });

  test('another owner is only a claim: without `company` it is refused, a bad name always; the own project has no `org`', () => {
    assert.equal(repoOfPath('firm%2Fx', 'alice'), null);
    assert.deepEqual(repoOfPath('firm%2Fx', 'alice', { company: true }), { owner: 'firm', name: 'x', org: true });
    for (const bad of ['-firm%2Fx', 'fi_rm%2Fx', 'a%2Fb%2Fc', 'firm%2F..', '%2Fx']) assert.equal(repoOfPath(bad, 'alice', { company: true }), null, bad); assert.deepEqual(repoOfPath('x', 'jana_acme'), { owner: 'jana_acme', name: 'x' }, 'a person whose account the company runs');
    for (const own of ['x', 'alice%2Fx', 'ALICE%2Fx']) assert.deepEqual(repoOfPath(own, 'alice', { company: true }), { owner: 'alice', name: 'x' });
  });

  test('the overview, Copilot and the runner stay with the projects of the person', async () => {
    const o = await open({}, { ...ON, COPILOT_RELAY: 'on', RUNNER_REG: 'on' });
    for (const [method, path, body] of [['POST', '/api/runner/registration-token', { repo: REPO }], ['POST', '/api/copilot/authorize', { repo: REPO }]]) {
      assert.equal((await o.h.req(method, path, { token: o.token, body })).status, 400, path);
    }
    assert.deepEqual(o.calls, []);
  });
});

describe('the way of a company', () => {
  test('before the app is installed: the install link leads to the account of the COMPANY, not of the person', async () => {
    const o = await open({ exists: false });
    const r = await o.lookup();
    assert.deepEqual([r.body.exists, r.body.company, new URL(r.body.installUrl).searchParams.get('target')], [false, true, '900']);
    assert.notEqual(String(USER_ID), '900');
  });

  test('no such company, or the account of a person: no install link', async () => {
    for (const repo of ['nikdo/x', 'bob/x']) {
      const r = await (await open({ exists: false })).lookup(repo);
      assert.deepEqual([r.status, r.body.company, r.body.installUrl], [200, false, null], repo);
    }
  });

  test('the project is there: the link with the company and that ONE repository; then the installation starts as the person', async () => {
    const o = await open({ private: true });
    const { body } = await o.lookup();
    const q = new URL(body.installUrl).searchParams;
    assert.deepEqual([q.get('target'), q.get('repo'), body.company, body.private], ['900', String(REPO_ID), true, true]);
    const r = await o.start();
    assert.equal(r.status, 201);
    assert.equal(titled(o.calls), 1);
    assert.ok(writes(o.calls).every((c) => c.url.includes(`/repos/${REPO}/`)));
  });

  test('the same name on both accounts: each request touches only the one that was named', async () => {
    const o = await open({ company: (owner) => (owner === 'alice' ? { owner: { login: owner, id: USER_ID, type: 'User' } } : {}) });
    assert.equal((await o.start(REPO)).status, 201);
    assert.ok(o.calls.every((c) => !c.url.includes('/repos/alice/')));
    o.calls.length = 0;
    assert.equal((await o.start('objednavky')).status, 409, 'the fake keeps issues by the name of the project');
    assert.ok(o.calls.every((c) => !c.url.includes(`/repos/${FIRM}/`)));
  });
});

describe('what must not happen', () => {
  const refused = async (gh, error, status) => {
    const o = await open(gh);
    for (const r of [await o.start(), await o.progress()]) assert.deepEqual(r, { status, body: { error } });
    assert.deepEqual(writes(o.calls), [], error);
  };
  test('not an administrator, another template, not visible: nothing is written', async () => {
    await refused({ admin: false }, 'not-admin', 403);
    await refused({ company: () => ({ template_repository: { full_name: 'cizi/sablona' } }) }, 'not-from-template', 403);
    await refused({ exists: false }, 'repo', 404);
    await refused({ installed: false }, 'app-not-installed', 409);
    assert.equal((await (await open({ company: () => ({ template_repository: null }) })).lookup()).body.installUrl, null);
    const o = await open({ admin: false });
    assert.deepEqual(await o.lookup(), { status: 403, body: { error: 'not-admin' } }, 'and does not learn whether the app is there');
    assert.ok(!o.calls.some((c) => c.url.endsWith('/installation')));
  });

  test('a renamed company or project (GitHub follows the old name): refused, also in lookup', async () => {
    for (const company of [() => ({ owner: { login: 'jina-firma', id: 901, type: 'Organization' } }), () => ({ name: 'jiny' }), () => ({ owner: undefined })]) {
      await refused({ company }, 'repo-moved', 409);
      assert.deepEqual(await (await open({ company })).lookup(), { status: 409, body: { error: 'repo-moved' } });
    }
  });

  test('the private account of another person is no company, even when they made me an administrator', async () => {
    await refused({ company: (login) => ({ owner: { login, id: 7, type: 'User' } }) }, 'not-a-company', 409);
  });

  test('the rights are asked for every time: taken away in the middle = the next request writes and tells nothing', async () => {
    // one sign-in, one server: whoever was let in once must not be remembered
    const refusals = [
      [(g) => { g.admin = false; }, 403, 'not-admin'], [(g) => { g.exists = false; }, 404, 'repo'],
      [(g) => { g.company = () => ({ owner: { login: 'jina-firma', id: 901, type: 'Organization' } }); }, 409, 'repo-moved'], [(g) => { g.installed = false; }, 409, 'app-not-installed'],
    ];
    for (const [change, status, error] of refusals) {
      const o = await open();
      assert.deepEqual([(await o.lookup()).status, (await o.progress()).status], [200, 200]);
      change(o.github);
      o.calls.length = 0;
      for (const r of [await o.progress(), await o.start(), await o.progress()]) assert.deepEqual(r, { status, body: { error } });
      assert.ok(!o.calls.some((c) => c.url.includes('/issues')), error);
      Object.assign(o.github, { admin: true, exists: true, company: same, installed: true });
      assert.equal((await o.start()).status, 201, 'and back again');
    }
  });
});

describe('who counts in a project of a company', () => {
  test('the installation of a colleague who hides the membership (association NONE) counts when GitHub says they may write', async () => {
    const mine = [issue({ user: { login: 'bob' } })];
    for (const [permission, status] of [['admin', 409], ['write', 409], ['read', 201], [undefined, 201]]) {
      const o = await open({ issues: mine.map((x) => ({ ...x })), permissions: { bob: permission } });
      assert.equal((await o.start()).status, status, String(permission));
    }
  });

  test('two administrators at the same moment: the older claim of the colleague is waited for, never overtaken', async () => {
    const claim = issue({ number: 1, title: CLAIM_TITLE, user: { login: 'bob' } });
    const o = await open({ issues: [claim], permissions: { bob: 'admin' } });
    assert.deepEqual(await o.start(), { status: 502, body: { error: 'issues' } });
    assert.equal(titled(o.calls), 0);
    const stranger = await open({ issues: [{ ...claim }], permissions: { bob: 'read' } });
    assert.equal((await stranger.start()).status, 201);
  });

  test('the mark „the AI is connected“ counts from me and from who may write, not from a stranger or a member who may only read', async () => {
    const mark = (login, author_association = 'NONE') => [{ user: { login }, author_association, body: AI_CONNECTED_MARK }];
    for (const [comments, state] of [[mark('alice'), 'done'], [mark('bob'), 'done'], [mark('eva', 'MEMBER'), 'pending'], [mark('cizi'), 'pending'], [[], 'pending']]) {
      const o = await open({ issues: [issue()], permissions: { bob: 'write', cizi: 'read', eva: 'read' }, comments });
      assert.equal(aiStep(await o.progress()), state, comments[0]?.user.login);
    }
  });

  const strangers = (n, over = {}) => Array.from({ length: n }, (_, i) => issue({ number: 200 - i, user: { login: `cizi${i}` }, ...over }));
  test('many strangers on a public project cannot block it: it asks about a few of them and lets the runs decide', async () => {
    const o = await open({ issues: strangers(20), run: { status: 'completed', conclusion: 'skipped', created_at: '2026-12-26T10:00:00Z' } });
    assert.equal((await o.start()).status, 201);
    assert.deepEqual([permissionCalls(o.calls), titled(o.calls)], [ASK_MAX, 1]);
  });

  test('they do not use up the questions about the claims and about the mark that come later', async () => {
    const claim = issue({ number: 1, title: CLAIM_TITLE, user: { login: 'dan' } });
    const o = await open({ issues: [...strangers(20), claim], permissions: { dan: 'read' } });
    assert.equal((await o.start()).status, 201, 'the claim is known to be of a stranger');
    const marked = await open({ issues: [...strangers(20), issue()], permissions: { bob: 'write' }, comments: [{ user: { login: 'bob' }, author_association: 'NONE', body: AI_CONNECTED_MARK }] });
    assert.equal(aiStep(await marked.progress()), 'done');
  });

  test('one of them may be a colleague: an installation that worked or runs right now is never started again', async () => {
    const worked = await open({ issues: strangers(20), configExists: true });
    assert.deepEqual(await worked.start(), { status: 409, body: { error: 'already-started' } });
    const runs = await open({ issues: strangers(20), run: { status: 'in_progress', conclusion: null, created_at: '2026-12-26T10:00:00Z' } });
    assert.deepEqual(await runs.start(), { status: 502, body: { error: 'issues' } });
    // it waits in the queue, and the runs of newer issues, skipped at once, stand before it
    const queued = await open({ issues: strangers(20), runs: [...Array(9).fill({ status: 'completed', conclusion: 'skipped' }), { status: 'queued', conclusion: null }] });
    assert.deepEqual(await queued.start(), { status: 502, body: { error: 'issues' } });
    for (const o of [worked, runs, queued]) assert.deepEqual(writes(o.calls), []);
  });

  test('my own installation and that of a member are found among any number of strangers, without asking about them first', async () => {
    for (const mine of [{ user: { login: 'alice' } }, { user: { login: 'eva' }, author_association: 'MEMBER' }]) {
      const o = await open({ issues: [...strangers(20), issue(mine)], permissions: { eva: 'read' } });
      assert.deepEqual(await o.start(), { status: 409, body: { error: 'already-started' } }, mine.user.login);
    }
  });

  test('the installation of a colleague behind a full page of newer issues counts', async () => {
    const other = Array.from({ length: ISSUES_PAGE + 5 }, (_, i) => issue({ number: 300 - i, title: 'jiný úkol', user: { login: 'eva' } }));
    const o = await open({ issues: [...other, issue({ number: 1, user: { login: 'bob' } })], permissions: { bob: 'write' } });
    assert.deepEqual(await o.start(), { status: 409, body: { error: 'already-started' } });
    assert.deepEqual(writes(o.calls), []);
  });

  test('the installation of a colleague that appears only after my claim: mine is closed, nothing starts twice', async () => {
    const issues = [], gh = { issues, permissions: { bob: 'admin' }, before: (method, rest) => { if (method === 'POST' && rest === '/issues') issues.push(issue({ number: 90, user: { login: 'bob' } })); } };
    const o = await open(gh);
    assert.deepEqual(await o.start(), { status: 409, body: { error: 'already-started' } });
    assert.deepEqual([titled(o.calls), o.h.github.openedIn.objednavky.map((x) => x.state)], [0, ['closed']]);
  });

  test('old claims of strangers do not count, however many there are; those of colleagues are still closed', async () => {
    const old = '2026-12-26T09:00:00Z', dead = issue({ number: 150, title: CLAIM_TITLE, user: { login: 'bob' }, author_association: 'MEMBER', created_at: old });
    const o = await open({ issues: [...strangers(20, { title: CLAIM_TITLE, created_at: old }), dead], // members are asked about first
      permissions: { bob: 'admin' } });
    assert.equal((await o.start()).status, 201);
    assert.equal(dead.state, 'closed');
  });

  test('the same for claims opened at that moment: too many unknown ones and nobody starts, the own claim is closed', async () => {
    const issues = Array.from({ length: ASK_MAX + 1 }, (_, i) => issue({ number: 9 - i, title: CLAIM_TITLE, user: { login: `cizi${i}` } }));
    const o = await open({ issues });
    assert.deepEqual(await o.start(), { status: 502, body: { error: 'issues' } });
    assert.deepEqual([titled(o.calls), o.h.github.openedIn.objednavky.map((x) => x.state)], [0, ['closed']]);
  });

  test('the installation of a member who may only read starts too, so it counts', async () => {
    const o = await open({ issues: [issue({ user: { login: 'eva' }, author_association: 'MEMBER' })], permissions: { eva: 'read' } });
    assert.equal((await o.start()).status, 409);
  });

  test('a project of the person never asks about anybody', async () => {
    const o = await open({ issues: [issue({ user: { login: 'bob' } })], company: undefined });
    await o.start('proj');
    assert.equal(permissionCalls(o.calls), 0);
  });

  test('the associations are those of the installation itself', () => assert.deepEqual(CI_ASSOCIATIONS, CORE));
});

describe('a project of the person handed over to a company', () => {
  test('GitHub follows the old address: refused with the switch on and off, nothing is written and nothing is remembered', async () => {
    for (const env of [ON, {}]) {
      const o = await open({ company: undefined, movedTo: FIRM }, env);
      for (const answer of [await o.progress('proj'), await o.start('proj')]) assert.deepEqual(answer, { status: 409, body: { error: 'repo-moved' } });
      assert.deepEqual(writes(o.calls), []);
      const { status, body } = await o.lookup('proj');
      assert.deepEqual([status, body.exists, body.fromTemplate, body.appInstalled, body.installUrl, body.installationId], [200, true, false, false, null, null]);
      assert.ok(project.isTaken(body) && !o.calls.some((c) => c.url.endsWith('/installation')));
    }
  });
  test('the wizard takes its name for a taken one and offers the next', async () => {
    const o = await open({ company: undefined, movedTo: FIRM }, {});
    const look = async (name) => { if (name.endsWith('-2')) return { exists: false }; const r = await o.lookup(name); if (r.status !== 200) throw new Error(r.body.error); return r.body; }; // like wizard/js/api.js
    assert.equal(await project.freeName('Hlídat sklad', look), 'hlidat-sklad-2');
  });
  test('only a new name on the same account works as before', async () => {
    for (const movedTo of [undefined, 'ALICE']) assert.equal((await (await open({ company: undefined, movedTo }, {})).start('proj')).status, 201, movedTo); // GitHub does not tell letters apart by case
  });
});

describe('waiting for the consent of the company', () => {
  const back = async (env, query) => {
    const h = harness({ env });
    const start = await h.req('GET', '/api/install?target=900');
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const r = await h.req('GET', `/api/callback?${query}&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
    return { h, r, at: r.headers.get('Location') };
  };
  test('GitHub sent a request to the owners: the page learns that it waits, no session is made and the code is not used', async () => {
    for (const env of [ON, { ...ON, ORG_PROJECTS: 'trial' }]) for (const query of ['setup_action=request', 'setup_action=request&code=c0de']) { // in the trial too: a new company may ask its owner there
      const { h, at } = await back(env, query);
      assert.equal(new URL(at).hash, '#install=requested');
      assert.deepEqual([h.kv.store.size, h.github.calls.length], [0, 0]);
    }
  });
  test('with the switch off nothing changes', async () => {
    const { at } = await back({}, 'setup_action=request');
    assert.match(new URL(at).hash, /^#signin=/);
  });
  test('a forged address only says that it waits; it proves no installation', async () => {
    const h = harness({ env: ON });
    const r = await h.req('GET', '/api/callback?setup_action=request&installation_id=77&state=x', { origin: null });
    assert.equal(new URL(r.headers.get('Location')).hash, '#install=requested');
    assert.equal(h.kv.store.size, 0);
  });
});

test('the overview of the steps says why it stopped', () => {
  for (const error of ['repo-moved', 'not-a-company']) assert.deepEqual(stepsOf('projects', 409, { error }), [{ step: 'project', error }]);
});

test('the regular check of the steps never remembers a project of a company', async () => {
  for (const [target, remembered] of [[{ owner: 'alice', name: 'x' }, 1], [{ owner: FIRM, name: 'x', org: true }, 0]]) {
    const { db, invite, steps } = stepsDatabase(), kv = fakeKv();
    const { id } = invite({ uid: 1, at: NOW - DAY });
    await measure({ env: { INVITES_DB: db }, kv, now: () => NOW, log: () => {} }, { route: 'projects', session: { uid: 1 }, body: { answers: {} }, target }, new Response('{}', { status: 201 }));
    assert.deepEqual([kv.store.size, steps(id).map((s) => s.step)], [remembered, ['project']]);
  }
});
