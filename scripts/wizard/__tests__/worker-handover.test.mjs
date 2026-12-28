// T73h (#843): the access the Worker lends to the browser of the person. No network: the fake GitHub of the harness plus the scoped token and the list of what it reaches.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../../worker/src/app.mjs';
import { HANDOVER_PERMISSIONS } from '../../../worker/src/projects.mjs';
import { json } from './helpers.mjs';
import { captureConsole, harness, LOGIN, ORIGIN, REPO_ID, signIn, USER_TOKEN } from './worker-harness.mjs';

const LENT = `ghu_${'L'.repeat(36)}`;
const PATH = '/api/projects/proj/handover';
const reply = (s, d, headers = {}) => new Response(d === undefined ? null : JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', ...headers } });
const NARROW = { repository_selection: 'selected', permissions: { issues: 'write', metadata: 'read' } };

/** `st`: installation (what GitHub says the token can do), repos (what it reaches), total (when the list is only its first page), status (of the scoped call), token, listStatus, other (what GitHub says to the narrowed token about another project) with otherHeaders. Lending is on unless `env` says otherwise. */
function setup(st = {}, gh = {}, env = { HANDOVER: 'on' }) {
  const h = harness({ gh, env });
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, method: init.method ?? 'GET', body: init.body ?? null, auth: init.headers?.Authorization });
    if (u.pathname === '/applications/Iv1.client/token/scoped') return st.status ? reply(st.status, {}) : reply(200, { token: st.token ?? LENT, installation: 'installation' in st ? st.installation : NARROW });
    if (u.pathname === '/user/installations/77/repositories') { const repos = st.repos ?? [REPO_ID]; return st.listStatus ? reply(st.listStatus, {}) : reply(200, { total_count: st.total ?? repos.length, repositories: repos.map((x) => (typeof x === 'object' ? x : { id: x })) }); }
    if (u.pathname === '/repos/jana/other/issues' || u.pathname === '/repos/jana/open/issues') { if (init.headers.Authorization !== `Bearer ${LENT}`) throw new Error('only the narrowed token is tried'); const status = st.other ?? 404; return status === 200 ? reply(200, []) : reply(status, {}, st.otherHeaders); }
    return h.github.fetch(url, init);
  };
  const app = createApp({ fetch, kv: h.kv, sink: console, sleep: async () => {}, limits: { general: async () => true } });
  const req = (method, path, { body, token, cookie, origin = ORIGIN } = {}) => app(new Request(`https://api.example.test${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }), ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
  }), h.env);
  return { ...h, app, req, calls };
}
const scoped = (h) => h.calls.filter((c) => c.path.endsWith('/token/scoped'));
const revoked = (h) => h.calls.filter((c) => c.method === 'DELETE' && c.path === '/applications/Iv1.client/token').map((c) => JSON.parse(c.body).access_token);

describe('lending the access', () => {
  test('one project, issues only, from the token of the person; the answer is not cached', async () => {
    const h = setup();
    const { token } = await signIn(h);
    const res = await h.req('POST', PATH, { token, body: {} });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { token: LENT });
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(JSON.parse(scoped(h)[0].body), { access_token: USER_TOKEN, target: LOGIN, repository_ids: [REPO_ID], permissions: { issues: 'write' } });
    assert.deepEqual(revoked(h), []);
  });

  test('nothing is issued: signed out, another origin, a project of somebody else, not an admin, not from the template, the app removed', async () => {
    const cases = [
      [{}, PATH, { token: '' }, 401], [{}, PATH, { origin: 'https://evil.example' }, 403], [{}, `/api/projects/${encodeURIComponent('bob/proj')}/handover`, {}, 400],
      [{ exists: false }, PATH, {}, 404], [{ admin: false }, PATH, {}, 403], [{ template: 'bob/other' }, PATH, {}, 403], [{ installed: false }, PATH, {}, 409],
    ];
    for (const [gh, path, over, status] of cases) {
      const h = setup({}, gh);
      const { token } = await signIn(h);
      const res = await h.req('POST', path, { token, body: {}, ...over });
      assert.equal(res.status, status, JSON.stringify([gh, path, over]));
      assert.ok(!(await res.text()).includes(LENT));
      assert.deepEqual(scoped(h), [], JSON.stringify([gh, path, over]));
    }
  });

  test('a text sent here by mistake is refused before any call to GitHub', async () => {
    const h = setup();
    const { token } = await signIn(h);
    const before = h.calls.length;
    assert.equal((await h.req('POST', PATH, { token, body: { text: 'popis' } })).status, 400);
    assert.equal(h.calls.length, before);
  });

  test('`privateOnly` (the description of a file): only into a project nobody else can read; without it a wish may go also into a public one', async () => {
    for (const [priv, body, status] of [[true, { privateOnly: true }, 201], [false, { privateOnly: true }, 409], ['unknown', { privateOnly: true }, 409], [false, {}, 201], [true, { privateOnly: 'yes' }, 400]]) {
      const h = setup({}, { private: priv });
      const { token } = await signIn(h);
      const res = await h.req('POST', PATH, { token, body });
      assert.equal(res.status, status, JSON.stringify([priv, body]));
      if (status === 409) assert.deepEqual(await res.json(), { error: 'project-public' });
      assert.equal(scoped(h).length, status === 201 ? 1 : 0);
    }
  });

  const OTHER = { id: 7, private: true, full_name: 'jana/other' }, OPEN = { id: 8, private: false, full_name: 'jana/open' };
  test('T127: the app in several projects: GitHub may list all of them, so the narrowed token is tried on another one and has to be refused there', async () => {
    const cases = [
      [[REPO_ID, OTHER], 404, 'GET /repos/jana/other/issues'], [[OPEN, REPO_ID, OTHER], 403, 'GET /repos/jana/other/issues'], [[OPEN, REPO_ID], 403, 'POST /repos/jana/open/issues'],
      [[REPO_ID, { ...OTHER, archived: true }], 404, 'GET /repos/jana/other/issues'], // an archived private one can still be read by whoever may
      [[{ id: 9, private: false, full_name: 'jana/old', archived: true }, { id: 10, private: true, full_name: 'jana/quiet', has_issues: false }, REPO_ID, OPEN], 404, 'POST /repos/jana/open/issues'],
    ];
    for (const [repos, other, tried] of cases) {
      const h = setup({ repos, other }), { token } = await signIn(h), res = await h.req('POST', PATH, { token, body: {} });
      assert.equal(res.status, 201, tried); assert.deepEqual(await res.json(), { token: LENT });
      const [call, ...more] = h.calls.filter((c) => /^\/repos\/jana\/(?:other|open)\//.test(c.path)); assert.equal(`${call.method} ${call.path}`, tried); assert.deepEqual(more, []);
      assert.equal(call.body, tried.startsWith('POST') ? '{}' : null, 'an issue without a title is never made'); assert.deepEqual(revoked(h), []);
    }
  });

  const wide = {
    'more permissions': { installation: { ...NARROW, permissions: { ...NARROW.permissions, actions: 'read' } } },
    'metadata: write': { installation: { ...NARROW, permissions: { issues: 'write', metadata: 'write' } } },
    'issues: read': { installation: { ...NARROW, permissions: { issues: 'read' } } },
    'no issues at all': { installation: { ...NARROW, permissions: { metadata: 'read' } } },
    'all repositories': { installation: { ...NARROW, repository_selection: 'all' } },
    'no word about the permissions': { installation: null },
    'two repositories': { repos: [REPO_ID, 7] },
    'more repositories than the list shows': { total: 2 },
    'another repository': { repos: [7] },
    'another repository, and GitHub refuses it': { repos: [OTHER] },
    'another project can be read': { repos: [REPO_ID, OTHER], other: 200 },
    'another public project can be written into': { repos: [REPO_ID, OPEN], other: 422 },
    'GitHub fails when another project is tried': { repos: [REPO_ID, OTHER], other: 500 },
    'too many questions, not a refusal (no more left)': { repos: [REPO_ID, OTHER], other: 403, otherHeaders: { 'x-ratelimit-remaining': '0' } },
    'too many questions, not a refusal (come later)': { repos: [REPO_ID, OPEN], other: 403, otherHeaders: { 'retry-after': '60' } },
    'the only other project is archived, there GitHub refuses everybody': { repos: [REPO_ID, { ...OPEN, archived: true }], other: 403 },
    'the only other project is switched off': { repos: [REPO_ID, { ...OTHER, disabled: true }], other: 403 },
    'the only other project has no issues': { repos: [REPO_ID, { ...OPEN, has_issues: false }], other: 404 },
    'a project without a sound name': { repos: [REPO_ID, { id: 7, private: true, full_name: 'jana/../other' }] },
    'the list cannot be read': { listStatus: 500 },
  };
  for (const [name, st] of Object.entries(wide)) {
    test(`too wide or not proven (${name}): revoked and not handed out; the session goes on`, async () => {
      const h = setup(st);
      const { token } = await signIn(h);
      const res = await h.req('POST', PATH, { token, body: {} });
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { error: 'token-scope' });
      assert.deepEqual(revoked(h), [LENT]);
      assert.equal((await h.req('GET', '/api/me', { token })).status, 200);
    });
  }

  test('GitHub gives back the same token: an error, and the token of the session is not revoked', async () => {
    const h = setup({ token: USER_TOKEN });
    const { token } = await signIn(h);
    const res = await h.req('POST', PATH, { token, body: {} });
    assert.equal(res.status, 502);
    assert.ok(!(await res.text()).includes(USER_TOKEN));
    assert.deepEqual(revoked(h), []);
  });

  test('the permissions are within those of the app', () => {
    const app = json('worker/github-app.json').default_permissions;
    for (const [k, v] of Object.entries(HANDOVER_PERMISSIONS)) assert.equal(app[k], v);
  });
});

describe('the switch on the server', () => {
  test('anything but exactly HANDOVER = on: lending answers 404 and GitHub is not called; what was lent can still be given back', async () => {
    for (const env of [{}, { HANDOVER: 'off' }, { HANDOVER: 'ON' }, { HANDOVER: 'true' }, { HANDOVER: '' }]) {
      const h = setup({}, {}, env);
      const { token } = await signIn(h);
      const before = h.calls.length;
      assert.equal((await h.req('POST', PATH, { token, body: {} })).status, 404, JSON.stringify(env));
      assert.equal(h.calls.length, before);
      assert.equal((await h.req('DELETE', PATH, { token, body: { token: LENT } })).status, 204, JSON.stringify(env));
      assert.deepEqual(revoked(h), [LENT]);
    }
  });
});

describe('taking it back', () => {
  test('revokes the lent token only; works also when the app was removed; the session goes on', async () => {
    for (const gh of [{}, { installed: false }, { exists: false }]) {
      const h = setup({}, gh);
      const { token } = await signIn(h);
      assert.equal((await h.req('DELETE', PATH, { token, body: { token: LENT } })).status, 204);
      assert.deepEqual(revoked(h), [LENT]);
      assert.equal((await h.req('GET', '/api/me', { token })).status, 200);
    }
  });
  test('the token of the session, a strange value, an extra field, signed out: nothing is revoked', async () => {
    const h = setup();
    const { token } = await signIn(h);
    for (const body of [{ token: USER_TOKEN }, {}, { token: 'x y' }, { token: 5 }, { token: LENT, text: 'popis' }]) assert.equal((await h.req('DELETE', PATH, { token, body })).status, 400, JSON.stringify(body));
    assert.equal((await h.req('DELETE', PATH, { body: { token: LENT } })).status, 401);
    assert.deepEqual(revoked(h), []);
  });
  test('the browser may ask for DELETE on this path only', async () => {
    const h = setup();
    const methods = async (path) => (await h.req('OPTIONS', path)).headers.get('Access-Control-Allow-Methods');
    assert.match(await methods(PATH), /DELETE/);
    assert.doesNotMatch(await methods('/api/projects/proj/progress'), /DELETE/);
  });
});

test('the token is in no log line and not in KV: lent, refused, taken back, failed', async () => {
  for (const st of [{}, wideOne(), { status: 500 }]) {
    const h = setup(st);
    const { lines } = await captureConsole(async () => {
      const { token } = await signIn(h);
      await h.req('POST', PATH, { token, body: {} });
      await h.req('DELETE', PATH, { token, body: { token: LENT } });
    });
    assert.ok(lines.length > 1);
    for (const secret of [LENT, USER_TOKEN]) assert.ok(![...lines, ...h.kv.store.keys(), ...h.kv.store.values()].join('\n').includes(secret));
  }
});
function wideOne() { return { repos: [REPO_ID, 7] }; }

describe('a project of a company (T101c, #1141)', () => {
  const ORG = '/api/projects/Pekarna%2Fproj/handover', ON = { HANDOVER: 'on', ORG_PROJECTS: 'on' };
  const lend = async (gh, env = ON) => { const h = setup({}, { company: () => ({}), ...gh }, env), { token } = await signIn(h); return { h, token, res: await h.req('POST', ORG, { token, body: {} }) }; };
  test('the access is narrowed to the account of the company and to that one project', async () => {
    const { h, res } = await lend({});
    assert.equal(res.status, 201);
    assert.deepEqual(JSON.parse(scoped(h)[0].body), { access_token: USER_TOKEN, target: 'Pekarna', repository_ids: [REPO_ID], permissions: { issues: 'write' } });
  });
  test('nothing is issued: not an administrator, renamed, the account of a person, another template, not installed, the switch off', async () => {
    const cases = [[{ admin: false }, 403], [{ company: () => ({ name: 'jiny' }) }, 409], [{ company: (login) => ({ owner: { login, id: 7, type: 'User' } }) }, 409], [{ company: () => ({ template_repository: null }) }, 403], [{ installed: false }, 409]];
    for (const [gh, status] of cases) { const { h, res } = await lend(gh); assert.deepEqual([res.status, scoped(h).length], [status, 0], JSON.stringify(gh)); }
    const off = await lend({}, { HANDOVER: 'on' });
    assert.deepEqual([off.res.status, scoped(off.h).length], [400, 0]);
  });
  test('what was lent goes back also after the projects of companies were switched off', async () => {
    const h = setup({}, { company: () => ({}) }, {}), { token } = await signIn(h);
    assert.equal((await h.req('DELETE', ORG, { token, body: { token: LENT } })).status, 204);
    assert.deepEqual(revoked(h), [LENT]);
  });
});
