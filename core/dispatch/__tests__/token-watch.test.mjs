// Ported from <upstream> scripts/ops/__tests__/token-watch.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// Token watch: stage boundaries, candidate filter, calibration, working week, fresh measurement, tempo, end of the week. No network.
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

describe('(a) hranice stupňů', () => {
  test('reset týdne = pondělí 22:00 Praha', () => {
    assert.equal(lastReset(at(3.5), tw.weekReset).toISOString(), new Date(RESET).toISOString());
    assert.equal(lastReset(new Date(RESET - 60_000), tw.weekReset).toISOString(), new Date(RESET - 7 * 86_400_000).toISOString());
  });
  test('59 / 60 % před 5. dnem', () => {
    assert.notEqual(st({ now: at(4.9), control: { measurements: [m(59, 4.8)] } }).reasons.some((r) => r.includes('před 5.')), true);
    assert.ok(st({ now: at(4.9), control: { measurements: [m(60, 4.8)] } }).reasons.some((r) => r.includes('před 5.')));
  });
  test('tempo nad plán +9 / +11 %', () => {
    const plan = (3 / 7) * 100;
    assert.equal(st({ now: at(3), control: { measurements: [m(Math.floor(plan + 9), 2.99)] } }).reasons.some((r) => r.startsWith('spotřeba') && r.includes('plán')), false);
    assert.ok(st({ now: at(3), control: { measurements: [m(Math.ceil(plan + 11), 2.99)] } }).reasons.some((r) => r.startsWith('spotřeba') && r.includes('plán')));
  });
  test('79 / 80 % (🔴) a 94 / 95 % (⛔); poslední den bez tempa', () => {
    assert.notEqual(st({ now: at(6.9), control: { measurements: [m(79, 6.89)] } }).stage, '🔴');
    assert.equal(st({ now: at(6.9), control: { measurements: [m(80, 6.89)] } }).stage, '🔴');
    assert.equal(st({ now: at(6.9), control: { measurements: [m(94, 6.89)] } }).stage, '🔴');
    assert.equal(st({ now: at(6.9), control: { measurements: [m(95, 6.89)] } }).stage, '⛔');
  });
  test('předpověď vyčerpání před resetem → 🔴', () => {
    const entries = Array.from({ length: 10 }, (_, i) => fired(0.6 + i * 0.03, 'implementator', 'opus'));
    const a = assess({ tw: twLegacy, now: at(1), entries, control: { measurements: [m(10, 0.5)] } });
    assert.ok(a.forecast >= 100);
    assert.equal(a.stage, '🔴');
  });
  test('#1068: řádky stitek (štítek Dispečerem, bez LLM) se do spotřeby nepočítají', () => {
    const runs = Array.from({ length: 10 }, (_, i) => fired(0.6 + i * 0.03, 'implementator', 'opus'));
    const labels = runs.map((e) => ({ ...e, druh: 'stitek', model: undefined }));
    const base = assess({ tw, now: at(1), entries: [], control: { measurements: [m(10, 0.5)] } });
    const withLabels = assess({ tw, now: at(1), entries: labels, control: { measurements: [m(10, 0.5)] } });
    assert.equal(withLabels.used, base.used);
    assert.equal(withLabels.opusShare, 0);
    assert.ok(assess({ tw, now: at(1), entries: runs, control: { measurements: [m(10, 0.5)] } }).used > base.used, 'kontrola: běhy Routine se počítají');
  });
  test('v tempu s čerstvým měřením → 🟢; bez měření 24 h → 🟡', () => {
    assert.equal(st({ now: at(3), control: { measurements: [m(30, 2.9)] } }).stage, '🟢');
    assert.equal(st({ now: at(3), control: { measurements: [m(30, 1.5)] } }).stage, '🟡');
  });
});

