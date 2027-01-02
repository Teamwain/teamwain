// Wizard backend (worker/, T28d #468): GET lookup, POST /api/projects (the person creates the repository; the backend opens the issue), GET progress, and the parity of the worker's copies with the core (form labels, variable names,
// dashboard address) and of the GitHub App manifest with the minimal permissions of the issue. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIssueForm, FORM_KEYS, ADVISOR_KEY, AI_MODE_KEY, AI_WINDOW_KEY, OFFICE_KEY, TIMEZONE_KEY, formLabel } from '#core/setup/issue-form.mjs';
import { AI_MODES, AI_MODE_CHAT_TASK, AI_WINDOW_CHOICES, AI_WINDOW_HOURS_RE, TIMEZONE_RE } from '#core/dispatch/ai-mode.mjs';
import { dashboardUrl } from '#core/ui/status.mjs';
import { START_TITLE_PREFIX as CORE_PREFIX } from '#core/template/profile.mjs';
import { BOOTSTRAP_FILE as CORE_BOOTSTRAP } from '#core/template/bootstrap.mjs';
import { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
import { AI_WINDOWS as WORKER_WINDOWS, AI_WINDOW_HOURS_RE as WORKER_HOURS_RE, TIMEZONE_RE as WORKER_TZ_RE, AI_MODES as WORKER_AI_MODES, AI_MODE_CHAT_TASK as WORKER_CHAT_TASK, AI_MODE_KEY as WORKER_AI_KEY, chatTaskOfBody, AI_CONNECTED_MARK, DISPATCH_SECRET, FORM_LABELS, issueBody, pulpitUrl, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { CI_ASSOCIATIONS } from '#core/setup/ci.mjs';
import { BOOTSTRAP_FILE, CI_ASSOCIATIONS as WORKER_ASSOCIATIONS, STEP_PERMISSIONS } from '../../../worker/src/projects.mjs';
import { harness, INSTALLATION_TOKEN, REPO_ID, signIn, USER_TOKEN } from './worker-harness.mjs';

const answers = { projectLanguage: 'cs', approvers: 'bob, carol', deploy: 'pages', trialIssue: 'ano', design: 'brand', designDetail: 'primary=#6b9080; accent=#f6f4e8', advisor: '<!-- teamwain-profile v1 -->\nname: Seznam\n### a heading of the advisor text\nkind: web' };
const create = (h, token, b = { repo: 'proj', answers }) => h.req('POST', '/api/projects', { body: b, token });
const tokenCalls = (h) => h.github.calls.filter((c) => c.url.endsWith('/access_tokens'));
const issuePosts = (h) => h.github.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues'));

test('lookup: a repository of the template the person administers -> exists, fromTemplate, appInstalled and the install link through the Worker (state)', async () => {
  const h = harness({ gh: { installed: false } });
  const { token } = await signIn(h);
  const res = await h.req('GET', '/api/projects/proj/lookup', { token });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { exists: true, fromTemplate: true, appInstalled: false, installUrl: `https://api.example.test/api/install?target=1&repo=${REPO_ID}`, scope: null, installationId: null, private: false });
  const repoCall = h.github.calls.find((c) => c.url.endsWith('/repos/alice/proj'));
  assert.equal(repoCall.headers.Authorization, `Bearer ${USER_TOKEN}`);
  const inst = h.github.calls.find((c) => c.url.endsWith('/repos/alice/proj/installation'));
  assert.match(inst.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/, 'the installation lookup uses the app JWT');
  const installed = harness();
  const body = await (await installed.req('GET', '/api/projects/proj/lookup', { token: (await signIn(installed)).token })).json();
  assert.equal(body.appInstalled, true);
  assert.equal(body.scope, 'selected'); assert.equal(body.installationId, 77);
});

test('lookup (T43): the scope of the installation (selected / all), the installation id as a number, `private` of the repository; nothing of it for a foreign repository', async () => {
  for (const scope of ['selected', 'all']) {
    const h = harness({ gh: { scope } });
    const body = await (await h.req('GET', '/api/projects/proj/lookup', { token: (await signIn(h)).token })).json();
    assert.equal(body.scope, scope); assert.equal(body.installationId, 77);
  }
  const priv = harness({ gh: { private: true } });
  assert.equal((await (await priv.req('GET', '/api/projects/proj/lookup', { token: (await signIn(priv)).token })).json()).private, true);
  const open = harness();
  assert.equal((await (await open.req('GET', '/api/projects/proj/lookup', { token: (await signIn(open)).token })).json()).private, false);
  const odd = harness({ gh: { scope: 'weird' } });
  assert.equal((await (await odd.req('GET', '/api/projects/proj/lookup', { token: (await signIn(odd)).token })).json()).scope, null, 'an unknown value is not passed on');
  for (const gh of [{ template: 'someone/other' }, { admin: false }]) {
    const h = harness({ gh: { ...gh, scope: 'all' } });
    const b = await (await h.req('GET', '/api/projects/proj/lookup', { token: (await signIn(h)).token })).json();
    assert.equal(b.scope, null, JSON.stringify(gh)); assert.equal(b.installationId, null, JSON.stringify(gh));
  }
});

test('lookup (T73f): `installed` and `aiConnected` only while the lending is on; it does not end the sign-in; trouble or a foreign repository = false', async () => {
  const ask = async (gh, env) => { const h = harness({ gh, env }); const { token } = await signIn(h); const body = await (await h.req('GET', '/api/projects/proj/lookup', { token })).json(); return { h, token, body }; };
  const on = { HANDOVER: 'on' };
  const off = (await ask({ configExists: true }, {})).body;
  assert.ok(!('installed' in off) && !('aiConnected' in off), 'off = the answer of today');
  const done = await ask({ configExists: true }, on);
  assert.equal(done.body.installed, true);
  assert.equal((await done.h.req('GET', '/api/me', { token: done.token })).status, 200, 'the person stays signed in');
  for (const gh of [{}, { configExists: true, installed: false }, { configExists: true, admin: false }, { configExists: true, template: 'bob/other' }]) assert.equal((await ask(gh, on)).body.installed, false, JSON.stringify(gh));
  // the same proofs as in `progress`: the mark of the owner for the Claude path, the stored secret for the others; without them no promise
  const issue = (aiMode) => [{ number: 1, title: `${START_TITLE_PREFIX} Install teamwain`, user: { login: 'alice' }, body: startedBody(aiMode) }];
  const mark = (login) => [{ user: { login }, body: AI_CONNECTED_MARK }];
  for (const [gh, connected] of [[{ issues: issue('chat-task'), comments: mark('alice') }, true], [{ issues: issue('chat-task') }, false], [{ issues: issue('chat-task'), comments: mark('mallory') }, false], [{ issues: issue('chat-task'), secretExists: true }, false],
    [{ issues: issue(), secretExists: true }, true], [{ issues: issue() }, false], [{ issues: {} }, false]]) {
    const { body } = await ask({ configExists: true, ...gh }, on);
    assert.deepEqual([body.installed, body.aiConnected], [true, connected], JSON.stringify(gh).slice(0, 90));
  }
  assert.equal((await ask({ issues: issue('chat-task'), comments: mark('alice') }, on)).body.aiConnected, false, 'not installed yet');
});

const lookupOf = async (gh, env) => { const h = harness({ gh, env }); const { token } = await signIn(h); const before = h.github.calls.length; const body = await (await h.req('GET', '/api/projects/proj/lookup', { token })).json(); return { h, body, calls: h.github.calls.slice(before) }; };
const later = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ number: n + 1 - i, title: `Change ${n - i}`, user: { login: 'alice' }, body: '', ...over }));
const install = (aiMode, over = {}) => ({ number: 1, title: `${START_TITLE_PREFIX} Install teamwain`, user: { login: 'alice' }, body: startedBody(aiMode), ...over });
const issueLists = (calls) => calls.filter((c) => /\/issues\?/.test(c.url)).length;

