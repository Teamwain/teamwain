// Ported from <upstream> scripts/ops/__tests__/adaptive-cap.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): the part that belongs to the work selection (T2l2): planCaps over a snapshot and the order of helpers by issue priority.
// The rest of that file (adaptiveCaps, slotFor, flightText) is ported in adaptive-cap.test.mjs (T2l1b). Parity notes in work-helpers.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { selectWork, planCaps } from '../dispatch-work.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { ACTORS, FIXTURE_PROJECT, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), repo: REPO };
const NOW = new Date('2026-11-15T22:00:00Z'); // Sunday, ~23 h to the reset (Monday 22:00 Prague)
const RESET = new Date('2026-11-09T21:00:00Z');
const watchOf = (o = {}) => ({ stage: '🟢', measured: true, used: 40, pctPerUnit: 0.05, reset: RESET, ...o });

describe('napojení: planCaps / selectWork (výběr práce)', () => {
  const train = { ...loadProjectFile('releaseTrain', FIXTURE_PROJECT) };
  const pr = (number, refs, extra = {}) => ({ number, draft: true, title: 't', body: `Refs #${refs}`, labels: [], head: { sha: 'a'.repeat(40), repoFull: REPO }, comments: [], files: [], ...extra });
  const snap = (prs, recentPrs = [], issues = []) => ({ now: NOW, repo: REPO, issues, closedOrMerged: new Set(), prs, recentPrs, captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
  const at = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
  test('planCaps: zásobník (ready-to-ship PR) a propustnost ze snímku', () => {
    const merged = Array.from({ length: 24 }, (_, k) => ({ number: 900 + k, merged_at: at(0.2 + k * 0.2) }));
    const ready = [1, 2, 3].map((n) => pr(n, n, { labels: [train.labels.ready] }));
    const free = planCaps(snap([], merged), { cfg, wq, watch: watchOf({ used: 5 }), repair, train, actors: ACTORS });
    const loaded = planCaps(snap(ready, merged), { cfg, wq, watch: watchOf({ used: 5 }), repair, train, actors: ACTORS });
    assert.ok(free.impl > loaded.impl && free.impl > 5, `${free.impl} vs ${loaded.impl}`); // (a) ignorovat backlog by oba stropy srovnalo
    assert.ok(loaded.helpers >= 3);
  });
  test('planCaps: /strop N (stropBot) je horní mez', () => {
    const merged = Array.from({ length: 30 }, (_, k) => ({ number: 900 + k, merged_at: at(0.1 + k * 0.1) }));
    const wqBot = { ...wq, limits: { ...wq.limits, maxParallelSessions: 4, stropBot: true } };
    assert.equal(planCaps(snap([], merged), { cfg, wq: wqBot, watch: watchOf({ used: 5 }), repair, train, actors: ACTORS }).impl, 4);
    assert.ok(planCaps(snap([], merged), { cfg, wq, watch: watchOf({ used: 5 }), repair, train, actors: ACTORS }).impl > 4);
  });
  test('pořadí pomocníků: PR z issue priority 1 před priority 3, stabilní při shodě', () => {
    const meta = (n, p) => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: ${p}\nrisk: A\ntouches: x${n}\nbudget: 10\n-->\n`;
    const issues = [{ number: 11, body: meta(11, 3), labels: [], comments: [] }, { number: 12, body: meta(12, 1), labels: [], comments: [] }, { number: 13, body: meta(13, 1), labels: [], comments: [] }];
    const rebase = [repair.labels.needsRebase];
    const prs = [pr(101, 11, { labels: rebase }), pr(102, 12, { labels: rebase }), pr(103, 99, { labels: rebase }), pr(104, 13, { labels: rebase })];
    const ctx = { cfg, wq, repair, labels: train.labels, releaseLabels: releaseLabels, train, codeAllowed: () => false, codePending: () => false, entries: [], actors: ACTORS };
    const order = selectWork(snap(prs, [], issues), ctx).candidates.filter((c) => c.druh === 'dorovnani').map((c) => c.target);
    assert.deepEqual(order, [102, 104, 101, 103]); // p1, p1 (stabilně), p3, chybí = 3 (stabilně za 101)
  });
});
