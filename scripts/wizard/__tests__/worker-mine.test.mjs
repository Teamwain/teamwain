// T261 (#1589): GET /api/mine, the projects of a person who comes back. The danger is showing a project the person cannot see on GitHub themselves, so most tests say what must NOT be in the answer. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, listMine, PAGE, PAGES, STAGES, BUILDING_MS, stageOf } from '../../../worker/src/mine.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { captureConsole, harness, INSTALLATION_TOKEN, LOGIN, signIn, TEMPLATE, USER_ID, USER_TOKEN } from './worker-harness.mjs';
import { wiz } from './helpers.mjs';

const ME = { login: LOGIN, id: USER_ID, type: 'User' }, FIRM = { login: 'Pekarna-Novak', id: 900, type: 'Organization' };
const repo = (name, o = {}) => { const owner = o.owner ?? ME; return { id: 1, name, full_name: `${owner.login}/${name}`, owner, permissions: { admin: true }, pushed_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...o }; };
const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** GitHub with `installs` = [{ id, account, repos, hidden }]: `hidden` is what only the app sees, GitHub never gives it to the token of the person. `down` = a path that fails, with `status`. */
async function ask({ installs = [], waiting = [], down, status = 502, env = {} } = {}) {
  const h = harness({ env }), { token } = await signIn(h), real = h.github.fetch, calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url), auth = new Headers(init.headers).get('Authorization');
    calls.push({ path: u.pathname, query: u.searchParams, auth, method: init.method ?? 'GET' });
    if (down?.test(u.pathname)) return reply(status, { message: 'trouble' });
    if (u.pathname === '/user/installations') return reply(200, { installations: installs.map(({ repos, hidden, ...i }) => ({ suspended_at: null, ...i })) });
    const m = /^\/user\/installations\/(\d+)\/repositories$/.exec(u.pathname);
    if (m) { const i = installs.find((x) => x.id === Number(m[1])), all = [...i.repos, ...(auth === `Bearer ${USER_TOKEN}` ? [] : i.hidden ?? [])], n = Number(u.searchParams.get('page')); return reply(200, { total_count: all.length, repositories: all.slice((n - 1) * PAGE, n * PAGE) }); }
    if (u.pathname === '/search/issues') return reply(200, { items: waiting.map((x) => (typeof x === 'string' ? { repo: x, label: 'prompt:review' } : x)).map((x) => ({ repository_url: `https://api.github.com/repos/${x.repo}`, labels: [{ name: x.label }], body: x.sample ? 'README' : '<!-- teamwain-idea-source: #4 -->', updated_at: x.at ?? new Date().toISOString() })) });
    return real(url, init);
  };
  const { createApp } = await import('../../../worker/src/app.mjs');
  const app = createApp({ fetch, kv: h.kv, sink: console, limits: { general: async () => true, desk: async () => true } }), before = JSON.stringify([...h.kv.store.keys()]);
  const { result, lines } = await captureConsole(() => app(new Request('https://api.example.test/api/mine', { headers: { Authorization: `Bearer ${token}`, Origin: h.env.WIZARD_ORIGIN } }), h.env));
  return { status: result.status, body: await result.json(), calls, lines, stored: JSON.stringify([...h.kv.store.keys()]) !== before };
}
const own = (repos, o = {}) => ({ id: 77, account: ME, repos, ...o });

