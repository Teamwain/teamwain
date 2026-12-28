// Wizard backend (T101h, #1167): the last conditions before ORG_PROJECTS is switched on: questions to GitHub are remembered for a minute, a skipped run hides no failure, a renamed account, a project handed over. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { OPEN_STATES } from '../../../worker/src/github.mjs';
import { ASK_MAX, KNOWN_MS } from '../../../worker/src/org.mjs';
import project from '../../../wizard/js/project.js';
import { harness, signIn, USER_ID } from './worker-harness.mjs';

const FIRM = 'Pekarna-Novak', REPO = `${FIRM}/objednavky`, ACCOUNTS = { 'pekarna-novak': { login: FIRM, id: 900, type: 'Organization' } }, AT = '2026-12-26T10:00:00Z';
const issue = (over = {}) => ({ number: 3, title: `${START_TITLE_PREFIX} x`, state: 'open', user: { login: 'alice' }, author_association: 'NONE', created_at: AT, body: '### AI mode\n\nchat-task\n', ...over });
const strangers = (n) => Array.from({ length: n }, (_, i) => issue({ number: 200 - i, user: { login: `cizi${i}` } }));
async function open(gh = {}, { env = { ORG_PROJECTS: 'on' }, company = true } = {}) {
  let clock = Date.parse('2026-12-27T08:00:00Z');
  const github = { accounts: ACCOUNTS, permissions: {}, ...(company ? { company: () => ({}) } : {}), ...gh }, h = harness({ gh: github, env, now: () => clock }), { token } = await signIn(h); h.github.calls.length = 0;
  const ask = async (method, path, body) => { const r = await h.req(method, path, { token, body }); return { status: r.status, body: r.status === 204 ? null : await r.json() }; };
  return { h, github, ask, calls: h.github.calls, wait: (ms) => { clock += ms; }, progress: (repo = REPO) => ask('GET', `/api/projects/${encodeURIComponent(repo)}/progress`), lookup: (repo = REPO) => ask('GET', `/api/projects/${encodeURIComponent(repo)}/lookup`), start: (repo = REPO) => ask('POST', '/api/projects', { repo, answers: { aiMode: 'chat-task' } }) };
}
const asked = (calls) => calls.filter((c) => c.url.endsWith('/permission')).length, step = (r, id) => r.body.steps.find((s) => s.id === id)?.state;

describe('questions about the rights of others', () => {
  test('the page asks every few seconds, GitHub is asked once a minute; whoever got the right meanwhile counts after it', async () => {
    const o = await open({ issues: [issue({ user: { login: 'bob' } })], permissions: { bob: 'read' }, run: { status: 'in_progress', conclusion: null, created_at: AT } });
    for (let i = 0; i < 10; i += 1) { assert.equal(step(await o.progress(), 'issue'), 'pending'); o.wait(3000); } assert.equal(asked(o.calls), 1);
    o.github.permissions.bob = 'write'; o.wait(KNOWN_MS); assert.equal(step(await o.progress(), 'issue'), 'done'); assert.equal(asked(o.calls), 2);
  });
  test('an hour of a page left open with many strangers stays far under the limit of GitHub', async () => {
    const o = await open({ issues: strangers(20), run: { status: 'completed', conclusion: 'skipped', created_at: AT } }); let most = 0;
    for (let i = 0; i < 20; i += 1) { const before = o.calls.length; await o.progress(); o.wait(3000); most = Math.max(most, o.calls.length - before); }
    assert.ok(o.calls.length < 20 * 8 + 20, `${o.calls.length} calls in a minute`); assert.ok(asked(o.calls) <= 20, 'each stranger once'); assert.ok(most <= 8 + 2 * ASK_MAX);
  });
  test('what starts an installation never believes what is remembered; another project neither', async () => {
    const o = await open({ issues: [issue({ user: { login: 'bob' } })], permissions: { bob: 'write' }, run: { status: 'in_progress', conclusion: null, created_at: AT } }); await o.progress(); o.github.permissions.bob = 'read';
    assert.equal((await o.start()).status, 201, 'bob may write no more, so the issue is of a stranger'); const before = asked(o.calls); await o.progress(`${FIRM}/other`); assert.ok(asked(o.calls) > before);
  });
  test('only behind the own right: whoever does not administer the project gets nothing', async () => {
    const o = await open({ issues: [issue({ user: { login: 'bob' } })], permissions: { bob: 'write' } }); await o.progress(); o.github.admin = false; assert.deepEqual(await o.progress(), { status: 403, body: { error: 'not-admin' } });
  });
});

