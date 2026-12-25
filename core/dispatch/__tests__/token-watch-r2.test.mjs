// Ported from <upstream> scripts/ops/__tests__/token-watch-r2.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// TOKENY-R2-JEN-POJISTKA-90 (#1383): režim `mode: 'owner'` — brzdí jen změřená spotřeba ≥ safetyPct a ruční pauza.
// Čisté funkce nad syntetickými daty s pevnými hodinami, bez sítě.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assess, tokensLine, stageMessage } from '../token-watch.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const HOUR = 3_600_000;
const RESET = Date.parse('2026-11-09T21:00:00Z'); // pondělí 22:00 Praha (zimní čas)
const ownerTw = { ...cfg.tokenWatch, mode: 'owner', safetyPct: 90 };
const meas = (ts, pct) => ({ ts: new Date(ts).toISOString(), pct });
const runs = (n, from, model = 'opus') => Array.from({ length: n }, (_, i) => ({ ts: new Date(from + i * 60_000).toISOString(), mode: 'live', http: 200, druh: 'implementator', model }));
const run = ({ now, entries = [], control, tw = ownerTw }) => assess({ tw, now: new Date(now), entries, control });

describe('TOKENY-R2 — režim owner', () => {
  test('konfigurace: mode owner, safetyPct 90', () => {
    assert.equal(cfg.tokenWatch.mode, 'owner');
    assert.equal(cfg.tokenWatch.safetyPct, 90);
  });
  test('(a) 17. 11.: /limit 4 v 07:41, nafouknutý pctPerUnit z běhů Opus → 🟢', () => {
    const week = Date.parse('2026-11-16T21:00:00Z');
    const t = Date.parse('2026-11-17T06:41:00Z'); // 07:41 Praha
    const now = t + 68 * 60_000;
    const entries = [...runs(1, week + 60_000), ...runs(40, t + 5 * 60_000)];
    const a = run({ now, entries, control: { measurements: [meas(week + 3_600_000, 1), meas(t, 4)] } });
    assert.equal(a.stage, '🟢');
    assert.equal(a.used, 4);
    assert.ok(a.estimatedUsed > a.used, 'odhad je jen informace');
  });
  test('(b) 16. 11.: reset 22:00, /limit 1 ve 22:19, plný minulý týden v entries → 🟢', () => {
    const reset = Date.parse('2026-11-16T21:00:00Z');
    const now = reset + 80 * 60_000;
    const entries = runs(200, reset - 5 * 24 * HOUR, 'opus');
    const a = run({ now, entries, control: { measurements: [meas(reset + 19 * 60_000, 1)] } });
    assert.equal(a.stage, '🟢');
    assert.deepEqual(a.reasons, []);
  });
  test('(c) měření 89 % → 🟢, 90 % → 🔴', () => {
    const now = RESET + 2 * 24 * HOUR;
    const at = (pct) => run({ now, control: { measurements: [meas(now - HOUR, pct)] } });
    assert.equal(at(89).stage, '🟢');
    assert.equal(at(90).stage, '🔴');
    assert.ok(stageMessage(at(90)).includes('změřeno'));
  });
  test('(c2) pojistka je na měření, ne na odhadu: odhad ≥ 90 % při měření 5 % → 🟢', () => {
    const now = RESET + 2 * 24 * HOUR;
    const a = run({ now, entries: runs(400, now - 3 * HOUR), control: { measurements: [meas(now - 3.5 * HOUR, 5)] } });
    assert.ok(a.estimatedUsed >= 90);
    assert.equal(a.stage, '🟢');
  });
  test('(d) měření 30 h staré → 🟢, v řádku věk měření', () => {
    const now = RESET + 3 * 24 * HOUR;
    const a = run({ now, control: { measurements: [meas(now - 30 * HOUR, 20)] } });
    assert.equal(a.stage, '🟢');
    assert.ok(tokensLine(a, new Date(now)).includes('měřeno před 30 h'));
  });
  test('(e) podíl Opusu 95 % → 🟢', () => {
    const now = RESET + 2 * 24 * HOUR;
    const a = run({ now, entries: [...runs(19, now - 5 * HOUR), ...runs(1, now - 4 * HOUR, 'sonnet')], control: { measurements: [meas(now - HOUR, 30)] } });
    assert.ok(a.opusShare >= 0.9);
    assert.equal(a.stage, '🟢');
  });
  test('(f) závěr týdne, měření 85 % → 🟢', () => {
    const now = RESET + 7 * 24 * HOUR - 10 * HOUR;
    assert.equal(run({ now, control: { measurements: [meas(now - HOUR, 85)] } }).stage, '🟢');
  });
  test('(g) ruční pauza → ⛔', () => {
    const now = RESET + 2 * 24 * HOUR;
    const a = run({ now, control: { paused: true, measurements: [meas(now - HOUR, 5)] } });
    assert.equal(a.stage, '⛔');
  });
  test('(h) po resetu bez měření (měření minulého týdne se nepočítá) → 🟢, used 0', () => {
    const now = RESET + 2 * HOUR;
    const a = run({ now, control: { measurements: [meas(RESET - 3 * HOUR, 95)] } });
    assert.equal(a.stage, '🟢');
    assert.equal(a.used, 0);
  });
  test('(i) bez mode → dnešní chování (pojistka není jediná brzda)', () => {
    const { mode: _m, ...legacy } = ownerTw;
    const now = RESET + 2 * 24 * HOUR;
    const a = run({ now, tw: legacy, control: { measurements: [meas(now - 30 * HOUR, 20)] } });
    assert.notEqual(a.stage, '🟢', 'staré 24h pravidlo měření platí dál');
    assert.equal(a.mode, undefined);
  });
  test('řádek Tokeny: měření + odhad + plán, bez předpovědi', () => {
    const now = RESET + 2 * 24 * HOUR;
    const line = tokensLine(run({ now, control: { measurements: [meas(now - HOUR, 5)] } }), new Date(now));
    assert.match(line, /^Tokeny: 🟢 5 % \(měřeno před 1 h\) · odhad ~\d+ % · plán \d+ %$/);
    assert.equal(line.includes('předpověď'), false);
  });
});

