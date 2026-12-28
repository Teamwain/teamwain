// T101h (#1167): POST /api/make in the account of a company. Only while ORG_PROJECTS is on; GitHub decides whether the person may make a project there. No network, no real account.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, LOGIN, signIn, TEMPLATE, USER_ID, USER_TOKEN } from './worker-harness.mjs';
import { AT_WORK_MS, FRESH_MS } from '../../../worker/src/make.mjs';

const FIRM = 'Pekarna-Novak', NOW = Date.parse('2026-12-28T10:00:00Z'), ORG = { login: FIRM, id: 900, type: 'Organization' };
const APP = { id: 31, account: ORG, suspended_at: null, permissions: { repository_creation: 'write' } };
const MADE = (b) => [201, { id: 5, name: b.name, private: true, owner: ORG }], USED = [422, { message: 'Could not clone: Name already exists on this account' }];
/** What GitHub shows of a project in the company, made at `at`. */
const shown = (at, o = {}) => ({ id: 5, owner: ORG, private: true, created_at: new Date(at).toISOString(), template_repository: { full_name: TEMPLATE }, permissions: { admin: true }, ...o });

async function person(gh = {}, env = { ORG_PROJECTS: 'on' }) {
  let clock = NOW; const github = { generate: MADE, seen: () => null, issues: [], mine: [APP], accounts: { [FIRM.toLowerCase()]: ORG }, ...gh };
  const h = harness({ gh: github, env, now: () => clock, sleep: async (ms) => { clock += ms; } }), { token } = await signIn(h); h.github.calls.length = 0;
  const say = async (r) => [r.status, await r.json()];
  return { h, github, later: (ms) => { clock += ms; }, clock: () => clock, made: () => h.github.calls.filter((c) => c.url.endsWith('/generate')).map((c) => JSON.parse(c.body)),
    make: async (repo = `${FIRM}/plan`) => say(await h.req('POST', '/api/make', { token, body: { repo } })), look: async (repo = `${FIRM}/plan`) => (await say(await h.req('GET', `/api/projects/${encodeURIComponent(repo)}/lookup`, { token })))[1] };
}

describe('making the project in a company', () => {
  test('a private copy of the template in the company, with the token of the person; nothing else is written and nothing lands on their own account', async () => {
    const p = await person(); assert.deepEqual(await p.make(), [201, { repo: 'plan' }]); assert.deepEqual(p.made(), [{ owner: FIRM, name: 'plan', private: true }]);
    const writes = p.h.github.calls.filter((c) => c.method !== 'GET'); assert.equal(writes.length, 1); assert.equal(writes[0].headers.Authorization, `Bearer ${USER_TOKEN}`);
    assert.deepEqual([await p.make(), p.made().length], [[200, { repo: 'plan' }], 1], 'the same click asked twice');
    assert.deepEqual(await p.make('plan'), [201, { repo: 'plan' }], 'the same name on the own account is another wish'); assert.equal(p.made()[1].owner, LOGIN);
  });
  test('the switch is off: a company is refused before GitHub is asked, and the lookup says nothing new', async () => {
    for (const env of [{}, { ORG_PROJECTS: 'off' }, { ORG_PROJECTS: 'ON' }]) { const p = await person({}, env); assert.deepEqual(await p.make(), [400, { error: 'repo' }]); assert.deepEqual(await p.look(), { error: 'repo' }); assert.equal(p.h.github.calls.length, 0); }
    const own = await person({}, {}); assert.deepEqual(await own.make('plan'), [201, { repo: 'plan' }]); assert.ok(!own.h.github.calls.some((c) => c.url.includes('/user/installations')));
  });
  test('the person may not make projects there, or the company forbids private ones: the old way', async () => {
    for (const status of [403, 404, 422]) { const p = await person({ generate: () => [status, { message: 'You need admin access to the organization' }] }); assert.deepEqual([await p.make(), p.made().length], [[409, { error: 'make-refused' }], 1], String(status)); }
  });
  test('without the app, or without the right it asks for, nothing is made; a personal account of that name is no company', async () => {
    for (const [mine, error] of [[[], 'make-changed'], [[{ ...APP, account: { ...ORG, login: 'jina-firma' } }], 'make-changed'], [[{ ...APP, account: { ...ORG, type: 'User' } }], 'make-changed'], [[{ ...APP, permissions: { issues: 'write' } }], 'make-changed'], [[{ ...APP, suspended_at: 'x' }], 'make-refused']]) { const p = await person({ mine }); assert.deepEqual([await p.make(), p.made().length], [[409, { error }], 0], JSON.stringify(mine)); }
  });
  test('a project of a colleague made a moment ago under the same name is never taken for the one of this click', async () => {
    const taken = (b) => (b.name === 'plan' ? USED : MADE(b)), p = await person({ generate: taken, seen: () => shown(NOW - 1000) }); assert.deepEqual(await p.make(), [201, { repo: 'plan-2' }]);
    let down = true; const older = await person({ generate: (b) => (down ? [502, {}] : taken(b)), seen: () => shown(NOW - 60_000) }); assert.equal((await older.make())[0], 502); down = false; older.later(AT_WORK_MS); assert.deepEqual(await older.make(), [201, { repo: 'plan-2' }], 'older than the click');
  });
  test('the answer got lost, but GitHub had made it: the second try finds it, only when the person administers it and nothing is in it', async () => {
    const run = async (o, issues = []) => { let down = true; const p = await person({ generate: (b) => (down ? [502, {}] : b.name === 'plan' ? USED : MADE(b)), seen: () => shown(NOW + 1000, o), issues }); await p.make(); down = false; p.later(AT_WORK_MS); return (await p.make())[1].repo; };
    assert.equal(await run({}), 'plan');
    for (const [o, issues] of [[{ permissions: { admin: false } }], [{ private: false }], [{ owner: { ...ORG, login: 'jina-firma' } }], [{ owner: { login: FIRM, id: USER_ID, type: 'User' } }], [{ created_at: 'x' }], [{}, [{ number: 1, title: 'x', user: { login: 'bob' } }]]]) assert.equal(await run(o, issues), 'plan-2', JSON.stringify(o));
    const p = await person(); await p.make(); p.later(FRESH_MS); assert.equal((await p.make())[0], 201, 'later it is a new wish');
  });
});

test('lookup says what stands in the way in a company, only from what the person themselves can see on GitHub', async () => {
  assert.deepEqual([(await (await person()).look()).make, (await (await person({ mine: [] })).look()).make], ['now', 'install']);
  const old = await (await person({ mine: [{ ...APP, permissions: {} }] })).look(); assert.deepEqual([old.make, old.installationId], ['allow', 31]);
  const none = await (await person({ accounts: {} })).look(); assert.deepEqual([none.company, none.make], [false, undefined]);
  const p = await person(); await p.look(); const about = p.h.github.calls.find((c) => c.url.includes('/user/installations')); assert.equal(about.headers.Authorization, `Bearer ${USER_TOKEN}`); assert.ok(!p.h.github.calls.some((c) => /\/(orgs|users)\/[^/]+\/installation$/.test(c.url)), 'our own access would tell anybody which companies have the app');
  const down = await person({ mine: undefined }); assert.deepEqual([(await down.look()).company, (await down.look()).make], [true, undefined], 'we cannot say: the old way');
});
