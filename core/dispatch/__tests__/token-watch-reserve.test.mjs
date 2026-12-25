// Ported from <upstream> scripts/ops/__tests__/token-watch-reserve.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// TOKENY-REZERVA-KONEC (#1355): posledních `endgame.reserveHours` h před resetem rezerva `endgame.reservePct` % místo `reservePct`.
// Čisté funkce nad syntetickými daty, bez sítě; cesty se neuvádějí doslova.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assess, tokensLine } from '../token-watch.mjs';
import { adaptiveCaps } from '../adaptive-cap.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const HOUR = 3_600_000;
const RESET = Date.parse('2026-11-09T21:00:00Z'); // pondělí 22:00 Praha
const resetNext = RESET + 7 * 24 * HOUR;
const at = (hoursToReset) => new Date(resetNext - hoursToReset * HOUR);
const run = (used, hours, twOver = {}) => {
  const now = at(hours);
  const tw = { ...cfg.tokenWatch, mode: undefined, ...twOver }; // #1383: bez režimu owner (dřívější chování)
  return assess({ tw, now, entries: [], control: { measurements: [{ ts: new Date(now.getTime() - 0.01 * HOUR).toISOString(), pct: used }] } });
};
const withEnd = (o) => ({ endgame: { ...cfg.tokenWatch.endgame, ...o } });
const capsAt = (used, hours, twOver) => {
  const a = run(used, hours, twOver);
  return adaptiveCaps({ watch: { ...a, pctPerUnit: 0.25 }, backlog: 0, throughput: 50, cfg: twOver ? { ...cfg, tokenWatch: { ...cfg.tokenWatch, ...twOver } } : cfg, fixed: { impl: 5, helpers: 4 }, now: at(hours), unitsPerSession: 4 });
};

describe('rezerva v závěru týdne (#1355)', () => {
  test('produkční konfigurace: 12 h, 3 %, základní rezerva 10', () => {
    assert.deepEqual([cfg.tokenWatch.endgame.reserveHours, cfg.tokenWatch.endgame.reservePct, cfg.tokenWatch.reservePct], [12, 3, 10]);
  });
  test('13 h do resetu → rezerva 10; plán končí na 90 % (mutace: vždy 3 → padá)', () => {
    const a = run(50, 13);
    assert.equal(a.reservePct, 10);
    assert.equal(tokensLine(a, at(13)).includes('rezerva'), false);
  });
  test('11 h do resetu → rezerva 3 (assess.reservePct i tokensLine)', () => {
    const a = run(50, 11);
    assert.equal(a.reservePct, 3);
    assert.ok(tokensLine(a, at(11)).includes('rezerva 3 %'));
  });
  test('plán v 11 h je vyšší než v 13 h (100 − 3 místo 100 − 10)', () => {
    assert.ok(run(50, 11).plan > run(50, 13).plan);
  });
  test('used 90, 11 h → byTokens ≥ 1 (dřív 0); used 97 → 0 (mutace: adaptive-cap ignoruje watch.reservePct → padá)', () => {
    const r90 = capsAt(90, 11);
    assert.match(r90.reason, /tokeny ([1-9]\d*)/, r90.reason);
    assert.match(capsAt(97, 11).reason, /tokeny 0/);
    assert.match(capsAt(90, 13).reason, /tokeny 0/, 'mimo okno beze změny');
  });
  test('chybějící reserveHours / reservePct → rezerva 10', () => {
    const { reserveHours: _h, ...noHours } = cfg.tokenWatch.endgame;
    const { reservePct: _p, ...noPct } = cfg.tokenWatch.endgame;
    assert.equal(run(50, 11, { endgame: noHours }).reservePct, 10);
    assert.equal(run(50, 11, { endgame: noPct }).reservePct, 10);
    assert.equal(run(50, 11, { endgame: undefined }).reservePct, 10);
  });
  test('neplatné hodnoty → rezerva 10 (fail safe)', () => {
    for (const bad of [{ reservePct: 25 }, { reservePct: -1 }, { reservePct: 'x' }, { reservePct: NaN }, { reserveHours: 0 }, { reserveHours: -5 }, { reserveHours: 'x' }]) {
      assert.equal(run(50, 11, withEnd(bad)).reservePct, 10, JSON.stringify(bad));
    }
  });
  test('⛔ od stopPct 99 beze změny', () => {
    assert.equal(run(99, 11).stage, '⛔');
    assert.notEqual(run(98, 11).stage, '⛔');
    assert.equal(run(99, 13).reservePct, 10, 'mimo okno stejný práh ⛔ jako dřív');
  });
});