test('T73i (#887): lookup asks for no wider permissions than before: with the lending on one token, for this repository, read only; with it off none', async () => {
  const on = await lookupOf({ configExists: true, issues: [install('chat-task'), ...later(40)] }, { HANDOVER: 'on' });
  assert.deepEqual(tokenCalls({ github: on }).map((c) => JSON.parse(c.body)), [{ repositories: ['proj'], permissions: { issues: 'read', secrets: 'read', actions: 'read' } }]);
  assert.ok(on.calls.every((c) => c.method === 'GET' || c.url.endsWith('/access_tokens')), 'it only reads');
  const off = await lookupOf({ configExists: true, issues: later(40) }, {});
  assert.deepEqual(off.calls.map((c) => new URL(c.url).pathname), ['/repos/alice/proj', '/repos/alice/proj/installation'], 'off = the two calls of before');
});

test('T73i (#887): a project with more than 30 issues and pull requests: the installation issue is still found, for at most one more call', async () => {
  const mark = [{ user: { login: 'alice' }, body: AI_CONNECTED_MARK }];
  const stranger = { number: 99, title: `${START_TITLE_PREFIX} x`, user: { login: 'mallory' }, author_association: 'NONE', body: startedBody() };
  for (const [older, lists, name] of [[later(5), 1, 'a small project'], [later(29), 1, 'it is the last one on the page'], [later(30), 2, 'just behind the page'], [later(250), 2, 'an old project'], [later(250, { pull_request: {} }), 2, 'mostly pull requests'], [[stranger, ...later(60)], 2, 'an issue of a stranger in front']]) {
    const { body, calls } = await lookupOf({ configExists: true, issues: [...older, install('chat-task')], comments: mark }, { HANDOVER: 'on' });
    assert.deepEqual([body.installed, body.aiConnected], [true, true], name);
    assert.equal(issueLists(calls), lists, name);
    assert.ok(calls.some((c) => c.url.includes('/issues/1/comments')), name);
    const h = harness({ gh: { configExists: true, issues: [...older, install('chat-task')], comments: mark } });
    const { steps } = await (await h.req('GET', '/api/projects/proj/progress', { token: (await signIn(h)).token })).json();
    assert.deepEqual(steps.map((s) => `${s.id} ${s.state}`), ['repo done', 'issue done', 'install done', 'ai done'], name);
    assert.equal(issueLists(h.github.calls), lists, name);
  }
  // two installation issues among the oldest: the newer one counts, as in a small project
  const two = [...later(40), install('chat-task', { number: 2 }), install()];
  const { body, calls } = await lookupOf({ configExists: true, issues: two, comments: mark }, { HANDOVER: 'on' });
  assert.equal(body.aiConnected, true);
  assert.ok(calls.some((c) => c.url.includes('/issues/2/comments')));
  assert.equal(issueLists((await lookupOf({ configExists: true, issues: later(29) }, { HANDOVER: 'on' })).calls), 1, 'a page that is not full = there is nothing older to ask for');
  // no mark, or only a stranger's installation issue: still not connected
  assert.equal((await lookupOf({ configExists: true, issues: [...later(40), install('chat-task')] }, { HANDOVER: 'on' })).body.aiConnected, false);
  assert.equal((await lookupOf({ configExists: true, issues: [...later(40), { ...stranger, body: startedBody('chat-task') }], comments: mark }, { HANDOVER: 'on' })).body.aiConnected, false);
});

