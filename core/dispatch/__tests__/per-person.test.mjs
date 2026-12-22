// T8i (issue #229): a cap on the running sessions of ONE requester (`limits.perPerson.concurrent`). One person floods the queue -> the other still runs; no config = today.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { implementatorCandidates } from '../dispatch-work.mjs';
import { perPersonCap, perPersonProblem, personLoad, requesterOf, safeLogin } from '../per-person.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { OWNER, REPO, loadDispatch, releaseLabels, repair, wq as baseWq } from './work-helpers.mjs';

const NOW = new Date('2026-11-13T10:00:00Z');
const BEA = 'bea-dev';
const ACTORS = [OWNER, BEA];
const cfg = { ...loadDispatch(), repo: REPO };
const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
const wqWith = ({ cap = 6, perPerson } = {}) => ({ ...baseWq, limits: { ...baseWq.limits, maxParallelSessions: cap, ...(perPerson ? { perPerson } : {}) } });

const body = (touches) => [`<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: ${touches}\nbudget: 60\n-->`, '', '# název', 'MODEL: sonnet', '', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
const review = (b) => ({ id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-11-13T08:00:00Z', updated_at: '2026-11-13T08:00:00Z', body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') });
const issue = (number, login, lbls = ['prompt', 'prompt:pripraveno']) => { const b = body(`src/part${number}.ts`); return { number, state: 'open', body: b, labels: lbls, author_association: 'OWNER', user: { login }, comments: [review(b)] }; };
const snapOf = (issues) => ({ now: NOW, repo: REPO, issues, closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
const keyOf = (i) => `implementator:${i.number}:${bodySha256(i.body)}`;
const waiting = (i, extra = {}) => ({ ts: '2026-11-13T09:50:00Z', mode: 'live', http: 200, vysledek: 'ceka', druh: 'implementator', target: i.number, key: keyOf(i), ...extra });
const cand = (issues, { entries = [], ...o } = {}) => implementatorCandidates(snapOf(issues), { wq: wqWith(o), releaseLabels, cfg, entries, actors: ACTORS }).candidates;

// the requester OWNER floods the queue (4 ready tasks, lower numbers = first in the queue), BEA has one
const flood = [issue(10, OWNER), issue(11, OWNER), issue(12, OWNER), issue(13, OWNER), issue(20, BEA)];

describe('perPerson helpers', () => {
  test('the cap: positive integer, absent = null, invalid = a problem (and "no cap" if it still gets here)', () => {
    assert.equal(perPersonCap(wqWith({ perPerson: { concurrent: 2 } })), 2);
    assert.equal(perPersonCap(wqWith()), null);
    for (const bad of [{ concurrent: 0 }, { concurrent: 1.5 }, { concurrent: '2' }, { max: 1 }, [], null]) assert.notEqual(perPersonProblem({ perPerson: bad }), null, JSON.stringify(bad));
    assert.equal(perPersonProblem({}), null);
    assert.equal(perPersonCap({ limits: { perPerson: { concurrent: 0 } } }), null);
  });
  test('requester: only a safe GitHub login goes on', () => {
    assert.equal(requesterOf({ user: { login: 'bea-dev' } }), 'bea-dev');
    assert.equal(requesterOf({ user: { login: 'x[bot]' } }), 'x[bot]');
    for (const bad of ['', 'a b', '<script>', 'x'.repeat(60), null, undefined]) assert.equal(safeLogin(bad), null);
  });
  test('load: waiting rows + running issues without a row, one issue counts once', () => {
    const by = { 10: OWNER, 11: OWNER, 20: BEA };
    const load = personLoad([waiting(flood[0]), waiting(flood[1], { zadavatel: OWNER }), { ...waiting(flood[2]), vysledek: 'uspech' }], [10, 20], (n) => by[n] ?? null);
    assert.equal(load.get(OWNER), 2);
    assert.equal(load.get(BEA), 1);
  });
});

describe('selection with limits.perPerson.concurrent', () => {
  test('no cap = today: the first tasks of the queue, all of the flooding person', () => {
    assert.deepEqual(cand(flood, { cap: 3 }).map((c) => c.target), [10, 11, 12]);
  });
  test('cap 1: the flooding person gets one slot, the other person runs too', () => {
    const r = cand(flood, { cap: 3, perPerson: { concurrent: 1 } });
    assert.deepEqual(r.map((c) => c.target), [10, 20]);
    assert.deepEqual(r.map((c) => c.zadavatel), [OWNER, BEA]);
  });
  test('a person who already has a session running is deferred, the queue goes on with the others', () => {
    const r = cand(flood, { cap: 3, perPerson: { concurrent: 1 }, entries: [waiting(flood[0])] });
    assert.deepEqual(r.map((c) => c.target), [20]);
  });
  test('a task started by hand (label running, no row) counts into the load', () => {
    const issues = [issue(9, OWNER, ['prompt', 'prompt:bezi']), ...flood];
    assert.deepEqual(cand(issues, { cap: 4, perPerson: { concurrent: 1 } }).map((c) => c.target), [20]);
    assert.deepEqual(cand(issues, { cap: 4, perPerson: { concurrent: 2 } }).map((c) => c.target), [10, 20]);
  });
});

describe('runTick with limits.perPerson.concurrent', () => {
  const tick = (o = {}) => runTick({
    snap: snapOf(flood), entries: o.entries ?? [], cfg, wq: wqWith({ cap: 3, perPerson: o.perPerson }), mode: 'shadow', now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }),
    fire: async () => ({ http: 200, vysledek: 'ceka' }), releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: cfg.models, lang: 'en',
  });
  test('two people: one floods the queue, the other still runs; the row names the requester', async () => {
    const r = await tick({ perPerson: { concurrent: 1 } });
    const started = r.entries.filter((e) => e.vysledek === 'stin');
    assert.deepEqual(started.map((e) => e.target), [10, 20]);
    assert.deepEqual(started.map((e) => e.zadavatel), [OWNER, BEA]);
  });
  test('without the cap the flooding person takes the slots (today) and the row still names the requester', async () => {
    const r = await tick();
    assert.deepEqual(r.entries.filter((e) => e.vysledek === 'stin').map((e) => e.target), [10, 11, 12]);
  });
  test('a running session of the requester (a ledger row) defers his next task in the tick, the next requester goes', async () => {
    const r = await tick({ perPerson: { concurrent: 1 }, entries: [waiting(flood[0])] });
    assert.deepEqual(r.entries.filter((e) => e.vysledek === 'stin').map((e) => e.target), [20]);
  });
});

describe('configuration', () => {
  test('an invalid cap is an error at load, never silently "no cap"', async () => {
    const { loadDispatcherContext } = await import('../dispatcher-context.mjs');
    const { FIXTURE_PROJECT } = await import('#core/fixtures/project.mjs');
    assert.throws(() => loadDispatcherContext(FIXTURE_PROJECT, { repair, wq: wqWith({ perPerson: { concurrent: 0 } }) }), /limits\.perPerson\.concurrent must be a positive integer/);
    assert.doesNotThrow(() => loadDispatcherContext(FIXTURE_PROJECT, { repair, wq: wqWith({ perPerson: { concurrent: 2 } }) }));
    assert.doesNotThrow(() => loadDispatcherContext(FIXTURE_PROJECT, { repair, wq: wqWith() }));
  });
});
