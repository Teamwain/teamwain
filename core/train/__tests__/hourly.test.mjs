// Parity port of upstream scripts/release/__tests__/hourly.test.mjs @ 8e2a265 (only the cases of the captain / window / message libraries; the cases that run CLI scripts, workflows or senders belong to T2c2b2 / T2f).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBusyRun, hourlySlots, matchSchedule, matchTimer, matchWindow, namedTargets, runWindow, tapRequested } from '#core/train/window.mjs';
import { captainParts } from '#core/messages/captain.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

// VLAK-HODINY-1 + VLAK-NOC-1 (#1151): kapitán každou hodinu v :30 od 00:30 do 23:30 (Praha), okna nasazení 07:00 (ranní) a 08:00–20:00 po 2 h (#1325) — node --test, bez sítě.
// Čisté funkce z lib/window.mjs + window-guard.mjs jako proces + dispatch.mjs proti falešnému GitHubu + soubory časovače a workflow.

// SAMOCHOD-10 (#1161): čisté funkce se tu měří BEZ kapitána na podnět (captainEvent = dnešní chování); guard jako proces čte skutečný
// soubor (captainEvent zapnutý), proto jeho testy mimo toleranci slotu čekají okno event (výstup window=hourly, event=true).
const fullConfig = trainConfig();
const config = { ...fullConfig, windows: Object.fromEntries(Object.entries(fullConfig.windows).filter(([k]) => k !== 'captainEvent')) };
const at = (iso) => new Date(iso);
const timer = (iso, kind = 'captain') => matchTimer({ createdAt: at(iso) }, config, kind);
// 2026-10-09 je letní čas (CEST, UTC+2): pražské HH:MM = UTC HH-2:MM (00:30 / 01:30 Praha = předchozí den v UTC)
const praha = (hhmm, sec = 5, date = '2026-10-09') => {
  const [h, m] = hhmm.split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h - 2, m, sec)).toISOString().replace('.000Z', 'Z');
};
const ALL_SLOTS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:30`);

// ── konfigurace ─────────────────────────────────────────────────────────────────────────────────────────────

test('konfigurace: captainHourly 00:30–23:30 po 60 min (VLAK-NOC-1), tolerance 20 min; okna nasazení 08:00–20:00 po 2 h (#1325), ranní okno a 11:30 / 19:30 beze změny', () => {
  assert.deepEqual({ ...config.windows.captainHourly, $comment: undefined }, { $comment: undefined, from: '00:30', to: '23:30', everyMin: 60 });
  assert.equal(config.toleranceMin.hourlyLate, 20);
  assert.deepEqual(config.windows.captain, ['11:30', '19:30']);
  assert.deepEqual(config.windows.deploy, ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00']);   // OKNA-NASAZENI-DEN (#1325)
  assert.deepEqual([config.morning.captain, config.morning.deploy], ['06:30', '07:00']);
  assert.deepEqual(hourlySlots(config), ALL_SLOTS);
});

test('hourlySlots: bez sekce nebo s chybnou sekcí nic (fail closed)', () => {
  assert.deepEqual(hourlySlots({ windows: {} }), []);
  assert.deepEqual(hourlySlots({ windows: { captainHourly: { from: '08:30', to: '21:30', everyMin: 0 } } }), []);
});

test('namedTargets: hodinové sloty jen pro kapitána a jen s opts.hourly; 11:30 / 19:30 zůstávají noon / evening', () => {
  assert.equal(namedTargets(config, 'captain').length, 2);
  assert.equal(namedTargets(config, 'deploy', { hourly: true }).length, 7);          // #1325: 7 oken nasazení, hodinové sloty nemají
  const all = namedTargets(config, 'captain', { morning: true, hourly: true });
  assert.equal(all.filter((t) => t.name === 'hourly').length, 21);                  // 24 slotů − 06:30 − 11:30 − 19:30
  assert.equal(all.find((t) => t.target === '06:30').name, 'morning');
  assert.equal(all.find((t) => t.target === '11:30').name, 'noon');
  assert.equal(all.find((t) => t.target === '19:30').name, 'evening');
  assert.ok(all.filter((t) => t.name === 'hourly').every((t) => t.late === 20));
});

// ── SAMOCHOD-10 (#1161): okno event jen se zapnutým captainEvent ─────────────────────────────────────────────────────

test('captainEvent: okno event se počítá jen s enabled === true a platnou sekcí; bez klíče matchTimer beze změny', () => {
  const ev = (captainEvent) => ({ ...config, windows: { ...config.windows, captainEvent } });
  const on = ev({ enabled: true, from: '00:00', to: '23:59', minGapMin: 20 });
  const t = matchTimer({ createdAt: at(praha('14:55', 0)) }, on, 'captain');
  assert.deepEqual([t.go, t.late, t.window, t.target], [true, false, 'event', '14:55']);
  assert.equal(matchTimer({ createdAt: at(praha('15:55', 0)) }, on, 'deploy').go, false);               // jen kapitán (15:55 = mimo okna 14:00 / 16:00)
  assert.equal(matchTimer({ createdAt: at(praha('13:30')) }, on, 'captain').window, 'hourly');           // v toleranci slotu dál slot
  for (const off of [undefined, { ...on.windows.captainEvent, enabled: false }, { ...on.windows.captainEvent, enabled: 'true' },
    { ...on.windows.captainEvent, from: '25:00' }, { ...on.windows.captainEvent, minGapMin: 0 }, { ...on.windows.captainEvent, minGapMin: 'x' }]) {
    const o = matchTimer({ createdAt: at(praha('14:55', 0)) }, ev(off), 'captain');
    assert.deepEqual([o.go, o.late, o.window], [false, false, 'hourly'], JSON.stringify(off));          // dnešní tiché přeskočení
  }
  // hodiny from–to: mimo = dnešní chování (pozdní 11:30 dál varuje); přes půlnoc (from > to)
  const narrow = ev({ enabled: true, from: '08:00', to: '20:00', minGapMin: 20 });
  assert.equal(matchTimer({ createdAt: at(praha('22:55', 0)) }, narrow, 'captain').window, 'hourly');
  assert.equal(matchTimer({ createdAt: at(praha('12:55')) }, narrow, 'captain').window, 'event');
  assert.deepEqual([matchTimer({ createdAt: at(praha('12:55')) }, config, 'captain').late], [true]);
  const wrap = ev({ enabled: true, from: '22:00', to: '02:00', minGapMin: 20 });
  assert.equal(matchTimer({ createdAt: at(praha('23:55', 0)) }, wrap, 'captain').window, 'event');
  assert.equal(matchTimer({ createdAt: at(praha('12:55')) }, wrap, 'captain').window, null);
});

test('captainEvent: skutečná konfigurace = zapnuto 00:00–23:59, minGapMin 20', () => {
  assert.deepEqual({ ...fullConfig.windows.captainEvent, $comment: undefined }, { $comment: undefined, enabled: true, from: '00:00', to: '23:59', minGapMin: 20 });
});

// ── časovač: sloty 00:30 … 23:30 ───────────────────────────────────────────────────────────────────────────

test('časovač pustí každý slot 00:30 … 23:30 (jméno hourly, 06:30 = morning, 11:30 = noon, 19:30 = evening)', () => {
  for (const hhmm of hourlySlots(config)) {
    const t = timer(praha(hhmm));
    assert.equal(t.go, true, hhmm);
    assert.equal(t.late, false, hhmm);
    assert.equal(t.target, hhmm);
    assert.equal(t.window, { '06:30': 'morning', '11:30': 'noon', '19:30': 'evening' }[hhmm] ?? 'hourly', hhmm);
  }
});

test('VLAK-NOC-1 + TAP-RYCHLEJI-1: slot 02:30 → kapitán ano, žádost o klepnutí ano (v noci tiše), nasazení ne', () => {
  const t = timer(praha('02:30'));
  assert.deepEqual([t.go, t.late, t.window, t.target], [true, false, 'hourly', '02:30']);
  assert.equal(tapRequested(t, config), true);                                     // TAP-RYCHLEJI-1 (#1549): riskB.tapSlots 00:30–23:30
  for (const hhmm of ['22:30', '23:30', '00:30', '03:30', '05:30', '08:30', '09:30']) assert.equal(tapRequested(timer(praha(hhmm)), config), true, hhmm);
  assert.equal(timer(praha('02:30'), 'deploy').go, false);                         // okno nasazení v noci není
  assert.equal(runWindow(at(praha('02:30')), config, 'deploy'), null);
  assert.deepEqual(config.riskB.tapSlots, Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:30`));
  assert.equal(config.riskB.requireTap, true);
});