test('T73i (#887): POST /api/projects in a project with more than 30 issues and pull requests: no second installation issue; a small project costs the same calls as before', async () => {
  const start = async (issues) => { const h = harness({ gh: { issues } }); const { token } = await signIn(h); const before = h.github.calls.length; const res = await create(h, token); return { h, status: res.status, body: await res.json(), calls: h.github.calls.slice(before) }; };
  for (const [older, lists] of [[later(5), 1], [later(29), 1], [later(30), 2], [later(250), 2], [later(250, { pull_request: {} }), 2]]) {
    const { h, status, body, calls } = await start([...older, install()]);
    assert.deepEqual([status, body, issuePosts(h).length, issueLists(calls)], [409, { error: 'already-started' }, 0, lists], `${older.length} newer`);
  }
  for (const [issues, count] of [[[], 8], [later(29), 8], [later(40), 9]]) { // repository, installation, token, workflow, issues (+ the oldest), the claim, issues once more, the title (T100i)
    const { h, status, calls } = await start(issues);
    assert.deepEqual([status, issuePosts(h).length, calls.length], [201, 1, count], `${issues.length} issues`);
  }
});

test('lookup: no repository visible (a private one before the install, T43) = exists false but the install link WITHOUT a repository; another template or not an admin = no install link; without a session = 401', async () => {
  const none = harness({ gh: { exists: false } });
  assert.deepEqual(await (await none.req('GET', '/api/projects/proj/lookup', { token: (await signIn(none)).token })).json(), { exists: false, fromTemplate: false, appInstalled: false, installUrl: 'https://api.example.test/api/install?target=1', scope: null, installationId: null, private: false, make: 'now' });
  for (const gh of [{ template: 'someone/other' }, { template: null }, { admin: false }]) {
    const h = harness({ gh });
    const body = await (await h.req('GET', '/api/projects/proj/lookup', { token: (await signIn(h)).token })).json();
    assert.equal(body.installUrl, null, JSON.stringify(gh));
  }
  assert.equal((await none.req('GET', '/api/projects/proj/lookup')).status, 401);
});

