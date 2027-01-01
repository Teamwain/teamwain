// T125 (#1276): POST /api/make: our server makes the project after one click. No network: the fake GitHub of worker-harness.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cookiePair, harness, LOGIN, setCookies, signIn, TEMPLATE, USER_ID, USER_TOKEN } from './worker-harness.mjs';
import { AT_WORK_MS, FRESH_MS, HIDDEN_MS, MAKE_DAY, MAKE_TRIES } from '../../../worker/src/make.mjs';

const NOW = Date.parse('2026-12-28T10:00:00Z');
const at = (ms) => new Date(NOW - ms).toISOString();
const MADE = (b) => [201, { id: 5, name: b.name, private: true, owner: { id: USER_ID, login: LOGIN } }];
const USED = [422, { message: 'Could not clone: Name already exists on this account' }];
/** What GitHub says about a project of this person made from our template `ms` ago. */
const ours = (ms, o = {}) => ({ id: 5, owner: { id: USER_ID, login: LOGIN }, private: true, created_at: at(ms), template_repository: { full_name: TEMPLATE }, permissions: { admin: true }, ...o });

async function make(gh, { repo = 'plan', limits, body } = {}) {
  const lines = [], h = harness({ gh: { generate: MADE, ...gh }, limits, now: () => NOW });
  const { token } = await signIn(h), before = h.github.calls.length, log = console.log; console.log = (l) => lines.push(l);
  try {
    const res = await h.req('POST', '/api/make', { token, body: body ?? { repo } });
    const calls = h.github.calls.slice(before);
    return { h, token, status: res.status, body: await res.json(), calls, asked: calls.filter((c) => c.url.endsWith('/generate')), log: lines.join('\n') };
  } finally { console.log = log; }
}

