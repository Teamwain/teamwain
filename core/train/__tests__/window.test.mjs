// Parity port of upstream scripts/release/__tests__/window.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { deployClosedAtNight, deployWindowName, deployWindowsAtNight, findActiveRun, inQuietHours, isDeployWName, matchSchedule, matchWindow, namedTargets, pragueNow, scheduledAt, wNameTime } from '#core/train/window.mjs';

const config = trainConfig();
const at = (iso) => new Date(iso);
const deploy = (iso) => matchWindow(at(iso), config, 'deploy');
const captain = (iso) => matchWindow(at(iso), config, 'captain');

test('letní čas (CEST, UTC+2): platí cron 10:00 a 18:00 UTC, 11:00 a 19:00 UTC ne', () => {
  assert.deepEqual([deploy('2026-10-07T10:00:00Z').go, deploy('2026-10-07T10:00:00Z').window], [true, 'noon']);
  assert.deepEqual([deploy('2026-10-07T18:00:00Z').go, deploy('2026-10-07T18:00:00Z').window], [true, 'evening']);
  assert.equal(deploy('2026-10-07T11:00:00Z').go, false); // 13:00 Praha
  assert.equal(deploy('2026-10-07T19:00:00Z').go, false); // 21:00 Praha
});

test('zimní čas (CET, UTC+1): platí cron 11:00 a 19:00 UTC, 10:00 a 18:00 UTC ne', () => {
  assert.equal(deploy('2026-11-02T11:00:00Z').go, true);
  assert.equal(deploy('2026-11-02T19:00:00Z').go, true);
  assert.equal(deploy('2026-11-02T10:00:00Z').go, false); // 11:00 Praha
  assert.equal(deploy('2026-11-02T18:00:00Z').go, false); // 19:00 Praha
});

test('kapitán: 11:30 a 19:30 Praha → UTC crons 09:30/10:30 a 17:30/18:30', () => {
  assert.equal(captain('2026-10-07T09:30:00Z').window, 'noon');
  assert.equal(captain('2026-10-07T10:30:00Z').go, false);
  assert.equal(captain('2026-10-07T17:30:00Z').window, 'evening');
  assert.equal(captain('2026-11-02T10:30:00Z').window, 'noon');
  assert.equal(captain('2026-11-02T09:30:00Z').go, false);
  assert.equal(captain('2026-11-02T18:30:00Z').window, 'evening');
  assert.equal(captain('2026-11-02T17:30:00Z').go, false);
});

test('přechod na zimní čas 25. 10. 2026: v neděli už platí zimní crony, v sobotu letní', () => {
  assert.equal(deploy('2026-10-24T10:00:00Z').go, true);   // sobota, CEST
  assert.equal(deploy('2026-10-24T11:00:00Z').go, false);
  assert.equal(deploy('2026-10-25T11:00:00Z').go, true);   // neděle, CET
  assert.equal(deploy('2026-10-25T10:00:00Z').go, false);
});

test('přechod na letní čas 28. 3. 2027', () => {
  assert.equal(deploy('2027-03-27T11:00:00Z').go, true);   // sobota, CET
  assert.equal(deploy('2027-03-28T10:00:00Z').go, true);   // neděle, CEST
  assert.equal(deploy('2027-03-28T11:00:00Z').go, false);
});

test('záloha podle hodin (bez github.event.schedule): do +59 min platí, od +60 ne (tam už je druhý cron páru); příliš brzy ne', () => {
  assert.equal(config.toleranceMin.late, 60);
  assert.equal(deploy('2026-10-07T10:20:00Z').go, true);
  assert.equal(deploy('2026-10-07T10:59:00Z').go, true);
  assert.equal(deploy('2026-10-07T11:00:00Z').go, false);
  assert.equal(deploy('2026-10-07T09:57:00Z').go, false);
  assert.equal(deploy('2026-10-07T09:58:00Z').go, true);
});

test('pragueNow vrací pražské datum, i když je v UTC ještě předchozí den', () => {
  assert.deepEqual(pragueNow(at('2026-10-07T22:30:00Z')), { date: '2026-10-08', minutes: 30, hhmm: '00:30' });
});

