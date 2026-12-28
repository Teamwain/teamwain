// Wizard backend (T100i, #1132): two requests at the same moment (two devices, a page and its own retry) = ONE installation issue and ONE start of the bootstrap; the other request gets `already-started`. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapWorkflow } from '#core/template/bootstrap.mjs';
import { START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { CLAIM_DEADLINE_MS, CLAIM_POLLS, CLAIM_TITLE, CLAIM_TTL_MS, READY_WAIT_MS } from '../../../worker/src/projects.mjs';
import { harness, signIn } from './worker-harness.mjs';

const AT = '2026-12-26T10:00:00Z';
const before = (ms) => new Date(Date.parse(AT) - ms).toISOString();
const claim = (over = {}) => ({ number: 5, title: CLAIM_TITLE, state: 'open', user: { login: 'alice' }, author_association: 'OWNER', created_at: AT, body: '', ...over });

/** Everybody waits until `n` have come. */
function gate(n) {
  let open, come = 0;
  const all = new Promise((r) => { open = r; });
  return () => { come += 1; if (come >= n) open(); return all; };
}

/** The condition of the job in the bootstrap workflow, for an issue without labels: which changes of issues start it. */
const starts = (calls) => calls.filter(({ method, url, body }) => {
  const sent = body && /\/issues(\/\d+)?$/.test(url) && ['POST', 'PATCH'].includes(method) ? JSON.parse(body) : {};
  return String(sent.title ?? '').startsWith(START_TITLE_PREFIX);
}).length;

async function devices(count, gh) {
  const h = harness({ gh });
  const tokens = [];
  for (let i = 0; i < count; i++) tokens.push((await signIn(h)).token);
  const answers = await Promise.all(tokens.map(async (token) => { const r = await h.req('POST', '/api/projects', { token, body: { repo: 'proj', answers: {} } }); return { status: r.status, body: await r.json() }; }));
  return { h, answers, opened: h.github.openedIn.proj ?? [] };
}

test('the bootstrap starts on an issue opened or edited with the prefix, never on the title of a claim', () => {
  const text = bootstrapWorkflow({ slug: 'teamwain/teamwain', ref: 'v1' });
  assert.match(text, /types: \[opened, edited\]/);
  assert.ok(text.includes(`startsWith(github.event.issue.title, '${START_TITLE_PREFIX}')`));
  assert.ok(CLAIM_TITLE && !CLAIM_TITLE.startsWith(START_TITLE_PREFIX));
});

test('requests at the same moment: nobody saw an issue before opening one, still one installation, one start, and the others are closed', async () => {
  for (const count of [2, 3]) {
    const together = gate(count);
    const { h, answers, opened } = await devices(count, { before: (method, path) => (method === 'POST' && path === '/issues' ? together() : undefined) });
    assert.equal(opened.length, count, 'the race really happened');
    assert.deepEqual(answers.map((a) => a.status).sort(), [201, ...Array(count - 1).fill(409)]);
    for (const a of answers.filter((x) => x.status === 409)) assert.deepEqual(a.body, { error: 'already-started' });
    assert.deepEqual(answers.find((a) => a.status === 201).body, { url: 'https://github.com/alice/proj/issues/1' });
    assert.deepEqual(opened.filter((i) => i.state === 'open').map((i) => [i.number, i.title.startsWith(START_TITLE_PREFIX)]), [[1, true]]);
    assert.equal(starts(h.github.calls), 1);
  }
});

test('the first one has finished before the second one looks: its real issue counts too', async () => {
  let renamed;
  const done = new Promise((r) => { renamed = r; });
  const together = gate(2);
  let lists = 0;
  const { h, answers, opened } = await devices(2, { before: async (method, path) => {
    if (method === 'POST' && path === '/issues') await together();
    if (method === 'PATCH') renamed();
    if (method === 'GET' && path.startsWith('/issues?') && (lists += 1) === 4) await done; // 1 and 2 = before the claims
  } });
  assert.deepEqual([answers.map((a) => a.status).sort(), starts(h.github.calls), opened.filter((i) => i.state === 'open').length], [[201, 409], 1, 1]);
});

test('a list that does not show the own claim yet proves nothing: it is asked again; when it never does, nothing starts', async () => {
  const late = await devices(1, { stale: CLAIM_POLLS - 1 });
  assert.deepEqual([late.answers[0].status, starts(late.h.github.calls)], [201, 1]);
  const never = await devices(1, { stale: CLAIM_POLLS });
  assert.deepEqual([never.answers[0], starts(never.h.github.calls), never.opened[0].state], [{ status: 502, body: { error: 'issues' } }, 0, 'closed']);
});

/** A clock that moves only by the pauses of the Worker (and by hand); new issues get its time. */
function clocked(gh = {}) {
  const clock = { at: Date.parse(AT), pauses: [] };
  Object.assign(gh, { openedAt: () => new Date(clock.at).toISOString() });
  const h = harness({ gh, now: () => clock.at, sleep: async (ms) => { clock.pauses.push(ms); clock.at += ms; await new Promise((r) => setImmediate(r)); } });
  const start = async (token) => { const r = await h.req('POST', '/api/projects', { token, body: { repo: 'proj', answers: {} } }); return { status: r.status, body: await r.json() }; };
  const issueStep = async (token) => (await (await h.req('GET', '/api/projects/proj/progress', { token })).json()).steps.find((s) => s.id === 'issue').state;
  return { h, gh, clock, start, issueStep, opened: () => h.github.openedIn.proj ?? [] };
}
const BUSY = { status: 502, body: { error: 'issues' } }, STARTED = { status: 409, body: { error: 'already-started' } };

test('the limits fit together: a live request is never taken for abandoned, and the wait fits into the patience of the page', () => {
  assert.ok((CLAIM_POLLS - 1) * READY_WAIT_MS < CLAIM_DEADLINE_MS, 'the pauses fit under the deadline');
  assert.ok(CLAIM_TTL_MS >= 2 * CLAIM_DEADLINE_MS, 'a claim is abandoned only long after its request has given up');
  assert.ok(CLAIM_TTL_MS >= 30_000, 'the lower bound itself');
  assert.ok(CLAIM_DEADLINE_MS < 20_000, 'wizard/js/draft.js START_MS: the page asks again after that');
});

test('which older claim blocks: an open and fresh one of the owner; not a stranger\'s, a closed or an abandoned one', async () => {
  const wait = (CLAIM_POLLS - 1) * READY_WAIT_MS;
  for (const [older, status] of [[claim(), 502], [claim({ created_at: before(CLAIM_TTL_MS - wait) }), 502], [claim({ created_at: undefined }), 502],
    [claim({ created_at: before(CLAIM_TTL_MS + 1000) }), 201], [claim({ state: 'closed' }), 201], [claim({ user: { login: 'mallory' }, author_association: 'NONE' }), 201], [claim({ title: 'Setup' }), 201], [claim({ pull_request: {} }), 201]]) {
    const w = clocked({ issues: [older] });
    const { token } = await signIn(w.h);
    assert.deepEqual([(await w.start(token)).status, starts(w.h.github.calls), w.opened()[0].state], [status, status === 201 ? 1 : 0, status === 201 ? 'open' : 'closed'], JSON.stringify(older));
  }
});

test('the list is read again only after a pause, at most CLAIM_POLLS times; an older claim that grows too old meanwhile stops blocking', async () => {
  const w = clocked({ issues: [claim()] });
  const { token } = await signIn(w.h);
  assert.deepEqual(await w.start(token), BUSY);
  assert.deepEqual(w.clock.pauses, Array(CLAIM_POLLS - 1).fill(READY_WAIT_MS));
  const grows = clocked({ issues: [claim({ created_at: before(CLAIM_TTL_MS - 2 * READY_WAIT_MS) })] });
  assert.equal((await grows.start((await signIn(grows.h)).token)).status, 201);
  assert.deepEqual(grows.clock.pauses, Array(3).fill(READY_WAIT_MS));
});

test('the winner closes the abandoned older claims of the owner, nothing else; when that fails, it installs all the same', async () => {
  const old = { created_at: before(CLAIM_TTL_MS + 1000) };
  const issues = () => [claim({ number: 9, ...old }), claim({ number: 8, title: 'Setup', ...old }), claim({ number: 7, user: { login: 'mallory' }, author_association: 'NONE', ...old }), claim({ number: 6, pull_request: {}, ...old }), claim(old)];
  for (const editFails of [undefined, (number, change) => (change.state === 'closed' ? 500 : 0)]) {
    const w = clocked({ issues: issues(), editFails });
    assert.equal((await w.start((await signIn(w.h)).token)).status, 201);
    assert.equal(starts(w.h.github.calls), 1);
    assert.deepEqual(w.gh.issues.filter((i) => i.state === 'closed').map((i) => i.number), editFails ? [] : [9, 5]);
  }
});

test('the title can be neither changed nor the claim closed: the next attempt, right away, is not told `already-started`; it works once the claim is abandoned', async () => {
  const w = clocked({ editFails: 500 });
  const { token } = await signIn(w.h);
  assert.deepEqual(await w.start(token), { status: 502, body: { error: 'issue' } });
  w.gh.editFails = undefined;
  assert.deepEqual([await w.start(token), await w.issueStep(token), starts(w.h.github.calls)], [BUSY, 'pending', 1], 'the one start is the refused change');
  w.clock.at += 10_000; // the page asks again 20 s after the first attempt at the earliest
  assert.equal((await w.start(token)).status, 201);
  assert.deepEqual([await w.start(token), await w.issueStep(token)], [STARTED, 'done']);
  assert.deepEqual(w.opened().filter((i) => i.state === 'open').length, 1);
});

test('A and B at the same moment and A cannot change the title: B waits for how A ends and installs; `already-started` only once the issue is there', async () => {
  const w = clocked();
  const [a, b] = [(await signIn(w.h)).token, (await signIn(w.h)).token];
  const together = gate(2);
  let bLooked;
  const looked = new Promise((r) => { bLooked = r; });
  w.gh.before = async (method, path) => {
    if (method === 'POST' && path === '/issues') await together();
    if (method === 'PATCH' && path === '/issues/1') await looked; // A decides only after B has seen its claim
  };
  let pauses = 0;
  w.clock.pauses.push = (ms) => { pauses += 1; bLooked(); return ms; };
  w.gh.editFails = (number, change) => (number === 1 && change.title ? 500 : 0);
  const answers = await Promise.all([w.start(a), w.start(b)]);
  assert.ok(pauses > 0, 'B really waited');
  assert.deepEqual(answers.map((x) => x.status).sort(), [201, 502]);
  assert.deepEqual(w.opened().map((i) => [i.number, i.state, i.title.startsWith(START_TITLE_PREFIX)]), [[2, 'open', true], [1, 'closed', false]]);
  assert.deepEqual([await w.start(a), await w.issueStep(a)], [STARTED, 'done']);
});

test('a request that took longer than its deadline does not take the installation', async () => {
  const w = clocked();
  const { token } = await signIn(w.h);
  w.gh.before = (method, path) => { if (method === 'GET' && path.startsWith('/issues?') && w.opened().length) w.clock.at += CLAIM_DEADLINE_MS; };
  assert.deepEqual([await w.start(token), starts(w.h.github.calls), w.opened()[0].state], [BUSY, 0, 'closed']);
});
