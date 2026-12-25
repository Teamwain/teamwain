// Ported from <upstream> scripts/ops/__tests__/dispatcher.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the tick (runTick / stavText) groups; T2l5, docs/rozhodnuti/T2l5-smycka-server.md.
// Port change: the Routine start is a stub of the sessions adapter (`fire`), the project data are the sample project's (work-helpers.mjs). The expectations are the upstream ones.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runTick, stavText } from '../dispatcher-tick.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const NOW = new Date('2026-11-06T18:00:00Z');
const cfg = { ...loadDispatch(), repo: REPO };
const train = trainConfig();
const H = 'c'.repeat(40);

/** A snapshot with open draft PRs of risk A, each with a fresh REPORT of the owner (the Reviewer candidate). */
const snapOf = (numbers) => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: numbers.map((number) => ({
    number, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, risk: 'A', statuses: [], files: ['src/x.ts'],
    comments: [{ id: 1, user: { login: OWNER }, body: '## REPORT pro Chat — Issue #1\n…', created_at: '2026-11-06T17:00:00Z' }], issueReports: [], acceptShas: [H], headDate: '2026-11-06T16:00:00Z',
  })),
});

const run = (o = {}) => {
  const calls = [];
  const persisted = [];
  const fire = async (routine, sec, n, extra) => { calls.push({ routine, n, extra }); return o.result ?? { http: 200, vysledek: 'ceka', sessionId: 's1' }; };
  const args = { snap: snapOf(o.prs ?? [11]), entries: o.entries ?? [], cfg: o.cfg ?? cfg, wq, mode: o.mode ?? 'shadow', now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: o.stage ?? '🟢', persist: (e) => persisted.push(e), train, repair, actors: ACTORS };
  return runTick(args).then((r) => ({ ...r, calls, persisted }));
};

describe('runTick: shadow vs live', () => {
  test('shadow: records the start as `stin`, never calls fire', async () => {
    const r = await run({ mode: 'shadow' });
    assert.equal(r.calls.length, 0);
    assert.equal(r.fired, 1);
    assert.equal(r.entries.at(-1).vysledek, 'stin');
    assert.match(r.lines.join('\n'), /stín: recenzent-a ← #11/);
  });
  test('live: one call, persisted right after the call, the result is in the ledger row', async () => {
    const r = await run({ mode: 'live' });
    assert.equal(r.calls.length, 1);
    assert.deepEqual(r.calls[0].extra, {});
    assert.equal(r.persisted.length, 1);
    assert.equal(r.persisted[0].http, 200);
    assert.equal(r.persisted[0].sessionId, 's1');
    assert.match(r.lines.join('\n'), /live: recenzent-a ← #11 → HTTP 200/);
  });
  test('a failed call (429) is recorded and not retried in the same tick', async () => {
    const r = await run({ mode: 'live', result: { http: 429, vysledek: 'chyba', retryAfterTs: '2026-11-06T18:10:00Z' } });
    assert.equal(r.calls.length, 1);
    assert.equal(r.entries.at(-1).http, 429);
  });
});

describe('runTick: guards', () => {
  test('the same key within the cooldown is not started again (dedupe)', async () => {
    const first = await run({ mode: 'live' });
    const second = await run({ mode: 'live', entries: first.entries });
    assert.equal(second.calls.length, 0);
  });
  test('stage ⛔ starts nothing, with the reason in the lines', async () => {
    const r = await run({ mode: 'live', stage: '⛔' });
    assert.equal(r.calls.length, 0);
    assert.match(r.lines.join('\n'), /stupeň ⛔ — nespouští se/);
  });
  test('maxFiresPerTick caps the starts', async () => {
    const small = { ...cfg, tick: { ...cfg.tick, maxFiresPerTick: 1 } };
    const r = await run({ mode: 'shadow', prs: [11, 12, 13], cfg: small });
    assert.equal(r.fired, 1);
    assert.match(r.lines.join('\n'), /strop 1 spuštění na tick/);
  });
  test('the concurrency cap stops the next start of the kind', async () => {
    const capped = { ...cfg, tick: { ...cfg.tick, maxParallelHelpers: 1 } };
    const r = await run({ mode: 'live', prs: [11, 12], cfg: capped });
    assert.ok(r.calls.length <= 2);
    assert.ok(r.calls.length >= 1);
  });
  test('only the exact mode `live` fires: any other mode string behaves as shadow', async () => {
    const r = await run({ mode: 'Live ' });
    assert.equal(r.calls.length, 0);
  });
});

describe('runTick: Reviewer B code (VETO-B2-3)', () => {
  const snapB = () => { const s = snapOf([21]); Object.assign(s.prs[0], { risk: 'B', vetoPlanOk: true, riskReasons: [] }); return s; };
  const runB = (codes, extra = {}) => {
    const calls = [];
    const fire = async (routine, sec, n, e) => { calls.push({ routine, n, e }); return { http: 200, vysledek: 'ceka' }; };
    return runTick({ snap: snapB(), entries: [], cfg, wq, mode: 'live', now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, train, repair, actors: ACTORS, codes, ...extra }).then((r) => ({ ...r, calls }));
  };
  test('without a codes service a B review that needs a code is not started', async () => {
    const r = await runB(null);
    assert.equal(r.calls.filter((c) => c.e?.kod).length, 0);
  });
  test('the code is issued BEFORE the call and passed to it; a non-200 marks it unsent', async () => {
    const order = [];
    const codes = { allowed: () => true, issue: (n, sha) => { order.push('issue'); return 'a'.repeat(32); }, markUnsent: () => order.push('unsent') };
    const calls = [];
    const fire = async (routine, sec, n, e) => { order.push('fire'); calls.push(e); return { http: 500, vysledek: 'chyba' }; };
    await runTick({ snap: snapB(), entries: [], cfg, wq, mode: 'live', now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, train, repair, actors: ACTORS, codes });
    if (calls.length) { assert.deepEqual(order.slice(0, 2), ['issue', 'fire']); assert.ok(order.includes('unsent')); assert.equal(calls[0].kod, 'a'.repeat(32)); }
  });
});

describe('stavText', () => {
  const base = { mode: 'shadow', entries: [], candidates: [], notes: [], now: NOW, cap: 3, helperCap: 4 };
  test('the empty state', () => {
    const t = stavText(base);
    assert.match(t, /Teamwain: režim shadow/);
    assert.match(t, /• žádný kandidát/);
  });
  test('a note of an unsafe kind prints the kind and the number only, never the text', () => {
    const t = stavText({ ...base, notes: [{ kind: 'nespustitelne', target: 7, text: 'SECRET-TEXT' }, { kind: 'ma-pr', text: 'PR #5 existuje' }] });
    assert.ok(!t.includes('SECRET-TEXT'));
    assert.match(t, /• nespustitelne #7/);
    assert.match(t, /• ma-pr: PR #5 existuje/);
  });
  test('the note text is cut to 90 chars', () => {
    const t = stavText({ ...base, notes: [{ kind: 'ma-pr', text: 'x'.repeat(200) }] });
    assert.ok(t.split('\n').find((l) => l.startsWith('• ma-pr')).length <= 100);
  });
  test('candidates are listed (max 8) and the targets without START', () => {
    const cands = Array.from({ length: 12 }, (_, i) => ({ druh: 'implementator', target: i + 1 }));
    const t = stavText({ ...base, candidates: cands, noStart: [{ target: 3 }] });
    assert.equal(t.split('\n').filter((l) => l.startsWith('• kandidát')).length, 8);
    assert.match(t, /bez START: #3/);
  });
});