describe('TOKENY-POJISTKA-ZAVER-1 (#1617) — pojistka v závěru týdne', () => {
  const END = RESET + 7 * 24 * HOUR; // příští reset
  const at = (hoursToReset, pct, tw = ownerTw) => run({ now: END - hoursToReset * HOUR, tw, control: { measurements: [meas(END - hoursToReset * HOUR - HOUR, pct)] } });
  test('92 % změřeno, 5 h do resetu → 🟢, práh 97 (závěr týdne)', () => {
    const a = at(5, 92);
    assert.equal(a.stage, '🟢');
    assert.equal(a.safetyPct, 97);
    assert.match(tokensLine(a, new Date(END - 5 * HOUR)), /pojistka 97 % \(závěr týdne\)/);
  });
  test('97 % změřeno, 5 h do resetu → 🔴, důvod nese práh 97', () => {
    const a = at(5, 97);
    assert.equal(a.stage, '🔴');
    assert.match(a.reasons[0], /pojistka 97 % \(závěr týdne\)/);
  });
  test('92 % změřeno, 30 h do resetu → 🔴, práh 90 beze změny', () => {
    const a = at(30, 92);
    assert.equal(a.stage, '🔴');
    assert.equal(a.safetyPct, 90);
    assert.equal(a.safetySource, null);
  });
  test('chybějící / neplatné endgame → práh 90 (fail safe)', () => {
    for (const eg of [undefined, { reservePct: 3 }, { reservePct: 'x', reserveHours: 12 }, { reservePct: 3, reserveHours: 0 }, { reservePct: 30, reserveHours: 12 }]) {
      const a = at(5, 92, { ...ownerTw, endgame: eg });
      assert.equal(a.safetyPct, 90, JSON.stringify(eg));
      assert.equal(a.stage, '🔴');
    }
  });
  test('ruční pauza má v závěru dál přednost → ⛔', () => {
    const now = END - 5 * HOUR;
    assert.equal(run({ now, control: { paused: true, measurements: [meas(now - HOUR, 50)] } }).stage, '⛔');
  });
  test('override z ovládání (notify): platný má přednost, prošlý / neplatný = 90', () => {
    const now = RESET + 2 * 24 * HOUR;
    const ov = (o, pct) => run({ now, control: { safetyPctOverride: o, measurements: [meas(now - HOUR, pct)] } });
    const until = new Date(now + HOUR).toISOString();
    assert.equal(ov({ pct: 95, until }, 92).stage, '🟢');
    assert.match(tokensLine(ov({ pct: 95, until }, 92), new Date(now)), /pojistka 95 % \(notify, do /);
    assert.equal(ov({ pct: 95, until: new Date(now - 1).toISOString() }, 92).stage, '🔴');
    for (const bad of [{ pct: 79, until }, { pct: 100, until }, { pct: 95.5, until }, { pct: 95, until: 'nesmysl' }, 'x', { pct: '95', until }]) assert.equal(ov(bad, 92).stage, '🔴', JSON.stringify(bad));
  });
});
