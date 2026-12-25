// Ported from <upstream> scripts/ops/__tests__/adaptive-cap.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// Floating concurrency cap (adaptiveCaps), measurements and the slot / flight helpers of the ledger. Pure functions over synthetic data, no network.
// Not here (slice #114, work selection): planCaps / selectWork over a snapshot (tests `planCaps: …` and the helper order).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { adaptiveCaps, throughputOf, unitsPerSession } from '../adaptive-cap.mjs';
import { slotFor, flightText } from '../dispatch-ledger.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const NOW = new Date('2026-11-15T22:00:00Z'); // neděle, ~23 h do resetu (pondělí 22:00 Praha)
const RESET = new Date('2026-11-09T21:00:00Z'); // pondělí 22:00 Praha
const FIXED = { impl: 5, helpers: 4 };
const watchOf = (o = {}) => ({ stage: '🟢', measured: true, used: 40, pctPerUnit: 0.05, reset: RESET, ...o });
// DISPECER-TEMPO-1 (#1780): tyto testy pinují stupeň „normalne“ (výchozí konfigurace je „naplno“ bez stropu — dispatch-tempo.test).
const NORMAL = { level: 'normalne', until: '2026-11-30T21:00:00.000Z' };
const caps = (o = {}) => adaptiveCaps({ watch: watchOf(), backlog: 0, throughput: 4, cfg, fixed: FIXED, now: NOW, unitsPerSession: 4, tempo: NORMAL, ...o });

describe('adaptiveCaps', () => {
  test('velká rezerva + rychlý kapitán → impl roste nad dřívější strop 6 / 12', () => {
    const r = caps({ watch: watchOf({ used: 5 }), throughput: 20 });
    assert.ok(r.impl > 12, `impl ${r.impl}`);
    assert.ok(r.reason.includes('tokeny') && r.reason.includes('kapitán'));
  });
  test('rezerva klesá → impl klesá spojitě (nikdy neroste)', () => {
    let prev = Infinity;
    for (const used of [5, 20, 40, 60, 80, 88]) { const r = caps({ watch: watchOf({ used }), throughput: 50 }); assert.ok(r.impl <= prev, `used ${used}: ${r.impl} > ${prev}`); prev = r.impl; }
    assert.ok(caps({ watch: watchOf({ used: 5 }), throughput: 50 }).impl > caps({ watch: watchOf({ used: 88 }), throughput: 50 }).impl);
  });
  test('pomalý kapitán / velký zásobník → impl klesá', () => {
    const base = caps({ watch: watchOf({ used: 5 }), throughput: 6, backlog: 0 });
    const full = caps({ watch: watchOf({ used: 5 }), throughput: 6, backlog: 8 });
    const slow = caps({ watch: watchOf({ used: 5 }), throughput: 1, backlog: 0 });
    assert.ok(full.impl < base.impl && slow.impl < base.impl);
    assert.equal(caps({ watch: watchOf({ used: 5 }), throughput: 1, backlog: 50 }).impl, 1); // train min 1
  });
  test('zásobník zvyšuje počet pomocníků', () => {
    const w = watchOf({ used: 60 }); // váže tokenová složka, ne kapitán
    assert.equal(caps({ watch: w, throughput: 500, backlog: 5 }).helpers, caps({ watch: w, throughput: 500, backlog: 0 }).helpers + 5);
  });
  test('⛔ → 0/0, 🔴 → impl ≤ 1', () => {
    const stop = caps({ watch: watchOf({ stage: '⛔' }) });
    assert.deepEqual([stop.impl, stop.helpers], [0, 0]);
    assert.ok(caps({ watch: watchOf({ stage: '🔴', used: 5 }), throughput: 50 }).impl <= 1);
  });
  test('chybí měření → pevný strop pro tu složku (ne hardMax)', () => {
    assert.equal(caps({ watch: watchOf({ measured: false }), throughput: null }).impl, FIXED.impl);
    assert.equal(caps({ watch: watchOf({ measured: false }), throughput: null }).helpers, FIXED.helpers);
    assert.equal(caps({ watch: watchOf({ used: 5 }), throughput: null }).impl, FIXED.impl); // tokeny jsou, propustnost ne
    assert.ok(caps({ watch: null, throughput: 50 }).impl <= 50 && caps({ watch: null, throughput: 50 }).impl >= 1);
  });
  test('nic nepřekročí hardMax', () => {
    const c = { ...cfg, adaptive: { ...cfg.adaptive, hardMax: 7 } };
    const r = caps({ cfg: c, watch: watchOf({ used: 0 }), throughput: 500, backlog: 40 });
    assert.ok(r.impl <= 7 && r.helpers <= 7);
  });
  test('/strop N = ruční horní mez impl', () => {
    const open = caps({ watch: watchOf({ used: 5 }), throughput: 30 });
    assert.ok(open.impl > 4);
    assert.equal(caps({ watch: watchOf({ used: 5 }), throughput: 30, manual: 4 }).impl, 4);
  });
  test('enabled: false nebo bez bloku = přesně dnešní stropy', () => {
    for (const c of [{ ...cfg, adaptive: { ...cfg.adaptive, enabled: false } }, { ...cfg, adaptive: undefined }]) {
      assert.deepEqual(caps({ cfg: c, watch: watchOf({ used: 0 }), throughput: 100 }), { impl: 5, helpers: 4, reason: null });
    }
  });
});

