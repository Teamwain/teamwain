// T23e (#484): the price estimate of a split idea - pure calculation from the usage ledger + the comment step. Offline: a fake GitHub client remembers the writes.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ESTIMATE_MARK, estimateComment, estimateStep } from '../dispatch-estimate.mjs';
import { estimateFor, estimateLines, estimatePerTask, estimateRolesOf, ESTIMATE_MIN_TASKS, ESTIMATE_ROLE } from '../usage-estimate.mjs';
import { ideaAnswers, ideaState, zadavatelRiskStep } from '../dispatch-zadavatel.mjs';
import { IDEA_ASK_MARK, IDEA_LABEL } from '#core/human/constants.mjs';
import { SESSIONS_PAYLOAD_RE } from '#core/adapters/contract.mjs';
import { ACTORS, OWNER, wq } from './work-helpers.mjs';

const NOW = new Date('2026-12-15T12:00:00Z');
const day = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const row = (issue, pct, o = {}) => ({ issue, role: 'implementator', model: 'claude-sonnet-5-5', pctWeek: pct, ts: day(1), run: `r${issue}-${o.n ?? 1}`, estimated: false, ...o });
const tasks = (pcts, o = {}) => pcts.map((p, i) => row(i + 1, p, o));

describe('estimatePerTask', () => {
  test('no history = null (no invented number)', () => assert.equal(estimatePerTask([], { now: NOW }), null));
  test(`fewer than ${ESTIMATE_MIN_TASKS} tasks = null`, () => assert.equal(estimatePerTask(tasks([2, 3, 4, 5]), { now: NOW }), null));
  test('normal case: median per task, sessions = distinct runs', () => {
    const rows = [...tasks([1, 2, 3, 4, 10]), row(3, 1, { n: 2 })]; // task 3 had two rounds = 4 %, 2 sessions
    const per = estimatePerTask(rows, { now: NOW });
    assert.deepEqual(per, { tasks: 5, pct: 4, sessions: 1, estimated: false }); // pct per task 1, 2, 4, 4, 10 -> median 4
  });
  test('rows older than 60 days, other model, other role, no pctWeek are ignored', () => {
    const rows = [...tasks([2, 2, 2, 2]), row(9, 50, { ts: day(61) }), row(10, 50, { model: 'claude-opus-5' }), row(11, 50, { role: 'opravar' }), { ...row(12, 1), pctWeek: null, costUsd: 1 }];
    assert.equal(estimatePerTask(rows, { now: NOW }), null);
  });
  test('an estimated task weighs less than an exact one', () => {
    const exact = tasks([2, 2, 2]); const est = [10, 10, 10].map((p, i) => row(20 + i, p, { estimated: true }));
    assert.equal(estimatePerTask([...exact, ...est], { now: NOW }).pct, 2); // exact weight 3, estimated 1.5
    const mixed = [...tasks([2, 2]), ...[10, 10, 10].map((p, i) => row(40 + i, p, { estimated: true }))]; // unweighted median = 10; weights 1+1 vs 3 x 0.5
    assert.equal(estimatePerTask(mixed, { now: NOW }).pct, 2);
    assert.equal(estimatePerTask([...exact, ...est], { now: NOW }).estimated, true);
  });
  test('model "sonnet" matches a full model name case-insensitively; a row without a model never matches', () => {
    assert.equal(estimatePerTask(tasks([1, 1, 1, 1, 1], { model: 'Claude-SONNET-5-5' }), { now: NOW }).tasks, 5);
    assert.equal(estimatePerTask(tasks([1, 1, 1, 1, 1], { model: null }), { now: NOW }), null);
  });
});

describe('estimateRolesOf', () => {
  test('the Routine keys of the implementer with the model, taken from the config (the same keys the usage rows carry)', () => {
    const cfg = { routines: { 'impl-a': { druh: 'implementator', model: 'sonnet' }, 'impl-o': { druh: 'implementator', model: 'opus' }, rec: { druh: 'recenzent', model: 'sonnet' } } };
    assert.deepEqual(estimateRolesOf(cfg), ['impl-a']);
    assert.deepEqual(estimateRolesOf({}), [ESTIMATE_ROLE]);
  });
  test('rows of a configured role name are counted, rows of another role are not', () => {
    const rows = tasks([1, 1, 1, 1, 1], { role: 'impl-a' });
    assert.equal(estimatePerTask(rows, { now: NOW, roles: ['impl-a'] }).tasks, 5);
    assert.equal(estimatePerTask(rows, { now: NOW }), null);
  });
});

