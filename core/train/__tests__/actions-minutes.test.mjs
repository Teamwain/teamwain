// Ported from <upstream> scripts/release/__tests__/actions-minutes.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// AKCE-MINUTY-1 (#1143): odhad placených minut GitHub Actions (lib/actions-minutes.mjs) — zaokrouhlení po jobech, self-hosted se nepočítá, výhled, limit běhů.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budgetFrom, estimateActionsMinutes, forecastUsd, isHostedJob, jobMinutes, minutesLine, windowStartIso } from '#core/train/actions-minutes.mjs';

const job = (sec, runner = 'GitHub Actions 7') => ({ runner_name: runner, started_at: '2026-11-05T10:00:00Z', completed_at: new Date(Date.parse('2026-11-05T10:00:00Z') + sec * 1000).toISOString() });
const NOW = new Date('2026-11-11T08:00:00Z');

test('jobMinutes: zaokrouhlení nahoru po jobech, rozběhnutý job min. 1 min, nespuštěný 0', () => {
  assert.equal(jobMinutes(job(0)), 1);
  assert.equal(jobMinutes(job(18)), 1);
  assert.equal(jobMinutes(job(60)), 1);
  assert.equal(jobMinutes(job(61)), 2);
  assert.equal(jobMinutes({ runner_name: null, started_at: null, completed_at: null }), 0);
});

test('isHostedJob: jen „GitHub Actions …“; self-hosted a nespuštěné ne', () => {
  assert.equal(isHostedJob({ runner_name: 'GitHub Actions 12' }), true);
  assert.equal(isHostedJob({ runner_name: 'self-hosted-abc' }), false);
  assert.equal(isHostedJob({ runner_name: null }), false);
});

test('estimate: sečte jen hosted joby (2 × 18 s = 2 min, 61 s = 2 min, self-hosted 0) × $0,006', async () => {
  const calls = [];
  const client = { call: async (m, path) => { calls.push(path); return path.includes('/jobs') ? { jobs: [job(18), job(18), job(61), job(500, 'self-hosted-1'), { runner_name: null }] } : { workflow_runs: [{ id: 1 }] }; } };
  const r = await estimateActionsMinutes(client, NOW);
  assert.equal(r.minutes, 4);
  assert.ok(Math.abs(r.usd - 0.024) < 1e-9);
  assert.equal(r.incomplete, false);
  assert.match(calls[0], /created=%3E%3D2026-11-10T08%3A00%3A00Z/);
});

test('výhled: 24 h × dny v měsíci (30 dní), okno = now − 24 h', () => {
  assert.ok(Math.abs(forecastUsd(0.5, NOW) - 15) < 1e-9);
  assert.equal(windowStartIso(NOW), '2026-11-10T08:00:00Z');
});

test('400 běhů za 24 h: nejvýš 150 běhů + stránky, incomplete', async () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));
  const calls = [];
  const client = { call: async (m, path) => { calls.push(path); return path.includes('/jobs') ? { jobs: [] } : { workflow_runs: mk(100) }; } };
  const r = await estimateActionsMinutes(client, NOW);
  assert.equal(r.runs, 150);
  assert.equal(r.incomplete, true);
  assert.equal(calls.filter((c) => c.includes('/jobs')).length, 150);
  assert.ok(calls.length <= 150 + 2);
  assert.match(minutesLine(r), /odhad neúplný/);
});

test('minutesLine: ⚠️ jen když výhled > rozpočet; budgetFrom výchozí 18', () => {
  assert.equal(minutesLine({ usd: 0.48, forecast: 14.4, incomplete: false }, 18), '💵 GitHub minuty za 24 h: $0.48 · tempo → výhled $14.40 za měsíc z $18');
  assert.ok(minutesLine({ usd: 9, forecast: 25, incomplete: false }, 18).startsWith('⚠️ '));
  assert.equal(budgetFrom({}), 18);
  assert.equal(budgetFrom({ actionsBudgetUsd: 25 }), 25);
});
