// Ported from <upstream> scripts/ops/__tests__/token-watch-reset.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// TOKENY-RESET (#1450): okno tempa 24 h nesmí sahat přes reset týdne; okno < 6 h = tempo neznámé (0).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assess } from '../token-watch.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const H = 3_600_000;
const R = Date.parse('2026-11-09T21:00:00Z'); // pondělí 22:00 Praha
const tw = { ...cfg.tokenWatch, mode: undefined };
const runs = (n, from, stepMs) => Array.from({ length: n }, (_, i) => ({ ts: new Date(from + i * stepMs).toISOString(), mode: 'live', http: 200, druh: 'implementator', model: 'opus' }));
const go = (now, entries, measurements) => assess({ tw, now: new Date(now), entries, control: { measurements } });
const meas = (ts, pct) => ({ ts: new Date(ts).toISOString(), pct });

describe('TOKENY-RESET — tempo po resetu', () => {
  test('(a) reset před 1 h, minulý týden plné běhy, /limit 1 → 🟢 bez důvodu předpověď/tempo', () => {
    const now = R + H;
    const a = go(now, runs(200, R - 20 * H, 5 * 60_000), [meas(now - 10 * 60_000, 1)]);
    assert.equal(a.pace24, 0);
    assert.equal(a.stage, '🟢', a.reasons.join('; '));
    assert.equal(a.reasons.some((r) => /předpověď|tempo/.test(r)), false);
  });
  test('(b) reset před 8 h: tempo = jednotky jen za těch 8 h, bez přepočtu na 24 h', () => {
    const now = R + 8 * H;
    const after = runs(20, R + H, 20 * 60_000);
    const before = runs(100, R - 15 * H, 5 * 60_000);
    const withPast = go(now, [...before, ...after], [meas(now - 60_000, 5)]);
    const onlyAfter = go(now, after, [meas(now - 60_000, 5)]);
    assert.ok(withPast.pace24 > 0);
    assert.equal(withPast.pace24, onlyAfter.pace24, 'běhy před resetem se nepočítají');
    const prod = (now - R > 6 * H); assert.ok(prod);
    assert.equal(withPast.forecast, withPast.used + withPast.pace24 * withPast.daysLeft);
  });
  test('(c) uprostřed týdne: okno = celých 24 h (beze změny)', () => {
    const now = R + 50 * H;
    const e = runs(30, now - 23 * H, 40 * 60_000);
    const a = go(now, e, [meas(now - 60_000, 20)]);
    const older = go(now, [...runs(50, now - 40 * H, 10 * 60_000), ...e], [meas(now - 60_000, 20)]);
    assert.ok(a.pace24 > 0);
    assert.equal(a.pace24, older.pace24, 'starší než 24 h se nepočítá');
  });
  test('(d) okno < 6 h → tempo 0, i když běhy po resetu jsou', () => {
    const now = R + 5 * H;
    const a = go(now, runs(30, R + 60_000, 5 * 60_000), [meas(now - 60_000, 5)]);
    assert.equal(a.pace24, 0);
    assert.equal(a.forecast, a.used);
  });
});