describe('estimateFor / estimateLines', () => {
  const per = { tasks: 7, pct: 1.25, sessions: 2, estimated: false };
  test('scales by the number of tasks, sessions at least k', () => {
    assert.deepEqual(estimateFor(per, 3), { sessions: 6, pct: 3.8 });
    assert.deepEqual(estimateFor({ ...per, sessions: 1 }, 2), { sessions: 2, pct: 2.5 });
    assert.equal(estimateFor(null, 2), null);
  });
  test('lines for 1..5 tasks in every language; none = one honest sentence', () => {
    for (const lang of ['en', 'cs', 'de']) {
      const l = estimateLines(per, lang);
      assert.equal(l.length, 5); assert.ok(l[2].includes('6') && l[2].includes('3.8'), l[2]);
      assert.equal(estimateLines(null, lang).length, 1);
    }
    assert.match(estimateLines(null, 'cs')[0], /odhad zatím nemám, změřím první zadání/);
  });
});

const idea = (n, comments = []) => ({ number: n, state: 'open', user: { login: OWNER, type: 'User' }, labels: [{ name: IDEA_LABEL }], body: 'chci tlačítko', comments });
const fakeGh = (fail = false) => ({ calls: [], call: async function (m, p, b) { this.calls.push({ m, p, b }); if (fail) { const e = new Error('x'); e.status = 500; throw e; } return {}; } });

describe('estimateStep', () => {
  const rows = tasks([2, 2, 2, 2, 2]);
  test('live: one comment with the mark, once per idea', async () => {
    const gh = fakeGh(); const snap = { ideas: [idea(5)] };
    const r = await estimateStep({ client: gh, snap, candidates: [{ target: 5 }], rows, write: true, now: NOW });
    assert.equal(gh.calls.length, 1);
    assert.equal(gh.calls[0].p, '/issues/5/comments');
    assert.ok(gh.calls[0].b.body.startsWith(ESTIMATE_MARK));
    assert.ok(r.lines.length === 1);
    await estimateStep({ client: gh, snap, candidates: [{ target: 5 }], rows, write: true, now: NOW });
    assert.equal(gh.calls.length, 1, 'second tick writes nothing');
  });
  test('no history: the comment says "not measured yet", never a number', async () => {
    const gh = fakeGh();
    await estimateStep({ client: gh, snap: { ideas: [idea(5)] }, candidates: [{ target: 5 }], rows: [], write: true, now: NOW, lang: 'cs' });
    assert.match(gh.calls[0].b.body, /odhad zatím nemám/); assert.doesNotMatch(gh.calls[0].b.body, /≈/);
  });
  test('shadow writes nothing; a failed write is a line, not a throw', async () => {
    const gh = fakeGh(); const s = await estimateStep({ client: gh, snap: { ideas: [idea(5)] }, candidates: [{ target: 5 }], rows, write: false, now: NOW });
    assert.equal(gh.calls.length, 0); assert.match(s.lines[0], /^stín/);
    const f = await estimateStep({ client: fakeGh(true), snap: { ideas: [idea(5)] }, candidates: [{ target: 5 }], rows, write: true, now: NOW });
    assert.match(f.lines[0], /HTTP 500/);
  });
  test('the comment is no answer of the person and no mark of the role', () => {
    const c = { id: 7, user: { login: OWNER, type: 'User' }, body: estimateComment(null), created_at: day(0) };
    const ask = { id: 6, user: { login: OWNER, type: 'User' }, body: `${IDEA_ASK_MARK}\notázka`, created_at: day(0) };
    assert.equal(ideaState(idea(5, [ask, c]), ACTORS).state, 'ask');
    assert.equal(ideaAnswers(idea(5, [ask, c]), ACTORS).answered, false);
    assert.equal(ideaState(idea(5, [c]), ACTORS).state, 'new');
  });
  test('zadavatelRiskStep: without usageRows nothing is written (backward compatible); with rows the estimate goes before the role starts', async () => {
    const mk = () => ({ client: fakeGh(), snap: { ideas: [idea(5)], issues: [], now: NOW }, wq, riskCfg: {}, actors: ACTORS, write: true, now: NOW });
    const a = mk(); await zadavatelRiskStep(a); assert.equal(a.client.calls.length, 0);
    const b = mk(); await zadavatelRiskStep({ ...b, usageRows: rows }); assert.equal(b.client.calls.filter((c) => c.p === '/issues/5/comments').length, 1);
  });
  test('the Routine payload shape is untouched (#N only)', () => assert.ok(SESSIONS_PAYLOAD_RE.test('#5') && !SESSIONS_PAYLOAD_RE.test('#5 odhad:3')));
});