test('POST /api/projects creates NO repository: it opens the installation issue the bootstrap starts on, as the person (user token)', async () => {
  const h = harness({ gh: { readyAfter: 2 } });
  const { token } = await signIn(h);
  const res = await create(h, token);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { url: 'https://github.com/alice/proj/issues/1' });
  assert.ok(!h.github.calls.some((c) => c.url.endsWith('/generate') || (c.method === 'POST' && c.url.endsWith('/user/repos'))), 'no repository is created');
  const [issue] = issuePosts(h);
  assert.equal(issue.headers.Authorization, `Bearer ${USER_TOKEN}`, 'the author must be the person (bootstrap: OWNER / MEMBER / COLLABORATOR only)');
  const [mint] = tokenCalls(h);
  assert.deepEqual(JSON.parse(mint.body), { repositories: ['proj'], permissions: { issues: 'read', actions: 'read' } }, 'installation token: one repository, read only, no Contents (T24c)');
  const poll = h.github.calls.find((c) => c.url.endsWith('/actions/workflows/teamwain-bootstrap.yml'));
  assert.equal(BOOTSTRAP_FILE.split('/').pop(), 'teamwain-bootstrap.yml');
  assert.equal(poll.headers.Authorization, `Bearer ${INSTALLATION_TOKEN}`);
  const sent = JSON.parse(issue.body);
  const [rename, ...more] = h.github.calls.filter((c) => c.method === 'PATCH'); // T100i: the title the bootstrap starts on comes second
  assert.deepEqual([rename.url.endsWith('/repos/alice/proj/issues/1'), rename.headers.Authorization, Object.keys(JSON.parse(rename.body)), more.length], [true, `Bearer ${USER_TOKEN}`, ['title'], 0]);
  assert.ok(JSON.parse(rename.body).title.startsWith(CORE_PREFIX) && !sent.title.startsWith(CORE_PREFIX));
  const parsed = parseIssueForm(sent.body);
  assert.deepEqual(parsed.errors, []);
  const { advisor, ...rest } = answers;
  assert.deepEqual(parsed.answers, rest);
  assert.equal(parsed.advisor, advisor);
});