test('neznámý druh okna je chyba', () => {
  assert.throws(() => matchWindow(new Date(), config, 'nope'));
});

// ── matchSchedule: platný cron podle github.event.schedule, zpoždění podle vzniku běhu ───────────────────────────────
const sched = (kind, schedule, createdIso) => matchSchedule({ schedule, createdAt: at(createdIso) }, config, kind);

test('scheduledAt: poslední výskyt cronu nejpozději v čase vzniku běhu (i přes půlnoc UTC)', () => {
  assert.equal(scheduledAt('30 9 * * *', at('2026-10-09T09:41:00Z')).toISOString(), '2026-10-09T09:30:00.000Z');
  assert.equal(scheduledAt('30 18 * * *', at('2026-10-10T01:10:00Z')).toISOString(), '2026-10-09T18:30:00.000Z');
  assert.equal(scheduledAt('0 6 * * 1', at('2026-10-09T09:41:00Z')), null);
  assert.equal(scheduledAt(undefined, at('2026-10-09T09:41:00Z')), null);
});

test('matchSchedule letní čas: platí 09:30/10:00 UTC (i se zpožděním 60 min), druhý z páru nikdy — ani když je včas', () => {
  assert.deepEqual([sched('captain', '30 9 * * *', '2026-10-09T09:30:20Z').go, sched('captain', '30 9 * * *', '2026-10-09T09:30:20Z').window], [true, 'noon']);
  assert.equal(sched('captain', '30 9 * * *', '2026-10-09T10:30:00Z').go, true);   // +60 min, ještě se vezme
  const second = sched('captain', '30 10 * * *', '2026-10-09T10:30:05Z');           // 12:30 Praha = druhý z páru
  assert.deepEqual([second.go, second.late], [false, false]);
  assert.equal(sched('deploy', '0 18 * * *', '2026-10-09T18:45:00Z').window, 'evening');
  assert.deepEqual([sched('deploy', '0 19 * * *', '2026-10-09T19:00:00Z').go, sched('deploy', '0 19 * * *', '2026-10-09T19:00:00Z').late], [false, false]);
});

test('matchSchedule zimní čas: platí 10:30/11:00/18:30/19:00 UTC, 09:30/10:00 ne ani se zpožděním 60 min', () => {
  assert.equal(sched('captain', '30 10 * * *', '2026-11-02T10:31:00Z').window, 'noon');
  assert.equal(sched('captain', '30 18 * * *', '2026-11-02T18:31:00Z').window, 'evening');
  assert.equal(sched('deploy', '0 11 * * *', '2026-11-02T11:02:00Z').window, 'noon');
  // Dřív (podle hodin) by zimní 09:30 UTC zpožděný o hodinu vypadal jako 11:30 Praha a kapitán by běžel dvakrát.
  assert.deepEqual([sched('captain', '30 9 * * *', '2026-11-02T10:30:00Z').go, sched('captain', '30 9 * * *', '2026-11-02T10:30:00Z').late], [false, false]);
  assert.equal(sched('deploy', '0 10 * * *', '2026-11-02T11:00:00Z').go, false);
});

test('matchSchedule: platný cron pozdě o víc než 60 min → go:false, late:true (varování), druhý z páru pozdě → tiše', () => {
  const late = sched('captain', '30 9 * * *', '2026-10-09T10:31:00Z');
  assert.deepEqual([late.go, late.late, late.delayMin, late.window], [false, true, 61, 'noon']);
  assert.match(late.reason, /zpoždění GitHubu 61 min/);
  const hours = sched('deploy', '0 10 * * *', '2026-10-09T16:40:00Z');               // jako Knip: 6+ hodin pozdě
  assert.deepEqual([hours.go, hours.late, hours.delayMin], [false, true, 400]);
  const otherLate = sched('captain', '30 10 * * *', '2026-10-09T17:00:00Z');
  assert.deepEqual([otherLate.go, otherLate.late], [false, false]);
});

