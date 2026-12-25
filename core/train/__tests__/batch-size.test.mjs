// Parity port of upstream scripts/release/__tests__/batch-size.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { adaptiveBatchSize, batchSizeLine, gateSamples, planBatch, validateAdaptive } from '#core/train/batch-plan.mjs';

const cfg = trainConfig();
const ADAPTIVE = validateAdaptive(cfg.limits.batchAdaptive).cfg;
const FALLBACK = cfg.limits.maxPerWindow;
const size = (queue, samples, c = ADAPTIVE) => adaptiveBatchSize({ queue, samples, cfg: c, fallback: FALLBACK });
const ok = (n) => ({ prs: n, failed: false });
const bad = (n) => ({ prs: n, failed: true });
const many = (count, sample) => Array.from({ length: count }, () => sample);
const pr = (number, files = [`site/f${number}.txt`], extra = {}) => ({ number, title: `PR ${number}`, files, labels: [], ...extra });

test('konfigurace v deploy/release-train.json je platná a odpovídá zadání', () => {
  assert.deepEqual(ADAPTIVE, { greenTarget: 0.5, priorFailRate: 0.1, priorWeight: 5, historyRuns: 20, historyHours: 72, hardMax: 16 });
});

test('bez historie → prior (p̂ 10 %) → 6', () => {
  const r = size(30, []);
  assert.equal(r.size, 6);
  assert.ok(Math.abs(r.stats.p - 0.1) < 1e-9);
});

test('0 pádů ze 40 PR → velikost roste (≥ 13), omezená frontou a pojistkou', () => {
  assert.ok(size(30, many(40, ok(1))).size >= 13);
  assert.equal(size(14, many(40, ok(1))).size, 14, 'omezeno frontou');
  assert.equal(size(100, many(40, ok(1))).size, 16, 'omezeno hardMax');
});

test('3 pády z 10 PR → ≤ 3', () => {
  assert.ok(size(30, [...many(3, bad(1)), ...many(7, ok(1))]).size <= 3);
});

test('nikdy > hardMax, nikdy < 1 (při neprázdné frontě); p̂ ≥ 1 → 1; p̂ ≤ 0 → hardMax', () => {
  for (const samples of [[], many(100, ok(1)), many(100, bad(1)), many(5, bad(8))]) {
    const s = size(50, samples).size;
    assert.ok(s >= 1 && s <= 16, `velikost ${s}`);
  }
  assert.equal(size(50, many(3, bad(1)), { ...ADAPTIVE, priorWeight: 0, priorFailRate: 0 }).size, 1, 'samé pády → 1');
  assert.equal(size(50, [], { ...ADAPTIVE, priorFailRate: 0 }).size, 16, 'p̂ = 0 → hardMax');
  assert.equal(size(0, []).size, 0, 'prázdná fronta');
});

test('samples === null → min(fronta, 8) s důvodem „historie nečitelná“', () => {
  assert.deepEqual([size(20, null).size, size(3, null).size], [8, 3]);
  assert.match(size(20, null).reason, /historie nečitelná — pevný strop/);
  assert.match(batchSizeLine({ result: size(20, null), queue: 20 }), /historie nečitelná/);
});

test('enabled: false / chybí / neplatné → žádná konfigurace (dnešní plán s maxPerWindow)', () => {
  for (const bad of [undefined, null, {}, { ...cfg.limits.batchAdaptive, enabled: false }, { ...cfg.limits.batchAdaptive, enabled: 'true' },
    { ...cfg.limits.batchAdaptive, greenTarget: 1 }, { ...cfg.limits.batchAdaptive, greenTarget: 0 }, { ...cfg.limits.batchAdaptive, hardMax: 0 },
    { ...cfg.limits.batchAdaptive, historyRuns: 0 }, { ...cfg.limits.batchAdaptive, priorFailRate: -1 }]) {
    assert.equal(validateAdaptive(bad).cfg, null, JSON.stringify(bad));
  }
  const prs = Array.from({ length: 10 }, (_, i) => pr(i + 1));
  const { order, deferred } = planBatch(prs, cfg, { size: undefined });
  assert.equal(order.length, 8, 'bez size přesně dnešek');
  assert.ok(deferred.every((d) => /strop 8/.test(d.reason)));
  assert.match(batchSizeLine({ result: null, queue: 10, fallbackWhy: 'x' }), /^⚠️/);
});

test('gateSamples: slot = 1 PR, „celá dávka (5 PR)“ = 5 PR; sondy, cancelled, skipped, timed_out se nepočítají', () => {
  const P = 'Sloty, sloučení a souhrn / ';
  const jobs = [
    { name: `${P}PR č. 1 v pořadí / Brána check:full (runner-x)`, conclusion: 'success' },
    { name: `${P}PR č. 2 v pořadí / Brána check:full (runner-x)`, conclusion: 'failure' },
    { name: `${P}PR č. 3 v pořadí / Brána check:full (runner-x)`, conclusion: 'cancelled' },
    { name: `${P}PR č. 4 v pořadí / Brána check:full (runner-x)`, conclusion: 'skipped' },
    { name: `${P}PR č. 5 v pořadí / Brána check:full (runner-x)`, conclusion: 'timed_out' },
    { name: `${P}Dávková brána (CAPTAIN_BATCH) / Brána — celá dávka / Brána check:full (runner-x) — celá dávka (5 PR)`, conclusion: 'success' },
    { name: `${P}Dávková brána (CAPTAIN_BATCH) / Brána — sonda 1 / Brána check:full (runner-x) — prefix 2 z 5`, conclusion: 'failure' },
    { name: `${P}Dávková brána (CAPTAIN_BATCH) / Brána — celá dávka`, conclusion: 'failure' },
    { name: `${P}Po sloučení (kontroly masteru + docs regen)`, conclusion: 'success' },
  ];
  assert.deepEqual(gateSamples(jobs), [{ prs: 1, failed: false }, { prs: 1, failed: true }, { prs: 5, failed: false }]);
  assert.deepEqual(gateSamples(null), []);
});

test('planBatch se size 3 a frontou 5 → 3 v pořadí, 2 odložené s cap: true; [shared] dál poslední', () => {
  const prs = [1, 2, 3, 4, 5].map((n) => pr(n));
  const { order, deferred } = planBatch(prs, cfg, { size: 3 });
  assert.deepEqual(order.map((p) => p.number), [1, 2, 3]);
  assert.deepEqual(deferred.map((d) => [d.number, d.cap]), [[4, true], [5, true]]);
  const withShared = [pr(1), pr(2, ['llmRouter.ts'], { title: '[shared] r', labels: ['hotfix'] }), pr(3)];
  const r = planBatch(withShared, cfg, { size: 3 });
  assert.equal(r.order.at(-1).number, 2);
  assert.deepEqual(r.order.map((p) => p.rank), [1, 2, 3]);
  // odložení kvůli [shared] ani workflow nemá cap
  const wf = planBatch([pr(1), pr(2, ['.github/workflows/x.yml'])], cfg, { size: 3 });
  assert.equal(wf.deferred[0].cap, undefined);
});