test('POST /api/projects: the app not on the repository = 409, an issue already there = 409, not an admin / another template = 403, no repository = 404; no issue', async () => {
  for (const [gh, status, error] of [[{ installed: false }, 409, 'app-not-installed'], [{ issues: [install()] }, 409, 'already-started'], [{ admin: false }, 403, 'not-admin'], [{ template: 'x/y' }, 403, 'not-from-template'], [{ exists: false }, 404, 'repo']]) {
    const h = harness({ gh });
    const res = await create(h, (await signIn(h)).token);
    assert.equal(res.status, status, error);
    assert.deepEqual(await res.json(), { error });
    assert.equal(issuePosts(h).length, 0);
  }
});

test('the template files never show up = 503 template-not-ready, no issue', async () => {
  const h = harness({ gh: { readyAfter: 99 } });
  const res = await create(h, (await signIn(h)).token);
  assert.equal(res.status, 503);
  assert.equal(issuePosts(h).length, 0);
});

test('values from the client: bad or foreign repo, unknown field or answer, a second line, a forged form section, a non-string = 400 naming the field only', async () => {
  const h = harness();
  const { token } = await signIn(h);
  const cases = [
    [{ repo: '../x', answers }, 'repo'], [{ repo: 'x.git', answers }, 'repo'], [{ repo: '', answers }, 'repo'], [{ repo: 'mallory/proj', answers }, 'repo'], [{ answers }, 'repo'],
    [{ repo: 'p', answers, name: 'x' }, 'unknown-field'],
    [{ repo: 'p', answers: { repo: 'mallory/x' } }, 'answers.repo'],
    [{ repo: 'p', answers: { approvers: 'bob\n### Deployment' } }, 'answers.approvers'],
    [{ repo: 'p', answers: { approvers: '### Deployment' } }, 'answers.approvers'],
    [{ repo: 'p', answers: { advisor: 'x\n### Deployment\npages' } }, 'answers.advisor'],
    [{ repo: 'p', answers: { deploy: ['pages'] } }, 'answers.deploy'],
    [{ repo: 'p', answers: { designDetail: 'x'.repeat(301) } }, 'answers.designDetail'],
    [{ repo: 'p', answers: [] }, 'answers'],
  ];
  for (const [b, error] of cases) {
    const res = await create(h, token, b);
    assert.equal(res.status, 400, error);
    assert.deepEqual(await res.json(), { error });
  }
  assert.equal(issuePosts(h).length, 0);
  assert.equal((await create(h, token, { repo: 'p', answers: { advisor: 'x'.repeat(20000) } })).status, 413);
});

test('progress: steps from the issue, the config file, the bootstrap run and the secret metadata (installation token, read only); the dashboard address; the same guard', async () => {
  const fresh = harness();
  let { token } = await signIn(fresh);
  let res = await fresh.req('GET', '/api/projects/proj/progress', { token });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { steps: [{ id: 'repo', state: 'done' }, { id: 'issue', state: 'pending' }, { id: 'install', state: 'pending' }, { id: 'secret', state: 'pending' }], pulpitUrl: 'https://alice.github.io/proj/teamwain/' });
  assert.deepEqual(JSON.parse(tokenCalls(fresh)[0].body), { repositories: ['proj'], permissions: { issues: 'read', secrets: 'read', actions: 'read' } });
  const started = [{ title: `${START_TITLE_PREFIX} Install teamwain`, user: { login: 'alice' } }];
  const done = harness({ gh: { issues: started, configExists: true, secretExists: true } });
  ({ token } = await signIn(done));
  res = await done.req('GET', `/api/projects/${encodeURIComponent('alice/proj')}/progress`, { token });
  assert.deepEqual((await res.json()).steps.map((s) => s.state), ['done', 'done', 'done', 'done']);
  for (const [run, state] of [[null, 'running'], [{ status: 'in_progress', conclusion: null }, 'running'], [{ status: 'completed', conclusion: 'failure' }, 'failed'], [{ status: 'completed', conclusion: 'success' }, 'done']]) {
    const h = harness({ gh: { issues: started, run } });
    assert.equal((await (await h.req('GET', '/api/projects/proj/progress', { token: (await signIn(h)).token })).json()).steps[2].state, state, JSON.stringify(run));
  }
  const foreign = harness({ gh: { admin: false } });
  assert.equal((await foreign.req('GET', '/api/projects/proj/progress', { token: (await signIn(foreign)).token })).status, 403);
  const notInstalled = harness({ gh: { installed: false } });
  assert.equal((await notInstalled.req('GET', '/api/projects/proj/progress', { token: (await signIn(notInstalled)).token })).status, 409);
});

