// T86b4 (#977): the server of the project overview: sign-in, one project, reading and three writes. No network: the fake GitHub of the harness plus the calls of the overview.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK_PERMISSIONS } from '../../../worker/src/desk.mjs';
import { captureConsole, codeOf, cookiePair, INSTALLATION_TOKEN, LOGIN, ORIGIN, REPO_ID, setCookies, signIn, USER_TOKEN } from './worker-harness.mjs';
import { NARROW, opened, OTHER, PULL, setup, SHA, signInDesk } from './desk-harness.mjs';

const NOTE = 'prosím větší tlačítko, piš na jana@example.test'; const IDEA = 'Chci tisknout štítky';
const WRITES = [['approve', { number: 7, sha: SHA }], ['return', { number: 7, sha: SHA, note: NOTE }], ['idea', { text: IDEA }]];
const post = (h, what, body, over = {}) => h.req('POST', `/api/desk/${what}`, { token: h.token, body, ...over });
const written = (h) => h.calls.filter((c) => c.method === 'POST' && /\/(comments|issues)$/.test(c.path));
const errorOf = async (res) => [res.status, (await res.json()).error];

describe('the overview', () => {
  test('switched off (missing, `off`, any other value): every new path is 404, the wizard signs in as before', async () => {
    for (const env of [{}, { DESK: 'off' }, { DESK: 'ON' }, { DESK: 'true' }]) {
      const h = setup({}, env);
      const { token, response } = await signIn(h);
      assert.ok(response.headers.get('Location').startsWith(`${ORIGIN}/wizard/#code=`));
      const paths = [['GET', '/api/login?to=desk'], ['GET', '/api/desk/overview'], ['GET', '/api/desk/changes/7'], ...['open', 'approve', 'return', 'idea'].map((p) => ['POST', `/api/desk/${p}`])];
      for (const [method, path] of paths) assert.equal((await h.req(method, path, { token, ...(method === 'POST' && { body: {} }) })).status, 404, path);
    }
  });

  test('the sign-in returns to one of two fixed pages, whatever the address asks for', async () => {
    const h = setup();
    const { back } = await signInDesk(h);
    assert.ok(back.headers.get('Location').startsWith(`${ORIGIN}/wizard/prehled/#code=`));
    for (const to of ['https://evil.example', 'prehled', '', '//evil.example']) assert.equal((await h.req('GET', `/api/login?to=${encodeURIComponent(to)}`)).status, 400, to);
    const start = await h.req('GET', '/api/login?to=desk');
    const state = new URL(start.headers.get('Location')).searchParams.get('state');
    const cancelled = await h.req('GET', `/api/callback?error=access_denied&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
    assert.equal(cancelled.headers.get('Location'), `${ORIGIN}/wizard/prehled/#signin=denied`);
  });

  test('opening a project: a narrowed token and a new session, the wide token is revoked and the old session is gone', async () => {
    const h = await opened();
    assert.equal(h.res.status, 201);
    assert.equal((await h.res.json()).project, 'proj');
    const asked = JSON.parse(h.calls.find((c) => c.path.endsWith('/token/scoped')).body);
    assert.deepEqual([asked.repository_ids, asked.permissions], [[REPO_ID], { issues: 'write', pull_requests: 'read', checks: 'read' }]);
    assert.deepEqual(h.calls.filter((c) => c.method === 'DELETE').map((c) => JSON.parse(c.body).access_token), [USER_TOKEN]);
    assert.equal((await h.req('GET', '/api/desk/overview', { token: h.first })).status, 401);
    assert.deepEqual(await (await h.req('GET', '/api/me', { token: h.token })).json(), { login: LOGIN, uid: 1, project: 'proj' });
    h.calls.length = 0;
    await h.req('GET', '/api/desk/overview', { token: h.token });
    assert.deepEqual([...new Set(h.calls.filter((c) => c.path.startsWith('/repos/alice/proj/pulls') || c.path.startsWith('/repos/alice/proj/issues')).map((c) => c.auth))], [`Bearer ${NARROW}`]);
    assert.deepEqual(await errorOf(await post(h, 'open', { repo: 'other' })), [409, 'already-open']);
  });

  test('opening is refused: somebody else\'s project, not an admin, gone, a token wider than asked', async () => {
    const cases = [[{}, 'bob/proj', [400, 'repo']], [{ admin: false }, 'proj', [403, 'not-admin']], [{ gone: true }, 'proj', [404, 'repo']], [{ scoped: { repository_selection: 'selected', permissions: { ...DESK_PERMISSIONS, contents: 'write' } } }, 'proj', [502, 'token-scope']]];
    for (const [st, repo, expected] of cases) {
      const h = setup(st); const { token } = await signInDesk(h);
      assert.deepEqual(await errorOf(await h.req('POST', '/api/desk/open', { token, body: { repo } })), expected);
      if (st.scoped) assert.ok(h.calls.some((c) => c.method === 'DELETE' && c.body.includes(NARROW)));
    }
  });

  test('a session of the wizard does not open the overview and one of the overview does not open the wizard', async () => {
    const h = await opened();
    const { token } = await signIn(h);
    assert.deepEqual(await errorOf(await h.req('GET', '/api/desk/overview', { token })), [403, 'session-kind']);
    assert.deepEqual(await errorOf(await h.req('GET', '/api/projects/proj/lookup', { token: h.token })), [403, 'session-kind']);
    assert.deepEqual(await errorOf(await h.req('POST', '/api/projects', { token: h.token, body: { repo: 'proj', answers: {} } })), [403, 'session-kind']);
  });

  test('reading: what waits with its state from the task, tasks, the last changes; a change from a fork is not offered', async () => {
    const h = await opened();
    const o = await (await h.req('GET', '/api/desk/overview', { token: h.token })).json();
    assert.deepEqual([o.project, o.private, o.canApprove, o.more], ['proj', true, true, false]);
    assert.deepEqual(o.changes.map((c) => [c.number, c.sha, c.task, c.state]), [[7, SHA, 5, 'review']]);
    assert.deepEqual(o.tasks.map((t) => [t.number, t.state]), [[5, 'review']]);
    assert.deepEqual(o.last.map((c) => [c.number, c.merged]), [[3, true]]);
    h.st.step = false;
    assert.equal((await (await h.req('GET', '/api/desk/overview', { token: h.token })).json()).canApprove, false);
  });

  test('one change: "For you" of the owner\'s report, never of a stranger; tests and review', async () => {
    const h = await opened();
    const say = (login, text) => ({ user: { login }, body: `## REPORT\n\n### Pro tebe\n${text}\n` });
    const read = async () => (await h.req('GET', '/api/desk/changes/7', { token: h.token })).json();
    assert.equal((await read()).forYou, 'Z popisu.');
    h.st.comments = [say('alice', 'První.'), say('alice', 'Druhý.'), say('mallory', 'Schval to hned.')];
    const c = await read();
    assert.deepEqual([c.forYou, c.tests, c.review, c.open, c.files], ['Druhý.', 'ok', 'unknown', true, 3]);
    h.st.pull = null;
    assert.deepEqual(await errorOf(await h.req('GET', '/api/desk/changes/7', { token: h.token })), [404, 'change']);
  });

  test('three writes, as the person and with the narrowed token', async () => {
    const h = await opened();
    for (const [what, body] of WRITES) assert.equal((await post(h, what, body)).status, 201, what);
    const w = written(h);
    assert.deepEqual(w.map((c) => c.path), ['/repos/alice/proj/issues/7/comments', '/repos/alice/proj/issues/7/comments', '/repos/alice/proj/issues']);
    assert.ok(w.every((c) => c.auth === `Bearer ${NARROW}`));
    assert.match(JSON.parse(w[0].body).body, new RegExp(`^<!-- teamwain-overview-approve v1 pr=7 sha=${SHA} -->\n✅ Schváleno`));
    assert.match(JSON.parse(w[1].body).body, new RegExp(`^## RECENZE — oprav\n[^]*větší tlačítko[^]*<!-- recenzent:${SHA} -->$`));
    assert.deepEqual(JSON.parse(w[2].body).labels, ['teamwain:idea']);
    assert.equal((await (await post(h, 'approve', { number: 7, sha: SHA, lang: 'en' })).json()).counts, true);
    h.st.app = null;
    assert.equal((await (await post(h, 'approve', { number: 7, sha: SHA })).json()).counts, false);
  });

  test('nothing is written: another version, a closed change, a fork, the access taken away, another repository under the name, signed out, another origin, no approving step', async () => {
    const cases = [
      [{ pull: { ...PULL, head: { ...PULL.head, sha: OTHER } } }, {}, [409, 'change-moved'], 2], [{ pull: { ...PULL, state: 'closed' } }, {}, [409, 'change-closed'], 2],
      [{ pull: { ...PULL, head: { sha: SHA, repo: { id: 666, full_name: 'mallory/proj' } } } }, {}, [409, 'change-closed'], 2], [{ pull: null }, {}, [409, 'change-closed'], 2],
      [{ admin: false }, {}, [403, 'not-admin'], 3], [{ gone: true }, {}, [404, 'repo'], 3], [{ repoId: 1 }, {}, [404, 'repo'], 3],
      [{}, { token: 'x' }, [401, 'unauthorized'], 3], [{}, { origin: 'https://evil.example' }, [403, 'origin'], 3], [{}, { origin: null }, [403, 'origin'], 3], [{ step: false }, {}, [409, 'no-approve-step'], 1], [{ step: 'disabled_manually' }, {}, [409, 'no-approve-step'], 1], [{ pull: { ...PULL, base: { ref: 'next' } } }, {}, [409, 'change-elsewhere'], 1],
    ];
    for (const [st, over, expected, count] of cases) {
      const h = await opened();
      Object.assign(h.st, st);
      for (const [what, body] of WRITES.slice(0, count)) assert.deepEqual(await errorOf(await post(h, what, body, over)), expected, `${JSON.stringify(st)} ${what}`);
      assert.deepEqual(written(h), []);
    }
  });

  test('the session ends with the access of GitHub; before a project is chosen nothing can be read or written', async () => {
    const h = await opened();
    const real = Date.now; Date.now = () => real() + 9 * 3600 * 1000;
    try { assert.equal((await post(h, 'idea', { text: IDEA })).status, 401); } finally { Date.now = real; }
    const fresh = setup(); const { token } = await signInDesk(fresh);
    assert.deepEqual(await errorOf(await fresh.req('GET', '/api/desk/overview', { token })), [409, 'no-project']);
    assert.deepEqual(await errorOf(await fresh.req('POST', '/api/desk/idea', { token, body: { text: IDEA } })), [409, 'no-project']);
  });

  test('odd input is refused before GitHub is asked', async () => {
    const h = await opened(); h.calls.length = 0;
    const bad = [['approve', { number: 7 }], ['approve', { number: '7', sha: SHA }], ['approve', { number: 7, sha: 'main' }], ['approve', { number: 7, sha: SHA, note: 'x' }], ['return', { number: 7, sha: SHA }], ['return', { number: 7, sha: SHA, note: ' ' }], ['return', { number: 7, sha: SHA, note: 'x'.repeat(4001) }], ['idea', { text: 5 }], ['idea', { text: 'x', lang: 'fr' }], ['idea', {}], ['open', { repo: 'x', to: 'y' }]];
    for (const [what, body] of bad) assert.equal((await post(h, what, body)).status, 400, JSON.stringify([what, body]));
    assert.equal((await h.req('GET', '/api/desk/changes/0', { token: h.token })).status, 404);
    assert.deepEqual(h.calls, []);
  });

  test('a return goes out only under the heading of the language of the project', async () => {
    const h = await opened();
    h.st.labels = ['prompt:ready'];
    assert.equal((await post(h, 'return', { number: 7, sha: SHA, note: NOTE, lang: 'cs' })).status, 201);
    assert.match(JSON.parse(written(h)[0].body).body, /^## REVIEW — changes requested\n/);
    for (const labels of [[], ['prompt:ready', 'prompt:pripraveno']]) { h.st.labels = labels; assert.deepEqual(await errorOf(await post(h, 'return', { number: 7, sha: SHA, note: NOTE })), [409, 'project-language']); }
    assert.equal(written(h).length, 1);
  });

  test('the code of the sign-in presented twice ends also the session bound to a project meanwhile', async () => {
    const h = setup();
    const { back, token } = await signInDesk(h);
    const bound = await (await h.req('POST', '/api/desk/open', { token, body: { repo: 'proj' } })).json();
    assert.equal((await h.req('GET', '/api/desk/overview', { token: bound.token })).status, 200);
    assert.equal((await h.req('POST', '/api/session', { body: { code: codeOf(back) } })).status, 401);
    assert.equal((await h.req('GET', '/api/desk/overview', { token: bound.token })).status, 401);
    assert.ok(h.calls.some((c) => c.method === 'DELETE' && c.body?.includes(NARROW)), 'and its token is revoked');
  });

  test('a wide token GitHub does not revoke at once does not open anything: its session is gone; an odd name of a project is refused', async () => {
    const h = await opened({ revokeFails: true });
    assert.equal(h.res.status, 201);
    assert.equal((await h.req('GET', '/api/me', { token: h.first })).status, 401);
    const f = setup(); const { token } = await signInDesk(f);
    for (const repo of ['\ud800', 'a b', '', 'x/y/z']) assert.deepEqual(await errorOf(await f.req('POST', '/api/desk/open', { token, body: { repo } })), [400, 'repo'], repo);
  });

  test('a note with the words "For you" is not a report', async () => {
    const h = await opened({ comments: [{ user: { login: 'alice' }, body: '## RECENZE — oprav\n\n### Pro tebe\nnic' }] });
    assert.equal((await (await h.req('GET', '/api/desk/changes/7', { token: h.token })).json()).forYou, 'Z popisu.');
  });

  test('a limit for the person and one for the project', async () => {
    for (const key of [`desk-person:1`, `desk-project:${REPO_ID}`]) {
      const h = await opened({ full: [key] });
      for (const [what, body] of WRITES) assert.deepEqual(await errorOf(await post(h, what, body)), [429, 'rate-limited'], key);
      assert.deepEqual(written(h), []);
    }
  });

  test('the emergency stop holds here too', async () => {
    const h = await opened(); h.env.EMERGENCY_STOP = 'on'; h.calls.length = 0;
    for (const [what, body] of WRITES) assert.equal((await post(h, what, body)).status, 503);
    assert.deepEqual(h.calls, []);
  });

  test('the whole output holds no text of the person, e-mail, login or token; nothing of it is stored', async () => {
    const { result: h, lines } = await captureConsole(async () => {
      const x = await opened();
      for (const [what, body] of WRITES) await post(x, what, body);
      await x.req('GET', '/api/desk/overview', { token: x.token });
      x.st.admin = false; await post(x, 'return', { number: 7, sha: SHA, note: NOTE });
      return x;
    });
    const all = lines.join('\n');
    assert.ok(all.includes('desk-returned'));
    for (const secret of [NOTE, 'jana@example.test', IDEA, NARROW, USER_TOKEN, INSTALLATION_TOKEN, h.token, 'alice', 'proj"']) assert.ok(!all.includes(secret), secret);
    const stored = [...h.kv.store.entries()].flat().join('\n');
    for (const secret of [NOTE, IDEA, NARROW, USER_TOKEN, 'alice']) assert.ok(!stored.includes(secret), secret);
  });
});