describe('(b) filtr kandidátů', () => {
  const impl = (o = {}) => ({ druh: 'implementator', touches: ['src/a.ts'], headerPriority: 2, ...o });
  test('🟡: Implementátor jen priority 1; Opus jen bezpečnost (jinak zpět na Sonnet)', () => {
    assert.equal(gateByStage(impl(), { model: 'sonnet', base: 'sonnet', stage: '🟡', paths }), null);
    assert.equal(gateByStage(impl({ headerPriority: 1 }), { model: 'opus', base: 'sonnet', stage: '🟡', paths }), 'sonnet', 'eskalace na Opus jen bezpečnost');
    assert.equal(gateByStage({ druh: 'recenzent', risk: 'B' }, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'opus');
    assert.equal(gateByStage({ druh: 'opravar', files: ['src/a.ts'], secondAttempt: true }, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'sonnet', 'druhý pokus mimo opusPaths → Sonnet, ne nic');
  });
  test('🟡 není na hotfix přísnější než 🔴 (#947): Opravář i Implementátor priority 2 s hotfix jdou, Opus zůstává', () => {
    assert.equal(gateByStage({ druh: 'opravar', files: ['src/a.ts'], hotfix: true }, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'opus');
    assert.equal(gateByStage(impl({ hotfix: true }), { model: 'sonnet', base: 'sonnet', stage: '🟡', paths }), 'sonnet');
    for (const c of [{ druh: 'opravar', files: ['src/a.ts'], hotfix: true }, impl({ hotfix: true })]) {
      const yellow = gateByStage(c, { model: 'opus', base: 'opus', stage: '🟡', paths });
      const red = gateByStage(c, { model: 'opus', base: 'opus', stage: '🔴', paths });
      assert.ok(!(red && !yellow), 'co pustí 🔴, pustí i 🟡');
    }
  });
  test('🔴: sjednocení — opusPaths bez hotfix ano, hotfix bez opusPaths ano, bez obojího ne; Recenzent ne', () => {
    assert.equal(gateByStage({ druh: 'opravar', files: ['api/auth/a.ts'] }, { model: 'opus', base: 'opus', stage: '🔴', paths }), 'opus');
    assert.equal(gateByStage(impl({ hotfix: true }), { model: 'sonnet', base: 'sonnet', stage: '🔴', paths }), 'sonnet');
    assert.equal(gateByStage(impl(), { model: 'sonnet', base: 'sonnet', stage: '🔴', paths }), null);
    assert.equal(gateByStage({ druh: 'recenzent', risk: 'B' }, { model: 'opus', base: 'opus', stage: '🔴', paths }), null);
  });
  test('forbidden (opusOnlyTouches, #999/#1127): jen Opus; 🟢 ano, 🟡 jen priorita 1 / hotfix; 🔴 / ⛔ → null i s hotfix', () => {
    const f = impl({ forbidden: true, touches: ['deploy/server/x'], headerPriority: 1 });
    for (const stage of ['🟢', '🟡']) {
      assert.equal(gateByStage(f, { model: 'opus', base: 'opus', stage, paths }), 'opus', stage);
      assert.equal(gateByStage(f, { model: 'sonnet', base: 'sonnet', stage, paths }), null, `nikdy Sonnet ${stage}`);
    }
    const p2 = { ...f, headerPriority: 2 };
    assert.equal(gateByStage(p2, { model: 'opus', base: 'opus', stage: '🟢', paths }), 'opus');
    assert.equal(gateByStage(p2, { model: 'opus', base: 'opus', stage: '🟡', paths }), null, '🟡 priorita 2 ne');
    assert.equal(gateByStage({ ...p2, hotfix: true }, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'opus', '🟡 hotfix ano');
    for (const stage of ['🔴', '⛔']) {
      for (const c of [f, { ...f, hotfix: true }]) assert.equal(gateByStage(c, { model: 'opus', base: 'opus', stage, paths }), null, `${stage} hotfix=${Boolean(c.hotfix)}`);
    }
  });
  test('zbytek Teamwain (#1127): scripts/ops a workflow nejsou bezpečnost — 🟡 priorita 1 Sonnet; Opus → Sonnet', () => {
    const t = impl({ touches: ['tools/x.mjs'], headerPriority: 1 });
    assert.equal(gateByStage(t, { model: 'sonnet', base: 'sonnet', stage: '🟡', paths }), 'sonnet');
    assert.equal(gateByStage(t, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'sonnet');
    assert.equal(gateByStage(impl({ touches: ['.github/workflows/x.yml'] }), { model: 'sonnet', base: 'sonnet', stage: '🔴', paths }), null);
  });
});

describe('(c) kalibrace a reset', () => {
  test('EWMA z dvojice měření a ořez 0,25×–4×', () => {
    const entries = Array.from({ length: 10 }, (_, i) => fired(1 + i * 0.01)); // 10 × 4 jednotky = 40
    const p = calibrate([m(10, 0.9), m(30, 1.5)], entries, tw); // 20 % / 40 j = 0,5 → EWMA 0,3·0,5 + 0,7·0,25
    assert.ok(Math.abs(p - (0.3 * 0.5 + 0.7 * tw.pctPerUnitInitial)) < 1e-9);
    const huge = calibrate([m(0, 0.9), m(90, 1.5)], [fired(1)], tw);
    assert.ok(huge <= 0.3 * 4 * tw.pctPerUnitInitial + 0.7 * tw.pctPerUnitInitial + 1e-9);
  });
  test('měření před resetem se nepočítá (nový týden začíná znovu)', () => {
    const a = st({ now: at(0.5), control: { measurements: [m(90, -0.5)] } });
    assert.equal(a.measured, false);
    assert.notEqual(a.stage, '⛔');
  });
});

describe('(d) poškozený stav', () => {
  // port: readControl (the control file reader) is slice #116; the stage rule for a corrupt control state is the same assess() input.
  test('control.corrupt → nejméně 🟡 (nikdy 🟢), ruční pauza → ⛔', () => {
    const c = { corrupt: true, paused: true, measurements: [m(30, 2.9)] };
    assert.notEqual(assess({ tw, entries: [], now: at(3), control: c }).stage, '🟢');
    assert.equal(assess({ tw, entries: [], now: at(3), control: { ...c, paused: false } }).stage, '🟡');
  });
  test('chybějící weekReset → 🟡', () => {
    assert.notEqual(assess({ tw: { ...tw, weekReset: null }, entries: [], now: at(3), control: { measurements: [m(30, 2.9)] } }).stage, '🟢');
  });
});

describe('(h) #1096: podíl Opusu až od smysluplného vzorku', () => {
  // #1110: (h) hlídá vzorek pravidla podílu, které platí jen se zapnutým přepínačem; produkce má false → sekce (i).
  const tw = { ...twNoWorkWeek, dailyPacePct: 14, reservePct: 20, thresholds: { ...cfg.tokenWatch.thresholds, yellowEarlyPct: 60, yellowEarlyDay: 5 }, opusShareAffectsStage: true };
  const opusReason = (a) => a.reasons.some((r) => r.startsWith('podíl Opusu'));
  const runs = (n, opus = n) => Array.from({ length: n }, (_, i) => fired(0.2 + i * 0.15, 'implementator', i < opus ? 'opus' : 'sonnet'));
  const ctl = (pct) => ({ measurements: [m(pct, 2.95)] });
  const legacy = { ...tw, opusShareMinUsedPct: undefined, opusShareMinRuns: undefined };

  test('scénář incidentu: 3 Opus běhy, used 4 % → 🟢', () => {
    const a = assess({ tw, now: at(0.2), entries: [fired(0.05, 'implementator', 'opus'), fired(0.06, 'implementator', 'opus'), fired(0.07, 'implementator', 'opus')], control: { measurements: [m(4, 0.15)] } });
    assert.equal(a.opusShare, 1);
    assert.equal(a.stage, '🟢');
    assert.equal(opusReason(a), false);
    assert.ok(tokensLine(a, at(0.2)).includes('Opus 100 %'), 'podíl se jen vypíše');
  });
  test('10 běhů, 70 % Opus → 🟡', () => {
    const a = assess({ tw, now: at(3), entries: runs(10, 7), control: ctl(20) });
    assert.ok(opusReason(a));
    assert.equal(a.stage, '🟡');
  });
  test('used 12 %, Opus 50 % (málo běhů) → 🟡', () => {
    const a = assess({ tw, now: at(3), entries: runs(2, 1), control: { measurements: [m(12, 2.95)] } });
    assert.ok(opusReason(a));
    assert.equal(a.stage, '🟡');
  });
  test('bez nových klíčů = dnešní chování (scénář incidentu → 🟡)', () => {
    const entries = [fired(0.05, 'implementator', 'opus'), fired(0.06, 'implementator', 'opus'), fired(0.07, 'implementator', 'opus')];
    const a = assess({ tw: legacy, now: at(0.2), entries, control: { measurements: [m(4, 0.15)] } });
    assert.ok(opusReason(a));
    assert.equal(a.stage, '🟡');
  });
  test('stageMessage 🟡 říká, co stojí; bez čísel issue; jen text generovaný kódem', () => {
    const a = assess({ tw, now: at(3), entries: runs(10, 7), control: ctl(20) });
    const msg = stageMessage(a);
    assert.ok(msg.startsWith('🟡') && msg.includes('Stojí: Opus mimo bezpečnost, priorita > 1'));
    assert.equal(/#\d/.test(msg), false);
    console.log(`ukázka 🟡: ${msg}`);
  });
});

describe('(i) #1110: podíl Opusu jen informuje, stupeň řídí spotřeba, tempo a předpověď', () => {
  const opusReason = (a) => a.reasons.some((r) => r.startsWith('podíl Opusu'));
  // Incident 10. 11.: 12 živých běhů od resetu, podíl Opusu v jednotkách 47/48 = 98 %, plán 9 % (den 0,63).
  const incident = [
    ...Array.from({ length: 2 }, (_, i) => fired(0.05 + i * 0.05, 'implementator', 'opus')),
    ...Array.from({ length: 9 }, (_, i) => fired(0.15 + i * 0.04, 'recenzent', 'opus')),
    fired(0.55, 'recenzent', 'sonnet'),
  ];
  const now = at(0.63);
  // Dvě měření → kalibrace sníží pctPerUnit; used 7 %, předpověď pod 80 %.
  const calm = { measurements: [m(0, 0.01), m(7, 0.6)] };

  test('produkční konfigurace má opusShareAffectsStage: false', () => {
    assert.equal(tw.opusShareAffectsStage, false);
  });
  test('scénář incidentu s false → 🟢, tokensLine obsahuje „Opus 98 %“', () => {
    const a = assess({ tw, now, entries: incident, control: calm });
    assert.equal(Math.round(a.used), 7);
    assert.equal(Math.round(a.plan), 9);
    assert.ok(a.forecast < 100 - tw.reservePct, `předpověď ${a.forecast}`);
    assert.equal(Math.round(a.opusShare * 100), 98);
    assert.equal(opusReason(a), false);
    assert.equal(a.stage, '🟢');
    const line = tokensLine(a, now);
    assert.ok(line.includes('Opus 98 %'), line);
    console.log(`ukázka tokensLine: ${line}`);
  });
  test('scénář incidentu bez klíče → 🟡 kvůli podílu (dřívější chování)', () => {
    const { opusShareAffectsStage, ...noKey } = tw;
    const a = assess({ tw: noKey, now, entries: incident, control: calm });
    assert.ok(opusReason(a));
    assert.equal(a.stage, '🟡');
  });
  test('false + předpověď 85 % → 🟡 kvůli předpovědi (pravidlo předpovědi dál platí)', () => {
    const a = assess({ tw: twLegacy, now, entries: incident, control: { measurements: [m(9, 0.6)] } });
    assert.equal(Math.round(a.forecast), 85);
    assert.equal(opusReason(a), false);
    assert.ok(a.reasons.some((r) => r.startsWith('předpověď 85 %')), a.reasons.join('; '));
    assert.equal(a.stage, '🟡');
  });
  test('gateByStage (#1127): forbidden ve 🟢 jen Opus, ve 🟡 jako bezpečnost (priorita 1 → Opus)', () => {
    const c = { druh: 'implementator', forbidden: true, headerPriority: 1 };
    assert.equal(gateByStage(c, { model: 'opus', base: 'opus', stage: '🟢', paths }), 'opus');
    assert.equal(gateByStage(c, { model: 'sonnet', base: 'sonnet', stage: '🟢', paths }), null);
    assert.equal(gateByStage(c, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'opus');
    assert.equal(gateByStage({ ...c, headerPriority: 2 }, { model: 'opus', base: 'opus', stage: '🟡', paths }), null);
  });
});