test('parity with the core: form labels, bootstrap file, title prefix, secret name, dashboard address', () => {
  assert.deepEqual(Object.keys(FORM_LABELS), [...FORM_KEYS, ADVISOR_KEY, AI_MODE_KEY, AI_WINDOW_KEY, TIMEZONE_KEY, OFFICE_KEY]);
  assert.deepEqual([...WORKER_WINDOWS], [...AI_WINDOW_CHOICES], 'the worker keeps its own copy of the window choices');
  assert.equal(WORKER_HOURS_RE.source, AI_WINDOW_HOURS_RE.source, 'T50h: and of the shape of the hours');
  assert.equal(WORKER_TZ_RE.source, TIMEZONE_RE.source, 'and of the time zone shape');
  assert.equal(WORKER_AI_KEY, AI_MODE_KEY);
  assert.deepEqual([...WORKER_AI_MODES], [...AI_MODES], 'the worker keeps its own copy of the AI modes');
  assert.equal(WORKER_CHAT_TASK, AI_MODE_CHAT_TASK);
  for (const [k, label] of Object.entries(FORM_LABELS)) assert.equal(label, formLabel(k, 'en'), k);
  assert.equal(BOOTSTRAP_FILE, CORE_BOOTSTRAP);
  assert.equal(START_TITLE_PREFIX, CORE_PREFIX);
  assert.equal(DISPATCH_SECRET, ACTIONS_SECRETS.env);
  for (const [o, n] of [['alice', 'proj'], ['Alice', 'alice.github.io']]) assert.equal(pulpitUrl(o, n), dashboardUrl(`${o}/${n}`));
  assert.equal(parseIssueForm(issueBody({})).errors.length, 0, 'an empty form is valid');
});

test('the GitHub App manifest asks for exactly the minimal permissions of the review of #473 (no Administration) and no events; every step token stays inside them', () => {
  const m = JSON.parse(readFileSync(new URL('../../../worker/github-app.json', import.meta.url), 'utf8'));
  assert.deepEqual(m.default_permissions, { actions: 'read', issues: 'write', metadata: 'read', pull_requests: 'write', repository_creation: 'write', secrets: 'read' }, 'T24c: no Contents; T88b: only issues is written; CH13: and the word of the person under a change of a private project; T125: a project can be made, never deleted, handed over or set up (that would be administration)');
  assert.deepEqual(m.default_events, []);
  assert.equal(m.request_oauth_on_install, true, 'installing signs the person in as well');
  const rank = { read: 1, write: 2 };
  for (const [step, perms] of Object.entries(STEP_PERMISSIONS)) for (const [k, v] of Object.entries(perms)) assert.ok(rank[m.default_permissions[k]] >= rank[v], `${step}.${k}`);
  assert.deepEqual(m.callback_urls, ['SET_WORKER_ORIGIN/api/callback']);
});

test('wrangler.toml holds no secret: the three secrets are not [vars], placeholders only', () => {
  const toml = readFileSync(new URL('../../../worker/wrangler.toml', import.meta.url), 'utf8');
  for (const name of ['GH_APP_PRIVATE_KEY', 'GH_APP_CLIENT_SECRET', 'SESSION_KEY']) assert.ok(!new RegExp(`^\\s*${name}\\s*=`, 'm').test(toml), name);
  assert.ok(!/BEGIN [A-Z ]*PRIVATE KEY/.test(toml));
});