test('VLAK-NOC-1: 06:30 před ranním oknem beze změny (morning, tolerance +59 min; klepnutí jako slot 06:30, TAP-RYCHLEJI-1), 07:30 je hodinový slot', () => {
  const m = timer(praha('06:30'));
  assert.deepEqual([m.go, m.window, m.target], [true, 'morning', '06:30']);
  assert.deepEqual([timer(praha('07:29')).go, timer(praha('07:29')).window], [true, 'morning']);
  assert.equal(tapRequested(m, config), true);
  assert.equal(tapRequested(m, { ...config, riskB: { ...config.riskB, tapSlots: ['08:30'] } }), false, 'ranní okno mimo tapSlots = bez klepnutí');
  assert.deepEqual([timer(praha('07:30')).window, timer(praha('07:30')).target], ['hourly', '07:30']);
  assert.deepEqual([timer(praha('07:00'), 'deploy').go, timer(praha('07:00'), 'deploy').window], [true, 'morning']);
});

test('POUCENI(#1151): zmeškaný 23:30 hlášený po půlnoci (00:00–00:27) se přeskočí tiše, ne late', () => {
  for (const hhmm of ['00:00', '00:10', '00:27']) {
    const t = timer(praha(hhmm, 0, '2026-10-10'));
    assert.deepEqual([t.go, t.late, t.window], [false, false, 'hourly'], hhmm);
    assert.match(t.reason, /hodinový slot kapitána/);
  }
  assert.deepEqual([timer(praha('23:49', 0)).go, timer(praha('23:49', 0)).window], [true, 'hourly']);  // 23:30 + 19 min
  assert.equal(timer(praha('00:28', 0, '2026-10-10')).go, true);                                       // 00:30 − 2 min
  // bez celodenní řady (dřív 08:30–21:30) zůstává noc mimo okno a varuje
  const day = { ...config, windows: { ...config.windows, captainHourly: { from: '08:30', to: '21:30', everyMin: 60 } } };
  const old = matchTimer({ createdAt: at(praha('07:30')) }, day, 'captain');
  assert.deepEqual([old.go, old.late], [false, true]);
});

