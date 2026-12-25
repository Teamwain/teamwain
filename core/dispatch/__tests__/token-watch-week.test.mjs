// Ported from <upstream> scripts/ops/__tests__/token-watch.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// Token watch, second half (split for the 350-line limit): working week, fresh measurement, tempo, end of the week. No network.
// Not here (other slices): bot authorisation / commands / token redaction (e, f, g) and the tick wiring (TG-MENE-2) -> #116 / #117; the ⛔ tick test (runTick) -> #117.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { opusPaths } from '../dispatch-model.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { assess, calibrate, gateByStage, lastReset, stageMessage, tokensLine, workTimeBetween, workWeekEnd } from '../token-watch.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
// #1121: sekce (a)–(i) běží na rovnoměrném týdnu s hodnotami před #1121 (bez workWeek) — očekávání beze změny; pracovní týden = sekce (j).
// #1328: sekce před závěrem týdne běží bez `endgame` (dřívější chování); závěr týdne = sekce (m).
// #1383: staré sekce běží bez `mode: 'owner'` (dřívější chování); režim owner = token-watch-r2.test.mjs.
const { workWeek: _ww, endgame: _eg, mode: _mode, ...twNoWorkWeek } = cfg.tokenWatch;
const tw = { ...twNoWorkWeek, dailyPacePct: 14, reservePct: 20, thresholds: { ...cfg.tokenWatch.thresholds, yellowEarlyPct: 60, yellowEarlyDay: 5 } };
// #983: starší scénáře běží bez freshMeasureH (dřívější chování, fail closed); nová pravidla = sekce (k).
const { freshMeasureH: _fm, ...legacyThr } = tw.thresholds;
const twLegacy = { ...tw, thresholds: legacyThr };
const wq = loadWorkQueue();
const paths = opusPaths(cfg, wq);
// Pondělí 2. 11. 2026 22:00 Praha = 21:00 UTC (zimní čas). Den N týdne = reset + N dní.
const RESET = Date.parse('2026-11-02T21:00:00Z');
const at = (days) => new Date(RESET + days * 86_400_000);
const m = (pct, days) => ({ ts: at(days).toISOString(), pct });
const st = (o) => assess({ tw, entries: [], ...o });
const fired = (days, druh = 'implementator', model = 'sonnet') => ({ ts: at(days).toISOString(), mode: 'live', http: 200, druh, model });