describe('runs of the installation', () => {
  const run = (conclusion, over = {}) => ({ status: conclusion ? 'completed' : 'in_progress', conclusion, created_at: AT, ...over });
  test('a failed installation behind newer runs that were skipped is said, also in a project of the person', async () => {
    for (const [company, repo] of [[true, REPO], [false, 'proj']]) {
      const say = async (runs) => step(await (await open({ issues: [issue({ author_association: 'OWNER' })], runs }, { company })).progress(repo), 'install');
      assert.equal(await say([run('skipped'), run('skipped'), run('failure')]), 'failed', repo); assert.equal(await say([run('skipped'), run(null), run('failure')]), 'running', 'a newer try is under way');
      assert.equal(await say([run('skipped')]), 'running', 'not registered yet'); assert.equal(await say([]), 'running'); assert.equal(await say([run('skipped'), run('failure', { created_at: '2026-12-26T09:00:00Z' })]), 'running', 'older than the issue');
    }
  });
  test('an open run is found however far it stands, and only a few runs are downloaded', async () => {
    for (const status of OPEN_STATES) { const o = await open({ issues: strangers(20), runs: [...Array(150).fill(run('skipped')), { status, conclusion: null }] }); assert.deepEqual(await o.start(), { status: 502, body: { error: 'issues' } }, status); assert.ok(o.calls.filter((c) => c.url.includes('/runs?')).every((c) => /per_page=1$/.test(c.url))); }
    assert.equal((await (await open({ issues: strangers(20), runs: Array(150).fill(run('skipped')) })).start()).status, 201);
  });
  test('an installation that ends or moves on while GitHub is being asked is not started again', async () => {
    const ends = await open({ issues: strangers(20), run: run(null) }); let seen = 0;
    ends.github.before = (_, rest) => { seen += rest.includes('/runs?'); if (seen === 2) ends.github.run = run('success'); };
    assert.deepEqual(await ends.start(), { status: 409, body: { error: 'already-started' } });
    const moves = await open({ issues: strangers(20), run: run(null, { status: 'queued' }) }); moves.github.before = (_, rest) => { if (rest.includes('status=queued')) moves.github.run = run(null); };
    assert.deepEqual(await moves.start(), { status: 502, body: { error: 'issues' } });
  });
});

describe('a new name of the account', () => {
  const RENAMED = { movedTo: 'alice-new', account: { type: 'User', id: USER_ID } };
  test('the person renamed it after the sign-in: a new sign-in is asked for instead of "moved" for ever', async () => {
    for (const how of ['progress', 'start', 'lookup']) {
      const o = await open(RENAMED, { env: {}, company: false }), r = await o[how]('proj'); assert.deepEqual(r, { status: 401, body: { error: 'renamed' } }, how); assert.equal((await o.lookup('proj')).status, 401, 'the old sign-in is over');
      assert.ok(o.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/token')), 'and taken back at GitHub'); assert.ok(!o.calls.some((c) => c.method === 'POST' && c.url.includes('/issues')));
      assert.equal(project.problemOf({ status: 401, code: 'renamed' }), 'err.expired');
    }
  });
  test('the project of anybody else stays "moved", whatever its name is', async () => {
    for (const account of [{ type: 'User', id: 2 }, { type: 'Organization', id: 900 }, { type: 'User' }]) assert.deepEqual(await (await open({ movedTo: 'alice-new', account }, { env: {}, company: false })).progress('proj'), { status: 409, body: { error: 'repo-moved' } });
    assert.deepEqual(await (await open({ company: () => ({ owner: { login: 'jina', id: USER_ID, type: 'Organization' } }) })).progress(), { status: 409, body: { error: 'repo-moved' } }, 'a company never becomes the person');
  });
});

describe('Copilot and the own server', () => {
  const env = { ORG_PROJECTS: 'on', COPILOT_RELAY: 'on', RUNNER_REG: 'on' }, moved = { movedTo: FIRM };
  test('a project handed over to a company is not the one that was named; the access can still be taken back', async () => {
    const o = await open(moved, { env, company: false });
    for (const [method, path] of [['POST', '/api/copilot/authorize'], ['POST', '/api/runner/registration-token']]) assert.deepEqual(await o.ask(method, path, { repo: 'alice/proj' }), { status: 403, body: { error: 'forbidden' } }, path);
    assert.equal((await o.ask('GET', '/api/copilot/status?repo=alice%2Fproj')).status, 403); assert.ok(!o.calls.some((c) => /registration-token|\/installation$/.test(c.url)));
    assert.equal((await o.ask('DELETE', '/api/copilot/authorize', { repo: 'alice/proj' })).status, 204);
  });
});

test('every refusal of the start has its own sentence, none is "check your connection"', () => {
  const say = (code, status, company) => project.problemOf({ code, status }, company);
  assert.deepEqual([say('issues', 502), say('issues', 502, 'x'), say('repo-moved', 409), say('repo-moved', 409, 'x'), say('not-a-company', 409, 'x')], ['err.starting', 'err.starting', 'err.repo', 'owner.err.moved', 'owner.account.unknown']);
  assert.equal(say('', 0), 'err.network');
});