describe('whose projects are listed', () => {
  test('a project our app is in but the person cannot see never gets into the list: only the token of the person asks', async () => {
    const r = await ask({ installs: [own([repo('stock')], { hidden: [repo('secret-of-a-colleague')] })] });
    assert.deepEqual(r.body, { projects: ['stock'], apps: [{ at: '', changed: Date.parse('2026-12-01T00:00:00Z') }], installationId: 77, more: false });
    assert.ok(r.calls.length > 1);
    for (const c of r.calls) { assert.equal(c.auth, `Bearer ${USER_TOKEN}`, c.path); assert.equal(c.method, 'GET'); }
    assert.ok(!r.calls.some((c) => c.path.startsWith('/app') || c.auth.includes(INSTALLATION_TOKEN)));
  });
  test('without the right to manage it, archived, a template, or made from another template: left out; a list that does not say the template is believed', async () => {
    const r = await ask({ installs: [own([repo('reader', { permissions: { admin: false, push: true, pull: true } }), repo('unsaid', { permissions: undefined }), repo('old', { archived: true }), repo('off', { disabled: true }), repo('tpl', { is_template: true }), repo('foreign', { template_repository: { full_name: 'x/y' } }), repo('ours', { template_repository: { full_name: TEMPLATE } }), repo('plain')])] });
    assert.deepEqual(r.body.projects.sort(), ['ours', 'plain']);
  });
  test('a project of somebody else or of a company: only of a company, and only while its projects are on', async () => {
    const bob = { login: 'bob', id: 7, type: 'User' }, installs = [{ id: 5, account: FIRM, repos: [repo('orders', { owner: FIRM }), repo('read', { owner: FIRM, permissions: { admin: false } })] }, { id: 6, account: bob, repos: [repo('his', { owner: bob })] }, own([repo('stock'), repo('moved', { owner: bob })])];
    const off = await ask({ installs });
    assert.deepEqual(off.body.projects, ['stock']); assert.ok(!off.calls.some((c) => /installations\/[56]\//.test(c.path)), 'not even asked about');
    const on = await ask({ installs, env: { ORG_PROJECTS: 'on' } });
    assert.deepEqual(on.body.projects.sort(), ['Pekarna-Novak/orders', 'stock']); assert.equal(on.body.installationId, 77);
  });
  test('nothing there, or our app is suspended: an empty list; nobody signed in: 401', async () => {
    assert.deepEqual((await ask()).body, { projects: [], apps: [], installationId: null, more: false });
    assert.deepEqual((await ask({ installs: [own([repo('stock')], { suspended_at: '2026-01-01T00:00:00Z' })] })).body.projects, []);
    assert.equal((await harness().req('GET', '/api/mine')).status, 401);
  });
});

describe('the order and the limits', () => {
  const three = [repo('old', { pushed_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }), repo('new', { pushed_at: '2026-12-20T00:00:00Z' }), repo('asks', { pushed_at: '2026-02-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' })];
  test('what waits for the person first, then the last change; one question for all the projects', async () => {
    const r = await ask({ installs: [own(three)], waiting: ['Alice/ASKS', 'bob/his'] });
    assert.deepEqual(r.body.projects, ['asks', 'new', 'old']);
    const search = r.calls.filter((c) => c.path === '/search/issues'); assert.equal(search.length, 1);
    assert.match(search[0].query.get('q'), /^is:issue is:open label:"teamwain:ceka-na-info",.* user:alice$/);
  });
  test('the question fails: the last change decides and no state is claimed; nothing to ask about, nothing asked', async () => {
    const r = await ask({ installs: [own(three)], down: /^\/search/ });
    assert.deepEqual(r.body.projects, ['new', 'asks', 'old']); assert.deepEqual(r.body.apps.map((a) => a.at), [null, null, null]);
    assert.ok(!(await ask({ installs: [own([])] })).calls.some((c) => c.path === '/search/issues'));
  });
  test('the state stands beside its project; "being built" neither goes first nor outlives a step that may have died', async () => {
    const r = await ask({ installs: [own(three)], waiting: [{ repo: 'alice/old', label: 'prompt:bezi' }, { repo: 'alice/asks', label: 'prompt:navrh' }, { repo: 'bob/his', label: 'prompt:review' }] });
    assert.deepEqual(r.body.projects.map((p, i) => [p, r.body.apps[i].at]), [['asks', 'plan'], ['new', ''], ['old', 'building']]);
    const step = (label, since = 0) => ({ labels: [label], since });
    assert.equal(stageOf([step('prompt:running', 1)], BUILDING_MS), 'building'); assert.equal(stageOf([step('prompt:running', 0)], BUILDING_MS), '');
    assert.equal(stageOf([step('prompt:running', 1), step('prompt:review'), step('teamwain:ceka-na-info')], BUILDING_MS), 'ask'); assert.equal(stageOf(undefined, 0), ''); assert.equal(stageOf([step('bug')], 0), '');
  });
  test('CH57: the sample task of every new project is no plan that waits for the person', async () => {
    const r = await ask({ installs: [own(three)], waiting: [{ repo: 'alice/old', label: 'prompt:navrh', sample: true }, { repo: 'alice/asks', label: 'teamwain:ceka-na-info' }] });
    assert.deepEqual(r.body.projects.map((p, i) => [p, r.body.apps[i].at]), [['asks', 'ask'], ['new', ''], ['old', '']]);
  });
  test('CH60: a report of the weekly checks with the label of a question asks the person nothing; a question in the idea itself does', () => {
    const one = (made, ...labels) => stageOf([{ labels, since: 0, made }], 0), Q = 'teamwain:ceka-na-info';
    assert.deepEqual([one(false, 'teamwain:dead-code', Q), one(false, 'teamwain:idea', Q), one(true, 'prompt', Q)], ['', 'ask', 'ask']);
  });
  test('the labels are the ones the page and the project use', () => {
    const { LABELS, ASKS, RUN_MS } = wiz('steps'); assert.equal(ASKS, WAITING_LABEL);
    assert.deepEqual({ ...STAGES }, { ask: [ASKS], plan: [...LABELS.waiting], review: [...LABELS.review], building: [...LABELS.running] }); assert.equal(BUILDING_MS, RUN_MS);
  });
  test('more pages are read up to a limit, and then the answer says there is more', async () => {
    const many = (n) => Array.from({ length: n }, (_, i) => repo(`p${i}`));
    const two = await ask({ installs: [own(many(PAGE + 1))] }); assert.deepEqual([two.body.projects.length, two.body.more], [PAGE + 1, false]);
    const over = await ask({ installs: [own(many(PAGE * PAGES + 1))] }); assert.deepEqual([over.body.projects.length, over.body.more], [PAGE * PAGES, true]);
    assert.ok(ACCOUNTS > 1); assert.equal(typeof listMine, 'function');
  });
  test('more accounts than are read: the answer says so', async () => {
    const firms = (n) => Array.from({ length: n }, (_, i) => { const account = { login: `firm-${i}`, id: 1000 + i, type: 'Organization' }; return { id: 100 + i, account, repos: [repo('orders', { owner: account })] }; }), env = { ORG_PROJECTS: 'on' };
    const full = await ask({ installs: [own([repo('stock')]), ...firms(ACCOUNTS - 1)], env }); assert.deepEqual([full.body.projects.length, full.body.more], [ACCOUNTS, false]);
    const over = await ask({ installs: [...firms(ACCOUNTS), own([repo('stock')])], env }); assert.deepEqual([over.body.projects.length, over.body.more, over.body.projects.includes('stock')], [ACCOUNTS, true, true]);
  });
  test('a company that does not let us in is left out and the answer says there is more; the own account, or nothing read at all, is an error', async () => {
    const firm = { id: 5, account: FIRM, repos: [repo('orders', { owner: FIRM })] }, mine = own([repo('stock')]), env = { ORG_PROJECTS: 'on' };
    const r = await ask({ installs: [firm, mine], down: /installations\/5\//, env }); assert.deepEqual([r.status, r.body], [200, { projects: ['stock'], apps: [{ at: '', changed: Date.parse('2026-12-01T00:00:00Z') }], installationId: 77, more: true }]); assert.deepEqual(r.lines, []);
    for (const [installs, down] of [[[firm, mine], /installations\/77\//], [[firm], /installations\/5\//]]) { const bad = await ask({ installs, down, env }); assert.equal(bad.status, 502); assert.equal(bad.body.projects, undefined); }
  });
  test('the sign-in is over in the middle, at a company: 401, never a part of the list', async () => {
    const r = await ask({ installs: [own([repo('stock')]), { id: 5, account: FIRM, repos: [repo('orders', { owner: FIRM })] }], down: /installations\/5\//, status: 401, env: { ORG_PROJECTS: 'on' } });
    assert.ok(r.calls.some((c) => /installations\/77\//.test(c.path)), 'the own projects were read before'); assert.equal(r.status, 401); assert.equal(r.body.projects, undefined);
  });
  test('GitHub is down: an error, never an empty list; and neither the log nor the storage gets a name', async () => {
    for (const down of [/^\/user\/installations$/, /repositories$/]) { const r = await ask({ installs: [own([repo('stock')])], down }); assert.equal(r.status, 502); assert.equal(r.body.projects, undefined); assert.doesNotMatch(r.lines.join(), /stock|alice/); }
    const ok = await ask({ installs: [own([repo('stock')])] }); assert.deepEqual(ok.lines, []); assert.equal(ok.stored, false);
  });
});