describe('(j) #1121: pracovní týden po–pá (út–pá naplno, víkend volno)', () => {
  // #1355: sekce (j) měří plán pracovního týdne s rezervou 10 % → klíče závěrové rezervy se vynechají (jejich scénáře: token-watch-reserve.test.mjs).
  const { reserveHours: _rh, reservePct: _rp, ...egNoReserve } = cfg.tokenWatch.endgame;
  const ptw = { ...cfg.tokenWatch, mode: undefined, endgame: egNoReserve };
  const H = 3_600_000;
  // Týden od pondělí 9. 11. 2026 22:00 Praha (21:00 UTC, zimní čas).
  const R = Date.parse('2026-11-09T21:00:00Z');
  const t = (hours) => new Date(R + hours * H);
  // Tempo `pct` %/den: běhy implementator:sonnet (4 j × 0,25 % = 1 %) v posledních 23 h, měření `used` 30 s před `now` (běhy už v něm jsou); #1450: běhy jen po resetu `R` (okno tempa nesahá přes reset).
  const scene = (now, used, pct) => {
    const runs = Array.from({ length: pct }, (_, i) => ({ ts: new Date(now.getTime() - 60_000 - i * ((Math.min(23 * H, now.getTime() - R - 2 * 60_000) - 60_000) / pct)).toISOString(), mode: 'live', http: 200, druh: 'implementator', model: 'sonnet' }));
    return assess({ tw: ptw, now, entries: runs, control: { measurements: [{ ts: new Date(now.getTime() - 30_000).toISOString(), pct: used }] } });
  };
  const yellowWhy = (a) => a.reasons.filter((r) => /plán|před|tempo|předpověď/.test(r));

  test('produkční konfigurace: workWeek po–pá Praha, rezerva 10, tempo 25; 🔴 / ⛔ beze změny', () => {
    assert.deepEqual(ptw.workWeek, { days: [1, 2, 3, 4, 5], timezone: 'Europe/Prague' });
    assert.equal(ptw.reservePct, 10);
    assert.equal(ptw.dailyPacePct, 25);
    assert.equal(ptw.thresholds.redPct, 80);
    assert.equal(ptw.thresholds.stopPct, 95);
    assert.equal(workTimeBetween(R, workWeekEnd(new Date(R), ptw.workWeek), ptw.workWeek), 98 * H, 'po 2 h + út–pá 96 h');
  });
  test('incident 10. 11. 14:50: used 8 %, tempo 11 %/den → předpověď ≈ 8 + 11 × 3,4 ≈ 45 % → 🟢', () => {
    const now = new Date('2026-11-10T13:50:00Z');
    const a = scene(now, 8, 11);
    assert.equal(a.workWeek, true);
    assert.ok(Math.abs(a.daysLeft - (9 + 10 / 60 + 72) / 24) < 1e-9, `daysLeft ${a.daysLeft}`);
    assert.equal(Math.round(a.forecast), 45);
    assert.equal(a.stage, '🟢', a.reasons.join('; '));
    console.log(`ukázka tokensLine (incident 10. 11. 14:50): ${tokensLine(a, now)}`);
  });
  test('rovnoměrně 22 %/den: čt 20:00 (64 %) → 🟢', () => {
    const a = scene(t(2 + 24 + 24 + 20), 64, 22);
    assert.ok(a.forecast < 100 - ptw.reservePct, `předpověď ${a.forecast}`);
    assert.deepEqual(yellowWhy(a), []);
    assert.equal(a.stage, '🟢');
  });
  test('rovnoměrně 22 %/den: pá 13:00 (79 %) → 🟢; pá 22:00 (88 %) žádný důvod 🟡, stupeň určí jen redPct 80 (beze změny, STOP v REPORTu)', () => {
    assert.equal(scene(t(2 + 72 + 13), 79, 22).stage, '🟢');
    const a = scene(t(2 + 72 + 22), 88, 22);
    assert.deepEqual(yellowWhy(a), [], a.reasons.join('; '));
    assert.deepEqual(a.reasons, [`spotřeba ≥ ${ptw.thresholds.redPct} %`]);
    assert.equal(a.stage, '🔴');
  });
  test('26 %/den: pá 00:00 used 72 % (nad plánem 68 %) → 🟡 kvůli tempu; út 12:00 → předpověď ≥ 100 % → 🔴', () => {
    const y = scene(t(2 + 72), 72, 26); // #1125: tempo brzdí jen nad plánem
    assert.ok(y.reasons.some((r) => r.startsWith('tempo 26 %/den')), y.reasons.join('; '));
    assert.equal(y.stage, '🟡');
    assert.ok(stageMessage(y).startsWith('🟡 Teamwain v úsporném režimu (plán po–pá): '), stageMessage(y));
    const r = scene(t(2 + 12), 15, 30);
    assert.ok(r.forecast >= 100);
    assert.equal(r.stage, '🔴');
  });
  test('sobota: daysLeft 0, předpověď = spotřeba, plán = hodnota pátku 24:00', () => {
    const fri24 = scene(t(2 + 96), 70, 0);
    const sat = scene(new Date('2026-11-14T11:00:00Z'), 70, 0);
    const mon = scene(new Date('2026-11-16T09:00:00Z'), 70, 0); // pondělí 10:00 před resetem = volno
    for (const a of [sat, mon]) {
      assert.equal(a.daysLeft, 0);
      assert.equal(a.forecast, a.used);
      assert.equal(a.plan, fri24.plan);
    }
    assert.equal(Math.round(fri24.plan), 100 - ptw.reservePct);
    assert.equal(sat.stage, '🟢');
  });
  test('DST: neděle 29. 3. 2026 a 25. 10. 2026 — pracovní čas týdne 98 h, víkend bez ±1 h', () => {
    for (const [reset, sat, monBefore] of [
      ['2026-03-23T21:00:00Z', '2026-03-28T11:00:00Z', '2026-03-30T08:00:00Z'], // 22:00 SEČ, příští reset 22:00 SELČ
      ['2026-10-19T20:00:00Z', '2026-10-24T10:00:00Z', '2026-10-26T09:00:00Z'], // 22:00 SELČ, příští reset 22:00 SEČ
    ]) {
      const r = new Date(reset);
      assert.equal(lastReset(new Date(sat), ptw.weekReset).toISOString(), r.toISOString());
      assert.equal(lastReset(new Date(monBefore), ptw.weekReset).toISOString(), r.toISOString());
      const end = workWeekEnd(r, ptw.workWeek);
      assert.equal(workTimeBetween(r, end, ptw.workWeek), 98 * H, reset);
      for (const now of [sat, monBefore]) {
        const a = assess({ tw: ptw, now: new Date(now), entries: [], control: { measurements: [{ ts: new Date(Date.parse(now) - H).toISOString(), pct: 50 }] } });
        assert.equal(a.plan, 100 - ptw.reservePct, now);
        assert.equal(a.daysLeft, 0, now);
      }
      // středa poledne: 2 h + út 24 h + st 12 h = 38 h pracovního času
      const wed = new Date(r.getTime() + (2 + 24 + 12) * H);
      assert.equal(workTimeBetween(r, wed, ptw.workWeek), 38 * H);
    }
  });
  test('bez workWeek = rovnoměrný týden; neplatný workWeek = totéž + řádek v důvodech; stageMessage bez „(plán po–pá)“', () => {
    const { workWeek, ...noWw } = ptw;
    const now = new Date('2026-11-10T13:50:00Z');
    const ctl = { measurements: [{ ts: now.toISOString(), pct: 8 }] };
    const base = assess({ tw: noWw, now, entries: [], control: ctl });
    assert.equal(base.workWeek, false);
    assert.ok(Math.abs(base.plan - ((now.getTime() - R) / (7 * 86_400_000)) * 100) < 1e-9);
    for (const bad of [{ days: [8], timezone: 'Europe/Prague' }, { days: [], timezone: 'Europe/Prague' }, { days: [1, 2], timezone: 'Mars/Olympus' }, 'po-pa']) {
      const a = assess({ tw: { ...noWw, workWeek: bad }, now, entries: [], control: ctl });
      assert.equal(a.plan, base.plan);
      assert.equal(a.forecast, base.forecast);
      assert.equal(a.stage, base.stage);
      assert.ok(a.reasons.includes('neplatný workWeek — plán rovnoměrně přes 7 dní'), JSON.stringify(bad));
    }
    const y = assess({ tw: noWw, now: at(3), entries: [], control: { measurements: [m(30, 1.5)] } });
    assert.ok(stageMessage(y).startsWith('🟡 Teamwain v úsporném režimu: '), stageMessage(y));
  });
});