describe('making the project', () => {
  test('a private copy of the template, on the account of the person and with their own token; nothing else is written', async () => {
    const r = await make({});
    assert.deepEqual([r.status, r.body], [201, { repo: 'plan' }]);
    assert.equal(r.asked.length, 1); assert.equal(r.asked[0].url, `https://api.github.com/repos/${TEMPLATE}/generate`);
    assert.deepEqual(JSON.parse(r.asked[0].body), { owner: LOGIN, name: 'plan', private: true });
    assert.equal(r.asked[0].headers.Authorization, `Bearer ${USER_TOKEN}`);
    assert.deepEqual(r.calls.filter((c) => c.method !== 'GET'), r.asked);
  });

  test('a used name gets a number, also for a private project nobody let us into; the longest name still fits', async () => {
    const seen = () => null;
    const r = await make({ seen, generate: (b) => (['plan', 'plan-2'].includes(b.name) ? USED : MADE(b)) });
    assert.deepEqual([r.status, r.body, r.asked.length], [201, { repo: 'plan-3' }, 3]);
    const long = 'a'.repeat(100), l = await make({ seen, generate: (b) => (b.name === long ? USED : MADE(b)) }, { repo: long });
    assert.deepEqual(l.body, { repo: `${'a'.repeat(98)}-2` });
    const never = await make({ seen, generate: () => USED });
    assert.deepEqual([never.status, never.body, never.asked.length], [409, { error: 'make-names' }, MAKE_TRIES]);
  });

  test('the page was loaded again in the middle: the project made a moment ago is the one, there is no second one', async () => {
    const r = await make({ seen: () => ours(60_000), issues: [], generate: () => USED });
    assert.deepEqual([r.status, r.body, r.asked.length], [200, { repo: 'plan' }, 1]);
    const others = {
      'something has started in it': { seen: () => ours(60_000), issues: [{ number: 1, title: 'x', user: { login: LOGIN } }] },
      'it is old': { seen: () => ours(FRESH_MS) },
      'it has no readable time': { seen: () => ours(0, { created_at: 'x' }) },
      'it is public': { seen: () => ours(60_000, { private: false }) },
      'it is not from our template': { seen: () => ours(60_000, { template_repository: { full_name: 'someone/other' } }) },
      'it was made from no template': { seen: () => ours(60_000, { template_repository: undefined }) },
      'it belongs to somebody else now': { seen: () => ours(60_000, { owner: { id: 900, login: 'acme' } }) },
    };
    for (const [name, gh] of Object.entries(others)) {
      const o = await make({ issues: [], ...gh, generate: (b) => (b.name === 'plan' ? USED : MADE(b)) });
      assert.deepEqual([o.status, o.body], [201, { repo: 'plan-2' }], name);
    }
  });

  test('without the right nothing is asked for: the person has no App, or has not agreed to the new right, or stopped it', async () => {
    for (const [onAccount, error] of [[null, 'make-changed'], [{ permissions: { issues: 'write' } }, 'make-changed'], [{ permissions: { repository_creation: 'read' } }, 'make-changed'], [{ permissions: undefined }, 'make-changed'], [{ suspended_at: at(0) }, 'make-refused']]) {
      const r = await make({ onAccount });
      assert.deepEqual([r.status, r.body, r.asked.length], [409, { error }, 0], JSON.stringify(onAccount));
    }
  });

  test('GitHub does not let us: the wizard goes the old way, and the log says whether it wanted the right to read files', async () => {
    for (const [status, headers, code] of [[403, {}, 'github'], [404, {}, 'github'], [422, {}, 'github'], [403, { 'x-accepted-github-permissions': 'contents=read,repository_creation=write' }, 'needs-contents']]) {
      const r = await make({ generate: () => [status, { message: 'a text of GitHub' }, headers] });
      assert.deepEqual([r.status, r.body, r.asked.length], [409, { error: 'make-refused' }, 1], String(status));
      assert.match(r.log, new RegExp(`"evt":"make-refused","route":"make","status":${status},"code":"${code}"`)); assert.ok(!r.log.includes('a text of GitHub') && !r.log.includes('plan'));
    }
  });

  /** One person, more requests; `clock` moves, `sleep` moves it too. */
  async function person(gh, o = {}) {
    let clock = NOW; const h = harness({ gh: { generate: MADE, seen: () => null, ...gh }, now: () => clock, sleep: async (ms) => { clock += ms; }, ...o }), { token } = await signIn(h), names = () => h.github.calls.filter((c) => c.url.endsWith('/generate')).map((c) => JSON.parse(c.body).name);
    const ask = async (repo = 'plan') => { const res = await h.req('POST', '/api/make', { token, body: { repo } }); return [res.status, await res.json()]; };
    return { h, ask, names, later: (ms) => { clock += ms; } };
  }
  test('the same click asked again while GitHub does not show the project yet: one project, never `plan-2`', async () => {
    const p = await person();
    assert.deepEqual([await p.ask(), await p.ask(), await p.ask('PLAN')], [[201, { repo: 'plan' }], [200, { repo: 'plan' }], [200, { repo: 'plan' }]]); assert.deepEqual(p.names(), ['plan']);
    p.later(FRESH_MS); await p.ask(); assert.deepEqual(p.names(), ['plan', 'plan'], 'later it is a new wish');
    const kept = [...p.h.kv.store].filter(([k]) => k.startsWith('make:')); assert.equal(kept.length, 1); assert.ok(!JSON.stringify(kept).includes('plan'), 'encrypted');
  });
  test('the person deleted the project: a new click a while later makes a new one; one that GitHub shows as ours stays the one', async () => {
    const gone = await person(); await gone.ask(); gone.later(HIDDEN_MS - 1000); assert.equal((await gone.ask())[0], 200, 'GitHub may be late');
    gone.later(1000); assert.deepEqual(await gone.ask(), [201, { repo: 'plan' }]); assert.deepEqual(gone.names(), ['plan', 'plan']); assert.equal((await gone.ask())[0], 200, 'the new one holds again');
    const there = await person({ seen: () => ours(0), issues: [] }); await there.ask(); there.later(HIDDEN_MS + 60_000); assert.deepEqual([await there.ask(), there.names()], [[200, { repo: 'plan' }], ['plan']]);
  });
  test('the note of the first request is not seen yet: a used name that GitHub shows late is still this project, never `plan-2`', async () => {
    let looks = 0; const p = await person({ generate: () => USED, seen: () => (++looks > 2 ? ours(0) : null), issues: [] });
    assert.deepEqual([await p.ask(), p.names()], [[200, { repo: 'plan' }], ['plan']]);
  });
  test('two requests at once: the second waits for the first; one that never said how it ended holds the name only for a moment', async () => {
    let free, wait = new Promise((ok) => { free = ok; }); const slow = await person({ generate: async (b) => { await wait; return MADE(b); } });
    const first = slow.ask(); await new Promise((ok) => { setTimeout(ok, 20); });
    const second = await slow.ask(); assert.deepEqual(second, [409, { error: 'make-busy' }]); free(); assert.deepEqual(await first, [201, { repo: 'plan' }]); assert.deepEqual(await slow.ask(), [200, { repo: 'plan' }]);
    let up = false, seen = 0; const lost = await person({ generate: () => (up ? USED : [502, {}]), seen: () => { seen += 1; return seen > 2 ? ours(0, { created_at: new Date(NOW + 30_000).toISOString() }) : null; }, issues: [] });
    assert.equal((await lost.ask())[0], 502); up = true; lost.later(AT_WORK_MS); assert.deepEqual(await lost.ask(), [200, { repo: 'plan' }], 'GitHub had made it and shows it after a while');
  });
  test('a sign-in that ended and a no of GitHub leave no note behind; so many projects a day and no more', async () => {
    let answer = [401, {}]; const p = await person({ generate: (b) => answer ?? MADE(b) }); assert.equal((await p.ask())[0], 401); answer = [403, {}]; assert.equal((await p.ask())[0], 409); answer = null; assert.deepEqual(await p.ask(), [201, { repo: 'plan' }]);
    for (let i = 2; i <= MAKE_DAY; i++) { p.later(60_000); assert.equal((await p.ask(`app-${i}`))[0], 201); }
    assert.deepEqual(await p.ask('one-more'), [429, { error: 'rate-limited' }]); p.later(24 * 3600_000); assert.equal((await p.ask('one-more'))[0] === 429, false);
  });

  test('too many questions and an outage are no refusal: the person tries again', async () => {
    for (const answer of [[429, {}], [403, {}, { 'retry-after': '60' }], [403, {}, { 'x-ratelimit-remaining': '0' }]]) { const r = await make({ generate: () => answer }); assert.deepEqual([r.status, r.body], [429, { error: 'rate-limited' }]); }
    const down = await make({ generate: () => [502, {}] }); assert.deepEqual([down.status, down.body], [502, { error: 'make' }]);
    const over = await make({ generate: () => [401, {}] }); assert.deepEqual([over.status, over.body], [401, { error: 'make' }]);
    const keys = [], full = await make({}, { limits: { desk: (key) => { keys.push(key); return false; } } });
    assert.deepEqual([full.status, full.calls.length, keys], [429, 0, [`make:${USER_ID}`]]);
  });

  test('only a name on the own account; anything else in the body is refused before GitHub is asked', async () => {
    for (const body of [{}, { repo: 'acme/plan' }, { repo: '../x' }, { repo: '' }, { repo: 5 }, { repo: 'plan', private: false }, { repo: 'plan', owner: 'acme' }]) {
      const r = await make({}, { body }); assert.equal(r.status, 400, JSON.stringify(body)); assert.equal(r.calls.length, 0);
    }
    const h = harness({ gh: { generate: MADE, mine: [{ id: 9, account: { login: 'acme', type: 'Organization' }, permissions: { repository_creation: 'write' } }] } }), { token } = await signIn(h);
    assert.equal((await h.req('POST', '/api/make', { token, body: { repo: 'acme/plan' } })).status, 400, 'a company neither, while its projects are off (worker-org-make.test.mjs)');
    assert.equal((await h.req('POST', '/api/make', { body: { repo: 'plan' } })).status, 401);
    assert.equal((await h.req('POST', '/api/make', { token, body: { repo: 'plan' }, origin: 'https://evil.example' })).status, 403);
  });
});