test('matchSchedule přes přechod 25. 10. 2026: sobota letní, neděle zimní cron', () => {
  assert.equal(sched('deploy', '0 10 * * *', '2026-10-24T10:05:00Z').go, true);
  assert.equal(sched('deploy', '0 11 * * *', '2026-10-24T11:05:00Z').go, false);
  assert.equal(sched('deploy', '0 11 * * *', '2026-10-25T11:05:00Z').go, true);
  assert.equal(sched('deploy', '0 10 * * *', '2026-10-25T10:05:00Z').go, false);
});

test('matchSchedule: nečitelný výraz → null (guard použije zálohu podle hodin)', () => {
  assert.equal(sched('deploy', '*/5 * * * *', '2026-10-09T10:05:00Z'), null);
  assert.throws(() => sched('nope', '0 10 * * *', '2026-10-09T10:05:00Z'));
});

// ── OKNA-NASAZENI-DEN (#1325): 7 oken nasazení 08:00–20:00 po 2 h, jména z času, noc zavřená ──────────────────────────────

const SEVEN = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00'];

test('#1325 config: 7 oken nasazení, jména noon / evening / wHHMM z času', () => {
  assert.deepEqual(config.windows.deploy, SEVEN);
  assert.deepEqual(namedTargets(config, 'deploy').map((t) => t.name), ['w0800', 'w1000', 'noon', 'w1400', 'w1600', 'w1800', 'evening']);
  assert.deepEqual(namedTargets(config, 'captain').map((t) => t.name), ['noon', 'evening']);   // kapitán beze změny
  assert.deepEqual([deployWindowName('12:00'), deployWindowName('20:00'), deployWindowName('08:00')], ['noon', 'evening', 'w0800']);
  assert.deepEqual([wNameTime('w1400'), wNameTime('noon'), wNameTime('w2460'), wNameTime(undefined)], ['14:00', null, null, null]);
});

test('#1325 isDeployWName: jen wHHMM okna z windows.deploy (fail closed)', () => {
  for (const n of ['w0800', 'w1000', 'w1400', 'w1600', 'w1800']) assert.equal(isDeployWName(n, config), true, n);
  for (const n of ['w1300', 'w2130', 'w1200', 'w2000', 'w0300', 'noon', '', null]) assert.equal(isDeployWName(n, config), false, String(n));
  assert.equal(isDeployWName('w1400', null), false);
  assert.equal(isDeployWName('w1400', { windows: {} }), false);
});

test('#1325 guard podle configu: každé okno platí, liché hodiny a noc ne (časovač i záloha podle hodin)', () => {
  const praha = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(Date.UTC(2026, 9, 9, h - 2, m, 5)); }; // letní čas
  for (const t of SEVEN) assert.deepEqual([matchWindow(praha(t), config, 'deploy').go, matchWindow(praha(t), config, 'deploy').target], [true, t], t);
  for (const t of ['09:00', '13:00', '21:30', '23:00', '03:00', '07:30']) assert.equal(matchWindow(praha(t), config, 'deploy').go, false, t);
  // mutace „okno natvrdo v guardu“: jiný config = jiná okna (guard čte windows.deploy)
  const other = { ...config, windows: { ...config.windows, deploy: ['09:00'] } };
  assert.deepEqual([matchWindow(praha('09:00'), other, 'deploy').go, matchWindow(praha('09:00'), other, 'deploy').window], [true, 'w0900']);
  assert.equal(matchWindow(praha('08:00'), other, 'deploy').go, false);
  assert.deepEqual([matchSchedule({ schedule: '0 7 * * *', createdAt: at('2026-10-09T07:00:30Z') }, other, 'deploy').go], [true]);
  assert.equal(matchSchedule({ schedule: '0 6 * * *', createdAt: at('2026-10-09T06:00:30Z') }, other, 'deploy').go, false);
});