describe('(k) #983: brzda jen nad plánem, z odhadu nejvýš 🟡', () => {
  // Úterý 21:00 Praha po resetu pracovního týdne; plán ≈ 21 %.
  const ww = { ...cfg.tokenWatch, mode: undefined, dailyPacePct: 25 };
  const RESET2 = Date.parse('2026-11-09T21:00:00Z'); // pondělí 22:00 Praha
  const now = new Date(Date.parse('2026-11-10T20:00:00Z')); // úterý 21:00 Praha
  const ms = (pct, hAgo) => ({ measurements: [{ ts: new Date(now.getTime() - hAgo * 3_600_000).toISOString(), pct }] });
  const run = (control, over = {}, entries = []) => assess({ tw: { ...ww, ...over }, now, entries, control });
  // 22 %/den za posledních 24 h (pace24 ≈ 22) → předpověď ≈ used + 22 × zbývající dny.
  const pace = Array.from({ length: 22 / (cfg.tokenWatch.pctPerUnitInitial * 4) }, (_, i) => ({ ts: new Date(now.getTime() - (2 + i * 0.9) * 3_600_000).toISOString(), mode: 'live', http: 200, druh: 'implementator', model: 'sonnet' })); // #1450: běhy jen po resetu (před 22 h)
  const pace26 = /* 24 %/den */  [...pace, ...Array.from({ length: 2 }, (_, i) => ({ ts: new Date(now.getTime() - (30 + i) * 60_000).toISOString(), mode: 'live', http: 200, druh: 'implementator', model: 'sonnet' }))];
  const noFresh = { thresholds: (({ freshMeasureH, ...r }) => r)(cfg.tokenWatch.thresholds) };
  test('(a) v plánu: used 16 % měřeno před 1 h → 🟢 (předpověď ≈ 90 % nebrzdí)', () => {
    const a = run(ms(16, 1), {}, pace);
    assert.ok(a.plan > 18 && a.plan < 24, String(a.plan));
    assert.ok(a.pace24 > 15, String(a.pace24));
    assert.equal(a.stage, '🟢', a.reasons.join('; '));
    assert.ok(RESET2 < now.getTime());
  });
  test('(b) nad plánem + 10: used 30 % → 🟡 (předpověď < 100 %)', () => {
    assert.equal(run(ms(30, 1), {}, pace).stage, '🟡');
  });
  test('(c) měření před 8 h, odhad 82 % → 🟡 s důvodem „odhad“, ne 🔴; tokensLine „(odhad)“', () => {
    const a = run(ms(82, 8));
    assert.equal(a.stage, '🟡');
    assert.ok(a.reasons.some((r) => r.startsWith('odhad 82 %') && r.includes('/limit NN')), a.reasons.join('; '));
    assert.ok(tokensLine(a, now).includes('82 % (odhad)'));
  });
  test('(d) měření před 1 h, 82 % → 🔴; bez „(odhad)“', () => {
    const a = run(ms(82, 1));
    assert.equal(a.stage, '🔴');
    assert.equal(tokensLine(a, now).includes('(odhad)'), false);
  });
  test('(e) odhad 96 % → 🔴, ne ⛔; měřeno 96 % → ⛔; ruční pauza dál ⛔', () => {
    assert.equal(run(ms(96, 8)).stage, '🔴');
    assert.equal(run(ms(96, 1)).stage, '⛔');
    assert.equal(run({ ...ms(10, 8), paused: true }).stage, '⛔');
  });
  test('(f) bez freshMeasureH → dřívější chování (82 % starého měření → 🔴, 96 % → ⛔)', () => {
    assert.equal(run(ms(82, 8), noFresh).stage, '🔴');
    assert.equal(run(ms(96, 8), noFresh).stage, '⛔');
    assert.equal(run(ms(16, 1), noFresh, pace26).stage, '🟡', 'předpověď brzdí i v plánu jako dřív');
    assert.equal(run(ms(16, 1), {}, pace26).stage, '🟢', 's freshMeasureH v plánu nebrzdí');
  });
  test('(g) produkční konfigurace má freshMeasureH, askAfterH a askAt', () => {
    assert.equal(cfg.tokenWatch.thresholds.freshMeasureH, 6);
    assert.equal(cfg.tokenWatch.askAfterH, 4);
    assert.deepEqual(cfg.tokenWatch.askAt, ['09:00', '13:00', '17:00']);
  });
});