// STROP-POD-PLANEM (#1490): spodní mez pod plánem. Incident 20. 11.: tokeny 37 % / plán 76 %, a přesto impl 1/1.
describe('spodní mez pod plánem', () => {
  const under = (o = {}) => watchOf({ used: 37, plan: 76, forecast: 38, ...o });
  // kapitán 0,17 PR/h, zásobník 7 → byTrain 1; tokeny drží byTokens na 1 (úzký plán: dlouhý horizont)
  // DISPECER-TEMPO-1 (#1780): tyto meze (20 / 15 / 3) jsou stupeň „normálně“ — výchozí stupeň konfigurace je „naplno“ (dispatch-tempo.test).
  const normal = { ...cfg, adaptive: { ...cfg.adaptive, defaultTempo: 'normalne' } };
  const slow = (o = {}) => caps({ cfg: normal, watch: under(), throughput: 0.17, backlog: 7, ...o });
  test('(a) 🟢, 37 / 76, předpověď 38 → impl 3 + důvod', () => {
    const r = slow({ cfg: { ...normal, adaptive: { ...normal.adaptive, trainSlack: 1.5 } } });
    assert.equal(r.impl, 3);
    assert.match(r.reason, /pod plánem ≥ 3 \(spotřeba 37 % \/ plán 76 %\)/);
  });
  test('(b) fixed.impl = 2 → 2', () => assert.equal(slow({ fixed: { impl: 2, helpers: 4 } }).impl, 2));
  test('(c) ruční /strop 1 přebíjí', () => assert.equal(slow({ manual: 1 }).impl, 1));
  test('(d) stupeň 🟡 → beze změny', () => {
    const r = slow({ watch: under({ stage: '🟡' }) });
    assert.equal(r.impl, 1);
    assert.ok(!r.reason.includes('pod plánem'));
  });
  test('(e) rozdíl pod plánem < 20 → beze změny', () => assert.equal(slow({ watch: under({ used: 60 }) }).impl, 1));
  test('(f) předpověď 80 → beze změny', () => assert.equal(slow({ watch: under({ forecast: 80 }) }).impl, 1));
  test('(g) měření chybí → beze změny', () => assert.equal(slow({ watch: under({ measured: false }) }).impl, 1));
  test('(h) 🔴 → ≤ 1', () => assert.ok(slow({ watch: under({ stage: '🔴' }) }).impl <= 1));
  test('hardMax a ⛔ mají přednost', () => {
    assert.equal(slow({ cfg: { ...normal, adaptive: { ...normal.adaptive, hardMax: 2 } } }).impl, 2);
    assert.equal(slow({ watch: under({ stage: '⛔' }) }).impl, 0);
  });
});

describe('měření', () => {
  test('throughputOf: sloučená PR za 6 h / 6; bez merged_at = null', () => {
    const at = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
    assert.equal(throughputOf([{ merged_at: at(1) }, { merged_at: at(5) }, { merged_at: at(7) }, { merged_at: null }], NOW), 2 / 6);
    assert.equal(throughputOf([{ number: 1 }], NOW), null);
    assert.equal(throughputOf([], NOW), null);
  });
  test('unitsPerSession: průměr evidence 7 dní, jinak počáteční odhad', () => {
    const tw = cfg.tokenWatch;
    assert.equal(unitsPerSession([], NOW, tw), tw.unitsPerRun['implementator:sonnet']);
    const e = [{ mode: 'live', druh: 'implementator', model: 'opus', http: 200, ts: '2026-11-11T10:00:00Z' }, { mode: 'live', druh: 'implementator', model: 'sonnet', http: 200, ts: '2026-11-11T11:00:00Z' }];
    assert.equal(unitsPerSession(e, NOW, tw), (tw.unitsPerRun['implementator:opus'] + tw.unitsPerRun['implementator:sonnet']) / 2);
  });
});

describe('napojení: slotFor / flightText / planCaps', () => {
  const wq = loadWorkQueue();
  test('slotFor bere plovoucí stropy, bez nich pevné', () => {
    assert.equal(slotFor('implementator', cfg, wq, { impl: 9, helpers: 7 }).cap, 9);
    assert.equal(slotFor('recenzent', cfg, wq, { impl: 9, helpers: 7 }).cap, 7);
    assert.equal(slotFor('implementator', cfg, wq).cap, wq.limits.maxParallelSessions);
    assert.equal(slotFor('recenzent', cfg, wq).cap, cfg.tick.maxParallelHelpers);
  });
  test('flightText: řádek s důvodem', () => {
    assert.match(flightText([], [], 9, 7, 'tokeny 9'), /impl 0\/9 · pomocníci 0\/7 \(plovoucí: tokeny 9\)/);
    assert.ok(!flightText([], [], 5, 4).includes('plovoucí'));
  });
});