test('hodinový slot: zpoždění 19 min projde, 20 a 25 min se přeskočí TIŠE (late=false, žádné varování)', () => {
  const ok = timer('2026-10-09T11:49:00Z');                       // 13:49 = slot 13:30 + 19 min
  assert.deepEqual([ok.go, ok.window, ok.late], [true, 'hourly', false]);
  for (const iso of ['2026-10-09T11:50:00Z', '2026-10-09T11:55:00Z']) {   // 13:50 (+20), 13:55 (+25)
    const t = timer(iso);
    assert.deepEqual([t.go, t.late, t.window], [false, false, 'hourly'], iso);
    assert.match(t.reason, /hodinový slot kapitána/);
  }
  assert.equal(timer('2026-10-09T11:28:00Z').go, true);            // −2 min před 13:30 (early beze změny)
  assert.equal(timer('2026-10-09T11:27:00Z').go, false);           // −3 min
});

test('zmeškaný hodinový slot je tichý jen do 60 min po slotu; pozdní 11:30 / 19:30 (60–120 min po cíli) dál varuje', () => {
  const silent = (hhmm) => { const t = timer(praha(hhmm)); return [t.go, t.late]; };
  assert.deepEqual(silent('14:55'), [false, false]);     // slot 14:30 + 25
  assert.deepEqual(silent('15:27'), [false, false]);     // slot 14:30 + 57 (15:28 už je slot 15:30 − 2 min)
  assert.deepEqual(silent('22:00'), [false, false]);     // slot 21:30 + 30
  assert.deepEqual(silent('22:27'), [false, false]);
  assert.deepEqual(silent('22:30'), [true, false]);      // VLAK-NOC-1: 22:30 je slot
  assert.deepEqual(silent('12:55'), [false, true]);      // 11:30 + 85: pozdní kapitán před oknem
  assert.deepEqual(silent('13:27'), [false, true]);
  assert.deepEqual(silent('20:55'), [false, true]);      // 19:30 + 85
  assert.deepEqual(silent('13:50'), [false, false]);     // slot 13:30 + 20: zase hodinový
  assert.match(timer(praha('12:55')).reason, /mimo okno/);
});

test('hodinový slot se překrývá s deploy oknem jen jménem: okno nasazení hodinové sloty nemá', () => {
  assert.deepEqual([timer(praha('12:00'), 'deploy').go, timer(praha('12:00'), 'deploy').window], [true, 'noon']);
  assert.equal(timer(praha('13:30'), 'deploy').go, false);
  assert.equal(timer(praha('09:30'), 'deploy').go, false);                         // #1325: 08:30 je v okně 08:00 (+30), 09:30 už ne
});