describe('(l) #1125: tempo brzdí jen nad plánem', () => {
  const ww = { ...cfg.tokenWatch, mode: undefined, dailyPacePct: 25 };
  const now = new Date(Date.parse('2026-11-10T20:00:00Z')); // úterý 21:00 Praha, plán ≈ 21 %
  const runs = Array.from({ length: 26 }, (_, i) => ({ ts: new Date(now.getTime() - 3_600_000 - i * 3_000_000).toISOString(), mode: 'live', http: 200, druh: 'implementator', model: 'sonnet' }));
  const ctl = (pct) => ({ measurements: [{ ts: new Date(now.getTime() - 3_600_000).toISOString(), pct }] });
  const noFresh = { ...ww, thresholds: (({ freshMeasureH, ...r }) => r)(ww.thresholds) };
  const paceWhy = (a) => a.reasons.some((r) => r.startsWith('tempo'));
  test('tempo 26 %/den, spotřeba 30 % pod plánem 42 % → bez důvodu tempo, 🟢', () => {
    const a = assess({ tw: { ...ww, thresholds: { ...ww.thresholds, yellowAheadPct: 100 } }, now: new Date(now.getTime() + 20 * 3_600_000), entries: runs.map((e) => ({ ...e, ts: new Date(Date.parse(e.ts) + 20 * 3_600_000).toISOString() })), control: { measurements: [{ ts: new Date(now.getTime() + 19 * 3_600_000).toISOString(), pct: 30 }] } });
    assert.ok(a.pace24 > 25, String(a.pace24));
    assert.ok(a.plan > 35 && a.used < a.plan, `${a.plan} ${a.used}`);
    assert.equal(paceWhy(a), false, a.reasons.join('; '));
  });
  test('tempo > 25 %/den nad plánem → důvod tempo (🟡 a víc)', () => {
    const a = assess({ tw: ww, now, entries: runs, control: ctl(40) });
    assert.ok(a.used > a.plan);
    assert.ok(paceWhy(a), a.reasons.join('; '));
  });
  test('bez freshMeasureH → tempo brzdí vždy jako dřív', () => {
    const a = assess({ tw: noFresh, now, entries: runs, control: ctl(10) });
    assert.ok(a.used < a.plan);
    assert.ok(paceWhy(a), a.reasons.join('; '));
  });
});

