// Parity port of upstream scripts/release/__tests__/tap-slots.test.mjs @ 8e2a265 (only the cases of the captain / window / message libraries; the cases that run CLI scripts, workflows or senders belong to T2c2b2 / T2f).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapRequested, hourlySlots } from '#core/train/window.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const cfg = trainConfig();
// SMYČKA-2 (#927): vlastník je v Praze — žádost o klepnutí v každém denním hodinovém slotu kapitána 08:30–21:30.
// VLAK-NOC-1 (#1151): captainHourly vede 00:30–23:30. TAP-RYCHLEJI-1 (#1549, vlastník 21. 11. 2026): tapSlots = celá řada 00:30–23:30 (v noci tiše).
const ALL_DAY = ['00:30', '01:30', '02:30', '03:30', '04:30', '05:30', '06:30', '07:30', '08:30', '09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:30', '17:30', '18:30', '19:30', '20:30', '21:30', '22:30', '23:30'];
test('konfigurace: tapSlots = všech 24 hodinových slotů kapitána 00:30–23:30 (= captainHourly, TAP-RYCHLEJI-1) a tapOnManual', () => {
  assert.deepEqual(cfg.riskB.tapSlots, ALL_DAY);
  assert.deepEqual(hourlySlots(cfg), cfg.riskB.tapSlots, 'tapSlots kryje přesně celou hodinovou řadu kapitána');
  assert.equal(hourlySlots(cfg).length, 24);
  assert.equal(cfg.riskB.tapOnManual, true);
});

test('tapRequested: bez tapSlots (chybí, není pole, prázdné, samé neplatné) = dnešní chování, jen noon a evening', () => {
  for (const riskB of [{}, { tapSlots: 'x' }, { tapSlots: [] }, { tapSlots: ['9:30', 'abc', 1930, null] }]) {
    const c = { riskB };
    assert.equal(tapRequested({ go: true, window: 'noon', target: '11:30' }, c), true, JSON.stringify(riskB));
    assert.equal(tapRequested({ go: true, window: 'evening', target: '19:30' }, c), true);
    assert.equal(tapRequested({ go: true, window: 'hourly', target: '09:30' }, c), false);
    assert.equal(tapRequested({ go: true, window: 'hourly', target: '15:30' }, c), false);
  }
  assert.equal(tapRequested({ go: true, window: 'noon', target: '11:30' }, {}), true, 'ani sekce riskB');
});

test('tapRequested: ruční běh potřebuje tapOnManual === true (cokoli jiného = ne)', () => {
  const run = { go: true, window: 'manual', dry: false };
  assert.equal(tapRequested(run, { riskB: { tapOnManual: true } }), true);
  for (const v of [false, 'true', 1, undefined]) assert.equal(tapRequested(run, { riskB: { tapOnManual: v } }), false, String(v));
  assert.equal(tapRequested({ ...run, dry: true }, { riskB: { tapOnManual: true } }), false);
  assert.equal(tapRequested({ ...run, go: false }, { riskB: { tapOnManual: true } }), false);
});

test('tapRequested: neplatné položky seznamu se přeskočí, platné platí', () => {
  const c = { riskB: { tapSlots: ['bad', '15:30'] } };
  assert.equal(tapRequested({ go: true, window: 'hourly', target: '15:30' }, c), true);
  assert.equal(tapRequested({ go: true, window: 'noon', target: '11:30' }, c), false, '11:30 v seznamu není');
});

// ── bez spamu ─────────────────────────────────────────────────────────────────────────────────────────────────────────

// SAMOCHOD-10 (#1161): kapitán na podnět (okno event) žádá o klepnutí jako hodinový slot, do kterého padne; bez captainEvent beze změny.
test('tapRequested: podnět = jako hodinový slot, do kterého padne (13:50 → 13:30 ano, 22:10 → 21:30 ano, 22:40 → 22:30 ne, 08:10 → 07:30 ne)', () => {
  // Mapování podnětu na slot nad denní řadou 08:30–21:30 (dřívější tapSlots) — hlídá i „ne“ mimo seznam.
  const dayCfg = { ...cfg, riskB: { ...cfg.riskB, tapSlots: ALL_DAY.slice(8, 22) } };
  const ev = (target, c = dayCfg) => tapRequested({ go: true, window: 'event', target }, c);
  assert.equal(ev('13:50'), true);
  assert.equal(ev('08:40'), true);
  assert.equal(ev('21:50'), true);
  assert.equal(ev('22:10'), true);                                      // slot 21:30 je poslední v seznamu
  assert.equal(ev('22:40'), false);
  assert.equal(ev('08:10'), false);
  assert.equal(ev('00:10'), false);                                     // před prvním slotem dne = 23:30 včera, mimo seznam
  assert.equal(ev('13:50 x'), false);                                   // neplatný čas = ne
  // TAP-RYCHLEJI-1 (#1549): s ostrou konfigurací (00:30–23:30) má podnět žádost v kteroukoli hodinu, i v noci.
  for (const t of ['00:10', '03:40', '04:10', '08:10', '13:50', '22:40', '23:59']) assert.equal(ev(t, cfg), true, t);
  assert.equal(ev('13:50 x', cfg), false);
  assert.equal(tapRequested({ go: false, window: 'event', target: '13:50' }, cfg), false);
  assert.equal(tapRequested({ go: true, window: 'event', target: '13:50' }, { ...cfg, riskB: { ...cfg.riskB, tapSlots: [] } }), false);
});