// T50e (#533): the Claude path ("Finish with Claude") says `chat-task` in the issue and the progress has no `secret` step for it.
const chatAnswers = { ...answers, sessions: 'claude-routines', aiMode: 'chat-task' };
const startedBody = (aiMode) => issueBody(aiMode ? { ...answers, aiMode } : answers);

test('T50e: answers.aiMode travels into the issue as `### AI mode` and the parser of the factory reads it back; a bad value or a second line is 400; without it nothing changes', async () => {
  const h = harness();
  const { token } = await signIn(h);
  assert.equal((await create(h, token, { repo: 'proj', answers: chatAnswers })).status, 201);
  const body = JSON.parse(issuePosts(h)[0].body).body;
  assert.match(body, /### AI mode\n\nchat-task\n/);
  const parsed = parseIssueForm(body);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.aiMode, 'chat-task');
  assert.equal(parseIssueForm(startedBody()).aiMode, undefined, 'a form without the field (every older issue): no mode');
  for (const bad of ['chat', 'CHAT-TASK ', 'chat-task\n### Deployment', ['chat-task']]) {
    const res = await create(h, token, { repo: 'p2', answers: { aiMode: bad } });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.deepEqual(await res.json(), { error: 'answers.aiMode' });
  }
  assert.equal((await create(h, token, { repo: 'p3', answers: { aiMode: 'routines-api' } })).status, 201, 'the API path may say so explicitly');
});

test('T50e: chatTaskOfBody reads only the section `AI mode` of the form body', () => {
  assert.equal(chatTaskOfBody(startedBody('chat-task')), true);
  assert.equal(chatTaskOfBody(startedBody('routines-api')), false);
  assert.equal(chatTaskOfBody(startedBody()), false);
  assert.equal(chatTaskOfBody(undefined), false);
  assert.equal(chatTaskOfBody(`### Advisor result\n\n### AI mode\n\nnot chat-task\n`), false);
  assert.equal(chatTaskOfBody('### AI mode\r\n\r\nchat-task\r\n'), true, 'CRLF as GitHub may write it');
});

test('T50e: progress of the Claude path has NO `secret` step (it would be pending for ever and nothing reads the secret); the API path and an issue without the field are unchanged', async () => {
  const steps = async (gh) => { const h = harness({ gh }); const res = await h.req('GET', '/api/projects/proj/progress', { token: (await signIn(h)).token }); return { ids: (await res.json()).steps.map((s) => s.id), h }; };
  const title = `${START_TITLE_PREFIX} Install teamwain`;
  const chat = await steps({ issues: [{ number: 7, title, user: { login: 'alice' }, body: startedBody('chat-task') }], configExists: true });
  assert.deepEqual(chat.ids, ['repo', 'issue', 'install', 'ai']);
  assert.equal(chat.h.github.calls.some((c) => /\/actions\/secrets/.test(c.url)), false, 'the secret metadata is not even asked for');
  assert.deepEqual((await steps({ issues: [{ number: 7, title, user: { login: 'alice' }, body: startedBody('routines-api') }] })).ids, ['repo', 'issue', 'install', 'secret']);
  assert.deepEqual((await steps({ issues: [{ number: 7, title, user: { login: 'alice' }, body: startedBody() }] })).ids, ['repo', 'issue', 'install', 'secret'], 'an older issue');
  assert.deepEqual((await steps({ issues: [] })).ids, ['repo', 'issue', 'install', 'secret'], 'before the issue exists the mode is not known yet (the wizard hides the step anyway)');
});