test('#1325 cron záloha: pár letní / zimní čas pro každé okno, druhý z páru tiše ne', () => {
  const s = (cron, iso) => matchSchedule({ schedule: cron, createdAt: at(iso) }, config, 'deploy');
  // letní čas (UTC+2): sudé UTC hodiny 06–18 = okna 08–20, liché ne
  for (let h = 6; h <= 18; h += 2) assert.equal(s(`0 ${h} * * *`, `2026-10-09T${String(h).padStart(2, '0')}:01:00Z`).go, true, `léto ${h}`);
  for (let h = 7; h <= 19; h += 2) assert.deepEqual([s(`0 ${h} * * *`, `2026-10-09T${String(h).padStart(2, '0')}:01:00Z`).go, s(`0 ${h} * * *`, `2026-10-09T${String(h).padStart(2, '0')}:01:00Z`).late], [false, false], `léto ${h}`);
  // zimní čas (UTC+1): liché UTC hodiny 07–19 = okna 08–20; '0 6' = 07:00 Praha (ranní okno cron nemá)
  for (let h = 7; h <= 19; h += 2) assert.equal(s(`0 ${h} * * *`, `2026-11-16T${String(h).padStart(2, '0')}:01:00Z`).go, true, `zima ${h}`);
  for (let h = 6; h <= 18; h += 2) assert.equal(s(`0 ${h} * * *`, `2026-11-16T${String(h).padStart(2, '0')}:01:00Z`).go, false, `zima ${h}`);
  assert.equal(s('0 11 * * *', '2026-11-16T11:01:00Z').window, 'noon');
  assert.equal(s('0 13 * * *', '2026-11-16T13:01:00Z').window, 'w1400');
});

test('#1325 noc zavřená: žádné okno nasazení + late nezasáhne quietHours (nad configem); mutace 03:00 / 21:30 padne', () => {
  assert.deepEqual(deployWindowsAtNight(config), []);
  assert.deepEqual(deployWindowsAtNight({ ...config, windows: { ...config.windows, deploy: [...SEVEN, '03:00'] } }), ['03:00']);
  assert.deepEqual(deployWindowsAtNight({ ...config, windows: { ...config.windows, deploy: [...SEVEN, '21:30'] } }), ['21:30']);   // 21:30 + 60 > 22:00
  assert.equal(inQuietHours({ minutes: 22 * 60 }, config), true);
  assert.equal(inQuietHours({ minutes: 7 * 60 }, config), false);
  assert.equal(inQuietHours({ minutes: 3 * 60 }, { quietHours: { from: 'x', to: '07:00' } }), false);
});

test('#1325 deployClosedAtNight: noční běh okna se nepustí; ruční, ranní a denní ano', () => {
  const night = at('2026-10-09T21:30:00Z');   // 23:30 Praha
  const day = at('2026-10-09T12:00:00Z');     // 14:00 Praha
  assert.match(deployClosedAtNight({ go: true, window: 'w1400' }, night, config), /v noci se nenasazuje/);
  assert.match(deployClosedAtNight({ go: true, window: 'evening' }, at('2026-10-09T20:05:00Z'), config), /quietHours 22:00–07:00/);
  assert.equal(deployClosedAtNight({ go: true, window: 'w1400' }, day, config), null);
  assert.equal(deployClosedAtNight({ go: true, window: 'manual' }, night, config), null);
  assert.equal(deployClosedAtNight({ go: true, window: 'morning' }, night, config), null);
  assert.equal(deployClosedAtNight({ go: false, window: null }, night, config), null);
});

test('#1325 dedupe: běh okna 10:00 neobslouží 20:00 (jiné jméno = jiný běh)', () => {
  const runs = [{ id: 1, status: 'in_progress', created_at: '2026-10-09T08:00:05Z', display_title: 'Okno nasazení (ostře, source=timer)' }]; // 10:00 Praha
  assert.equal(findActiveRun(runs, { date: '2026-10-09', window: 'evening' }, config, 'deploy'), null);
  assert.equal(findActiveRun(runs, { date: '2026-10-09', window: 'w1000' }, config, 'deploy')?.id, 1);
  assert.equal(findActiveRun(runs, { date: '2026-10-09', window: 'noon' }, config, 'deploy'), null);
});