test('lookup says what stands in the way, only when there is no such project', async () => {
  const look = async (gh) => { const h = harness({ gh }), { token } = await signIn(h); return (await h.req('GET', '/api/projects/plan/lookup', { token })).json(); };
  assert.equal((await look({ exists: false })).make, 'now');
  assert.equal((await look({ exists: false, onAccount: null })).make, 'install');
  const old = await look({ exists: false, onAccount: { id: 31, permissions: { issues: 'write' } } }); assert.deepEqual([old.make, old.installationId], ['allow', 31]);
  assert.equal((await look({})).make, undefined);
  const theirs = await look({ exists: false, onAccount: { id: 31, account: { login: LOGIN, id: USER_ID + 1 }, permissions: { issues: 'write' } } }); assert.deepEqual([theirs.make, theirs.installationId], ['install', null], 'T140: the old name in other hands: nothing of that installation');
  assert.equal((await look({ exists: false, onAccount: { account: { login: LOGIN, id: USER_ID } } })).make, 'now'); assert.deepEqual([(await make({ onAccount: { account: { id: USER_ID + 1 } } })).body, (await make({ onAccount: { account: { id: USER_ID } } })).status], [{ error: 'make-changed' }, 201]);
  for (const onAccount of [{ suspended_at: at(0) }, 'down']) { const r = await look({ exists: false, onAccount }); assert.deepEqual([r.exists, r.make], [false, undefined], 'we cannot say: the old way'); }
});

test('the first click of a person who is not signed in: one page of GitHub installs the App and signs them in', async () => {
  const h = harness(), res = await h.req('GET', '/api/install', { origin: null }), to = new URL(res.headers.get('Location'));
  assert.equal(res.status, 302); assert.equal(to.origin + to.pathname, 'https://github.com/apps/teamwain-wizard/installations/new'); assert.deepEqual([...to.searchParams.keys()], ['state']);
  const back = await h.req('GET', `/api/callback?code=c0de&installation_id=77&setup_action=install&state=${encodeURIComponent(to.searchParams.get('state'))}`, { cookie: cookiePair(setCookies(res)[0]), origin: null });
  assert.match(back.headers.get('Location'), /#code=/);
});
