// Wizard backend (T101h, #1167): the last conditions before ORG_PROJECTS is switched on: questions to GitHub are remembered for a minute, a skipped run hides no failure, a renamed account, a project handed over. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { FAILED, OPEN_STATES } from '../../../worker/src/github.mjs';
import { ASK_MAX, HOLD_MS, KNOWN_MS } from '../../../worker/src/org.mjs';
import draft from '../../../wizard/js/draft.js';
import model from '../../../wizard/js/model.js';
import worker from '../../../worker/src/index.mjs';
import project from '../../../wizard/js/project.js';
import { fakeGitHub, fakeKv, harness, makeEnv, signIn, USER_ID } from './worker-harness.mjs';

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
  test('the running Worker keeps the memory between requests; two companies with a project of the same name do not share it', async () => {
    const github = fakeGitHub({ accounts: {}, permissions: { bob: 'write' }, company: () => ({}), issues: [issue({ user: { login: 'bob' } })], run: { status: 'in_progress', conclusion: null, created_at: AT } }), real = globalThis.fetch, allow = { limit: async () => ({ success: true }) };
    const env = makeEnv({ ORG_PROJECTS: 'on', SESSIONS: fakeKv(), RATE_LIMIT: allow, DESK_LIMIT: allow, INVITE_LIMIT: allow }); globalThis.fetch = github.fetch;
    const h = { req: (method, path, { body, token, cookie, origin = env.WIZARD_ORIGIN } = {}) => worker.fetch(new Request(`https://api.example.test${path}`, { method, headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) }), env, { waitUntil() {} }) };
    try {
      const { token } = await signIn(h), look = async (repo) => (await h.req('GET', `/api/projects/${encodeURIComponent(repo)}/progress`, { token })).status;
      for (let i = 0; i < 3; i += 1) assert.equal(await look('Memory-Firm/objednavky'), 200); assert.equal(asked(github.calls), 1); await look('Other-Firm/objednavky'); assert.equal(asked(github.calls), 2);
    } finally { globalThis.fetch = real; }
  });
  test('the lookup of whoever comes back remembers too', async () => {
    const o = await open({ issues: [issue({ user: { login: 'bob' } })], permissions: { bob: 'write' }, configExists: true }, { env: { ORG_PROJECTS: 'on', HANDOVER: 'on' } }); for (let i = 0; i < 4; i += 1) assert.equal((await o.lookup()).body.installed, true); assert.equal(asked(o.calls), 1);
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
  test('a whole page of skipped runs hides neither a failure nor a newer try; an ordinary question downloads one run', async () => {
    const skipped = Array(30).fill(run('skipped')), say = async (runs) => { const o = await open({ issues: [issue({ author_association: 'OWNER' })], runs }, { company: false }); return [step(await o.progress('proj'), 'install'), o.calls.filter((c) => /runs\?per_page=20$/.test(c.url)).length]; };
    assert.deepEqual([await say([...skipped, run('failure')]), await say([...skipped, run(null), run('failure')]), await say([run('failure')])], [['failed', 1], ['running', 1], ['failed', 0]]);
  });
  test('every way to fail and every state under way is found behind a whole page of skipped runs; the newest one decides', async () => {
    const skipped = Array(20).fill(run('skipped')), older = '2026-12-26T10:00:01Z', newer = '2026-12-26T10:05:00Z', say = async (runs) => step(await (await open({ issues: [issue({ author_association: 'OWNER' })], runs: [...skipped, ...runs] }, { company: false })).progress('proj'), 'install');
    for (const how of FAILED) {
      assert.equal(await say([run(how)]), 'failed', how);
      for (const status of OPEN_STATES) assert.equal(await say([run(null, { status, created_at: newer }), run(how, { created_at: older })]), 'running', `${status} after ${how}`);
      assert.equal(await say([run(how, { created_at: newer }), run(null, { status: 'queued', created_at: older })]), 'failed', `${how} is newer`);
    }
  });
  test('T140: an older run that was started again is under way, also behind a page of skipped ones', async () => {
    const again = run(null, { created_at: AT, run_started_at: '2026-12-26T10:09:00Z' }), failed = run('failure', { created_at: '2026-12-26T10:05:00Z', run_started_at: '2026-12-26T10:05:00Z' }), say = async (n, runs) => step(await (await open({ issues: [issue({ author_association: 'OWNER' })], runs: [...Array(n).fill(run('skipped')), ...runs] }, { company: false })).progress('proj'), 'install');
    for (const n of [1, 20]) { assert.equal(await say(n, [failed, again]), 'running', `${n}`); assert.equal(await say(n, [failed, { ...again, run_started_at: AT }]), 'failed', `${n}: not started again`); }
  });
  test('the search behind the page is remembered for a minute, so a page left open stays under the limit of GitHub', async () => {
    const o = await open({ issues: [issue({ author_association: 'OWNER' })], runs: [...Array(20).fill(run('skipped')), run('cancelled')] }, { company: false }), far = () => o.calls.filter((c) => /runs\?status=(?!success)/.test(c.url)).length, all = OPEN_STATES.length + FAILED.length;
    for (let i = 0; i < 10; i += 1) { assert.equal(step(await o.progress('proj'), 'install'), 'failed'); o.wait(3000); } assert.equal(far(), all);
    await o.progress('other'); assert.equal(far(), 2 * all, 'another project has its own'); o.wait(KNOWN_MS); await o.progress('proj'); assert.equal(far(), 3 * all);
  });
  test('an open run is found however far it stands, and only a few runs are downloaded', async () => {
    for (const status of OPEN_STATES) { const o = await open({ issues: strangers(20), runs: [...Array(150).fill(run('skipped')), { status, conclusion: null }] }); assert.deepEqual(await o.start(), { status: 502, body: { error: 'issues' } }, status); assert.ok(o.calls.filter((c) => c.url.includes('/runs?')).every((c) => Number(new URL(c.url).searchParams.get('per_page')) <= 5)); }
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

describe('strangers cannot hold the start back for ever', () => {
  const by = (login, over = {}) => ({ status: 'in_progress', conclusion: null, created_at: AT, actor: { login }, ...over }), many = { issues: strangers(20) }, WAIT = { status: 502, body: { error: 'issues' } };
  test('a run of somebody who may not write holds nothing, one of a colleague always does', async () => {
    assert.equal((await (await open({ ...many, runs: [by('cizi0'), by('cizi1')] })).start()).status, 201);
    const o = await open({ ...many, permissions: { bob: 'write' }, runs: [by('cizi0'), by('bob')] }); assert.deepEqual(await o.start(), WAIT); o.wait(HOLD_MS * 2); assert.deepEqual(await o.start(), WAIT, 'an installation of a colleague is never doubled');
  });
  test('runs nobody can tell the owner of hold it for HOLD_MS and no longer, however often it is tried', async () => {
    for (const runs of [[by('')], Array.from({ length: 9 }, (_, i) => by(`dav${i}`))]) {
      const o = await open({ ...many, runs }); for (let i = 0; i < 4; i += 1) { assert.deepEqual(await o.start(), WAIT); o.wait(HOLD_MS / 4 - 1); } assert.deepEqual(await o.start(), WAIT); o.wait(4); assert.equal((await o.start()).status, 201);
    }
  });
  test('a time that cannot be written down (two writes in a second) = the start waits, it does not break', async () => {
    const o = await open({ ...many, runs: [by('')] }), put = o.h.kv.put; o.h.kv.put = async (k, ...rest) => { if (k.startsWith('held:')) throw new Error('KV PUT failed: 429'); return put(k, ...rest); };
    const lines = [], print = console.log; console.log = (l) => lines.push(l); try { assert.deepEqual(await o.start(), WAIT); } finally { console.log = print; } assert.equal(lines.filter((l) => l.includes('"evt":"hold-not-written"')).length, 1, 'the log shows it'); o.h.kv.put = put; assert.deepEqual(await o.start(), WAIT, 'now it is written'); o.wait(HOLD_MS); assert.equal((await o.start()).status, 201);
  });
  test('new strangers in the middle of the start: the same limit', async () => {
    let n = 1000; const o = await open({ issues: [] }); o.github.before = (method, rest) => { if (method === 'POST' && rest === '/issues') o.github.issues = Array.from({ length: ASK_MAX + 1 }, (_, i) => issue({ number: n += 1, user: { login: `novy${n}-${i}` } })).reverse(); };
    assert.deepEqual(await o.start(), WAIT); o.wait(HOLD_MS); o.github.issues = []; assert.equal((await o.start()).status, 201);
  });
  test('no installation runs longer than the limit', () => assert.ok(HOLD_MS >= Number(/timeout-minutes: (\d+)/.exec(readFileSync(new URL('../../../core/template/bootstrap.mjs', import.meta.url), 'utf8'))[1]) * 60_000));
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
  test('back under the new name: the started project and its page go on; the old name in other hands is somebody else', () => {
    const at = (login, uid, p = {}) => { const s = { ...model.initialState('cs'), solo: true, uid: 0 }; Object.assign(s.project, { name: 'proj', started: 'proj', startedBy: 'alice', startedUid: 5, ...p }); draft.signedIn(s, { login, uid }); return [draft.isMine(s), s.project.startedBy]; };
    assert.deepEqual([at('alice-new', 5), at('alice', 6), at('alice', 5), at('alice', undefined), at('Alice', 5, { startedUid: 0 }), at('petr', 6, { startedUid: 0 })], [[true, 'alice-new'], [false, 'alice'], [true, 'alice'], [true, 'alice'], [true, 'Alice'], [false, 'alice']]);
    const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; }, win = { sessionStorage: store(), localStorage: store(), location: { hash: '' } }, s = { ...model.initialState('cs'), solo: true, uid: 5, login: 'alice' }; Object.assign(s.project, { name: 'proj', started: 'proj', startedAi: 'claude', startedBy: 'alice', startedUid: 5 }); draft.save(win, s, 1000);
    const back = model.initialState('cs'); draft.apply(back, draft.read(win, 1001)); draft.signedIn(back, { login: 'alice-new', uid: 5 }); assert.deepEqual([back.project.started, draft.isMine(back), draft.startedElsewhere(win, back, 'claude', 1001)], ['proj', true, true]);
  });
  test('the project of anybody else stays "moved", whatever its name is', async () => {
    for (const account of [{ type: 'User', id: 2 }, { type: 'Organization', id: 900 }, { type: 'User' }]) assert.deepEqual(await (await open({ movedTo: 'alice-new', account }, { env: {}, company: false })).progress('proj'), { status: 409, body: { error: 'repo-moved' } });
    assert.deepEqual(await (await open({ company: () => ({ owner: { login: 'jina', id: USER_ID, type: 'Organization' } }) })).progress(), { status: 409, body: { error: 'repo-moved' } }, 'a company never becomes the person');
  });
});

describe('the old name in the hands of somebody else', () => {
  const env = { COPILOT_RELAY: 'on', RUNNER_REG: 'on' }, taken = { account: { type: 'User', id: 2 } }, ways = [['GET', '/api/projects/proj/progress'], ['GET', '/api/projects/proj/lookup'], ['POST', '/api/projects', { repo: 'proj', answers: { aiMode: 'chat-task' } }], ['POST', '/api/copilot/authorize', { repo: 'alice/proj' }], ['GET', '/api/copilot/status?repo=alice%2Fproj'], ['POST', '/api/runner/registration-token', { repo: 'alice/proj' }]];
  test('the number of the account decides, not the name: nothing is let through, a new sign-in is asked for', async () => {
    for (const [method, path, body] of ways) { const o = await open(taken, { env, company: false }); assert.deepEqual(await o.ask(method, path, body), { status: 401, body: { error: 'renamed' } }, path); assert.ok(!o.calls.some((c) => c.method === 'POST' || c.url.endsWith('/installation')), path); }
  });
  test('without a number, of the sign-in or of the owner, the name decides as before', async () => {
    for (const gh of [{ ...taken, userId: undefined }, {}]) { const o = await open(gh, { env, company: false }); assert.equal((await o.progress('proj')).status, 200); assert.equal((await o.start('proj')).status, 201); }
    assert.equal((await (await open({ account: { type: 'User', id: USER_ID } }, { env, company: false })).start('proj')).status, 201, 'the same number');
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
  test('the person only renamed their account: a new sign-in is asked for here too', async () => {
    for (const [method, path, body] of [['POST', '/api/copilot/authorize', { repo: 'alice/proj' }], ['GET', '/api/copilot/status?repo=alice%2Fproj'], ['POST', '/api/runner/registration-token', { repo: 'alice/proj' }]]) assert.deepEqual(await (await open({ movedTo: 'alice-new', account: { type: 'User', id: USER_ID } }, { env, company: false })).ask(method, path, body), { status: 401, body: { error: 'renamed' } }, path);
  });
});

test('every refusal of the start has its own sentence, none is "check your connection"', () => {
  const say = (code, status, company) => project.problemOf({ code, status }, company);
  assert.deepEqual([say('issues', 502), say('issues', 502, 'x'), say('repo-moved', 409), say('repo-moved', 409, 'x'), say('not-a-company', 409, 'x')], ['err.starting', 'err.starting', 'err.repo', 'owner.err.moved', 'owner.account.unknown']);
  assert.equal(say('', 0), 'err.network');
});