describe('(m) závěr týdne (TOKENY-ZAVER-TYDNE, #1328)', () => {
  const eg = cfg.tokenWatch.endgame;
  const twE = { ...tw, endgame: eg };
  const run = (pct, days, over = {}) => assess({ tw: { ...twE, ...over }, now: at(days), entries: [], control: { measurements: [m(pct, days - 0.01)] } });
  const endDay = 7 - 37 / 24; // 37 h do resetu
  test('produkční konfigurace: 48 h, 95 / 99 %', () => assert.deepEqual([eg.hours, eg.redPct, eg.stopPct], [48, 95, 99]));
  test('(a) 84 %, 37 h do resetu → ne 🔴, důvod „závěr týdne“', () => {
    const a = run(84, endDay);
    assert.ok(['🟢', '🟡'].includes(a.stage), a.stage);
    assert.ok(a.reasons.some((r) => r.includes('závěr týdne')));
    assert.ok(tokensLine(a, at(endDay)).includes('závěr týdne'));
  });
  test('(b) 84 %, 100 h do resetu → 🔴 (práh 80)', () => {
    const a = run(84, 7 - 100 / 24);
    assert.equal(a.stage, '🔴');
    assert.equal(a.endgame, false);
  });
  test('(c) 94 / 95 % → 🔴 od 95; 98 / 99 % → ⛔ od 99', () => {
    assert.notEqual(run(94, endDay).stage, '🔴');
    assert.equal(run(95, endDay).stage, '🔴');
    assert.equal(run(98, endDay).stage, '🔴');
    assert.equal(run(99, endDay).stage, '⛔');
  });
  test('(d) předpověď ≥ 100 % v závěru → 🔴', () => {
    const now = at(endDay);
    const entries = Array.from({ length: 20 }, (_, i) => ({ ts: new Date(now.getTime() - (2 + i) * 3_600_000).toISOString(), mode: 'live', http: 200, druh: 'implementator', model: 'opus' }));
    const a = assess({ tw: { ...twE, thresholds: legacyThr }, now, entries, control: { measurements: [m(84, endDay - 0.01)] } });
    assert.ok(a.forecast >= 100, String(a.forecast));
    assert.equal(a.stage, '🔴');
  });
  test('(e) bez klíče endgame → chování beze změny (84 % → 🔴)', () => {
    const { endgame: _x, ...noEg } = twE;
    assert.equal(assess({ tw: noEg, now: at(endDay), entries: [], control: { measurements: [m(84, endDay - 0.01)] } }).stage, '🔴');
  });
  test('(f) odhad bez čerstvého měření v závěru → nejvýš 🟡; 99 % odhad → 🔴, ne ⛔', () => {
    const old = (pct) => assess({ tw: twE, now: at(endDay), entries: [], control: { measurements: [m(pct, endDay - 0.5)] } });
    assert.equal(old(96).stage, '🟡');
    assert.equal(old(99).stage, '🔴');
  });
});