test('strážný test: 11:30 / 19:30 a okna 12:00 / 20:00 se chovají jako před VLAK-HODINY-1', () => {
  // matchWindow bez hodinových slotů (GitHub cron, záloha podle hodin) je stejný jako dřív
  assert.equal(matchWindow(at('2026-10-09T10:30:00Z'), config, 'captain').go, false);           // 12:30 bez opts.hourly
  assert.equal(matchWindow(at(praha('13:30')), config, 'captain').go, false);
  assert.equal(matchWindow(at(praha('11:30')), config, 'captain').window, 'noon');
  // 11:30 / 19:30 mají dál toleranci +59 min (noon / evening), ne 20 min hodinového slotu
  assert.deepEqual([timer('2026-10-09T10:29:00Z').go, timer('2026-10-09T10:29:00Z').window], [true, 'noon']);       // 12:29
  assert.deepEqual([timer('2026-10-09T18:29:00Z').go, timer('2026-10-09T18:29:00Z').window], [true, 'evening']);    // 20:29
  // GitHub cron: platný jen 11:30 / 19:30, druhý z páru dál tiše mimo, hodinové sloty cron nemá
  const sched = (cron, iso) => matchSchedule({ schedule: cron, createdAt: at(iso) }, config, 'captain');
  assert.deepEqual([sched('30 9 * * *', '2026-10-09T09:30:20Z').go, sched('30 9 * * *', '2026-10-09T09:30:20Z').window], [true, 'noon']);
  assert.deepEqual([sched('30 17 * * *', '2026-10-09T17:30:20Z').go, sched('30 17 * * *', '2026-10-09T17:30:20Z').window], [true, 'evening']);
  assert.deepEqual([sched('30 10 * * *', '2026-10-09T10:30:20Z').go, sched('30 10 * * *', '2026-10-09T10:30:20Z').late], [false, false]);
  assert.equal(sched('30 11 * * *', '2026-10-09T11:30:20Z').go, false);                          // 13:30 Praha: cron hodinový slot nepustí
  // okna nasazení
  assert.deepEqual(config.windows.deploy, ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00']);   // OKNA-NASAZENI-DEN (#1325)
  assert.deepEqual(runWindow(at(praha('13:30')), config, 'captain'), { date: '2026-10-09', window: 'hourly' });
  assert.equal(runWindow(at(praha('13:30')), config, 'deploy'), null);
});

test('přechod na zimní čas 25. 10. 2026: sloty podle pražských hodin (CET = UTC+1), ne UTC', () => {
  assert.equal(timer('2026-10-24T06:30:05Z').window, 'hourly');    // sobota CEST 08:30
  assert.equal(timer('2026-10-25T07:30:05Z').window, 'hourly');    // neděle CET 08:30
  assert.equal(timer('2026-10-25T06:30:05Z').window, 'hourly');    // neděle CET 07:30 = hodinový slot (VLAK-NOC-1)
  assert.equal(timer('2026-10-25T05:30:05Z').window, 'morning');   // neděle CET 06:30 = ranní okno
  assert.equal(timer('2026-10-25T21:30:05Z').window, 'hourly');    // neděle CET 22:30
  assert.equal(timer('2026-10-25T22:30:05Z').window, 'hourly');    // neděle CET 23:30 = poslední slot dne
  assert.equal(timer('2026-10-25T23:30:05Z').window, 'hourly');    // pondělí CET 00:30 = první slot dne
});

test('findBusyRun: běží nebo čeká cokoli → běh; jen dokončené → null', () => {
  assert.equal(findBusyRun([{ id: 1, status: 'completed' }, { id: 2, status: 'queued' }])?.id, 2);
  for (const status of ['in_progress', 'waiting', 'pending', 'requested']) assert.equal(findBusyRun([{ id: 3, status }])?.id, 3);
  assert.equal(findBusyRun([{ id: 1, status: 'completed' }]), null);
  assert.equal(findBusyRun(undefined), null);
});

// ── guard jako proces ──────────────────────────────────────────────────────────────────────────────────────


// ── štítek v kanálu oznámení ─────────────────────────────────────────────────────────────────────────────────────

test('captainParts: hodinový slot se jmenuje „Kapitán HH:30“, 11:30 / 19:30 beze změny, neplatný target se nepustí do zprávy', () => {
  const res = [{ n: 7, title: 'AB-1 něco', status: 'merged' }];
  assert.match(captainParts({ window: 'hourly', target: '13:30', results: res }).text, /^✅ Kapitán 13:30 — sloučeno 1: #7 AB-1/);
  assert.match(captainParts({ window: 'noon', results: res }).text, /^✅ Kapitán 11:30 — sloučeno 1/);
  assert.match(captainParts({ window: 'evening', results: res }).text, /^✅ Kapitán 19:30 — sloučeno 1/);
  assert.doesNotMatch(captainParts({ window: 'hourly', target: '13:30 /schvaluji x', results: res }).text, /schvaluji/);
  assert.equal(captainParts({ window: 'hourly', target: '13:30', results: [] }).text, '');   // prázdný hodinový běh = žádná zpráva
});

// ── soubory časovače a workflow ───────────────────────────────────────────────────────────────────────────