test('T80f (#751): the Claude path reports `ai`: done only with the mark in a comment of the OWNER in their own installation issue; one call more at most; the API path is unchanged', async () => {
  const issues = [{ number: 7, title: `${START_TITLE_PREFIX} Install teamwain`, body: startedBody('chat-task'), user: { login: 'Alice' } }];
  const of = async (gh) => {
    const h = harness({ gh: { issues, configExists: true, ...gh } });
    const { token } = await signIn(h);
    const before = h.github.calls.length;
    const steps = (await (await h.req('GET', '/api/projects/proj/progress', { token })).json()).steps;
    return { h, token, steps, ai: steps.find((s) => s.id === 'ai')?.state, calls: h.github.calls.slice(before) };
  };
  const mark = `${AI_CONNECTED_MARK}\nAI je připojená, začínám.`;
  const none = await of({ comments: [{ user: { login: 'alice' }, body: 'hotovo' }] });
  assert.equal(none.ai, 'pending');
  assert.equal((await of({ comments: [{ user: { login: 'alice' }, body: mark }] })).ai, 'done');
  for (const login of ['mallory', 'alice[bot]']) assert.equal((await of({ comments: [{ user: { login }, body: mark }] })).ai, 'pending', login);
  assert.equal((await of({ issues: [{ ...issues[0], user: { login: 'mallory' }, author_association: 'COLLABORATOR' }], comments: [{ user: { login: 'alice' }, body: mark }] })).ai, 'pending', 'an issue of somebody else is not the installation issue');
  assert.equal(none.calls.filter((c) => c.url.includes('/issues/7/comments')).length, 1);
  const api = await of({ issues: [{ ...issues[0], body: startedBody('routines-api') }], comments: [{ user: { login: 'alice' }, body: mark }] });
  assert.equal(api.ai, undefined);
  assert.equal(api.calls.some((c) => c.url.includes('/comments')), false);
  // the sign-in lives while the AI step waits, and ends once it is done
  assert.equal((await none.h.req('GET', '/api/projects/proj/progress', { token: none.token })).status, 200);
  const done = await of({ comments: [{ user: { login: 'alice' }, body: mark }] });
  assert.equal((await done.h.req('GET', '/api/projects/proj/progress', { token: done.token })).status, 401);
});

test('T80f (#751): an installation issue of a stranger does not decide the steps; the owner\'s wins; a collaborator\'s still counts', async () => {
  assert.deepEqual([...WORKER_ASSOCIATIONS], [...CI_ASSOCIATIONS]);
  const title = `${START_TITLE_PREFIX} Install teamwain`;
  const stranger = { number: 9, title, body: startedBody('routines-api'), user: { login: 'mallory' }, author_association: 'NONE' };
  const own = { number: 7, title, body: startedBody('chat-task'), user: { login: 'alice' } };
  const helper = { number: 8, title, body: startedBody('chat-task'), user: { login: 'bob' }, author_association: 'COLLABORATOR' };
  const of = async (issues) => {
    const h = harness({ gh: { issues } });
    const { token } = await signIn(h);
    return (await (await h.req('GET', '/api/projects/proj/progress', { token })).json()).steps.map((s) => `${s.id}:${s.state}`);
  };
  assert.ok((await of([stranger])).includes('issue:pending'), 'a stranger alone is no installation issue');
  assert.ok((await of([stranger, own])).includes('ai:pending'), 'a newer issue of a stranger does not hide the AI step');
  assert.ok((await of([stranger, helper])).includes('ai:pending'), 'a collaborator may start the installation, as before');
});

test('T80f (#751): the hourly routine of every language writes the mark of the Worker once, into the installation issue', () => {
  for (const l of ['cs', 'en', 'de']) {
    const text = readFileSync(new URL(`../../../templates/${l}/routines/hodinova.md`, import.meta.url), 'utf8');
    assert.ok(text.includes(`     ${AI_CONNECTED_MARK}\n`), `${l}: the comment`);
    assert.ok(text.includes(`\`${START_TITLE_PREFIX}\``), `${l}: the issue`);
    assert.match(text, /podruhé nepiš nic|write nothing a second time|schreibe kein zweites Mal/, `${l}: never twice`);
  }
});
