// Ported from <upstream> scripts/ops/__tests__/dispatch-pojistka.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the commands run over the core (`processCommands`) through bot-helpers.mjs (the sender check is the adapter's,
// the bot test of the notify adapter, bot.test.mjs), the data of the project (limits, ceiling, token-watch) come from the sample project. Rest 1:1. No network.
// TOKENY-POJISTKA-ZAVER-1 (#1617): /pojistka N v botu PM + přednost override v token-watch. Bez sítě, pevné hodiny.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDispatch } from './dispatch-helpers.mjs';
import { readControl, writeControl, nextResetAfter } from '../dispatch-control.mjs';
import { assess, nextReset } from '../token-watch.mjs';
import { ME, msg, processUpdates } from './bot-helpers.mjs';

const HOUR = 3_600_000;
const tw = { ...loadDispatch().tokenWatch, mode: 'owner' };
const NOW = new Date('2026-11-23T08:00:00Z'); // pondělí 09:00 Praha, týden po resetu 16. 11.
const NEXT = new Date('2026-11-23T21:00:00Z'); // reset 22:00 Praha (zimní čas)
const base = { measurements: [], paused: false, offset: 0 };
const run = (text, control = base, o = {}) => processUpdates([msg(text, o)], control, { allowedId: ME, now: o.now ?? NOW, stav: () => 'STAV', pojistka: tw });

describe('/pojistka — příkaz', () => {
  test('výchozí hodnoty bez konfigurace = výchozí data Teamwain (bez importu v uzávěře démona)', () => {
    // port: the defaults are the data defaults of the Dispatcher (Monday 22:00 in the zone UTC, safetyPct of the defaults), not a project file
    const dflt = loadDispatch('UTC').tokenWatch;
    const r = processUpdates([msg('/pojistka 95')], base, { allowedId: ME, now: NOW, stav: () => 'S' }); // bez `pojistka`
    assert.equal(r.control.safetyPctOverride.until, nextReset(NOW, dflt.weekReset).toISOString());
    assert.equal(nextResetAfter(NOW, dflt.weekReset).toISOString(), nextReset(NOW, dflt.weekReset).toISOString());
    assert.match(processUpdates([msg('/pojistka')], base, { allowedId: ME, now: NOW, stav: () => 'S' }).replies[0], new RegExp(`${dflt.safetyPct} %`));
    assert.equal(nextResetAfter(NOW, { weekday: 9 }), null);
  });
  test('příští reset: pondělí 22:00 Praha po aktuálním', () => {
    assert.equal(nextReset(NOW, tw.weekReset).toISOString(), NEXT.toISOString());
    assert.equal(nextReset(new Date('2026-11-24T10:00:00Z'), tw.weekReset).toISOString(), '2026-11-30T21:00:00.000Z');
  });
  test('/pojistka 95 → override { 95, příští reset }, odpověď s datem', () => {
    const r = run('/pojistka 95');
    assert.deepEqual(r.control.safetyPctOverride, { pct: 95, until: NEXT.toISOString() });
    assert.match(r.replies[0], /^Pojistka tokenů: 95 % do resetu /);
  });
  test('hranice 80 a 99 projdou, mimo rozsah / nečíslo → rozsah, nic se neuloží', () => {
    assert.equal(run('/pojistka 80').control.safetyPctOverride.pct, 80);
    assert.equal(run('/pojistka 99').control.safetyPctOverride.pct, 99);
    for (const t of ['/pojistka 79', '/pojistka 100', '/pojistka 0', '/pojistka x', '/pojistka 95.5', '/pojistka -1']) {
      const r = run(t, { ...base, safetyPctOverride: { pct: 92, until: NEXT.toISOString() } });
      assert.equal(r.control.safetyPctOverride.pct, 92, t);
      assert.match(r.replies[0], /80–99/, t);
    }
  });
  test('cizí odesílatel / skupina → ignorováno, nic se neuloží', () => {
    for (const o of [{ from: 7 }, { type: 'group' }]) {
      const r = run('/pojistka 95', undefined, o);
      assert.equal(r.control.safetyPctOverride ?? null, null);
      assert.equal(r.replies.length, 0);
      assert.equal(r.ignored, 1);
    }
  });
  test('/pojistka bez čísla → override smazán, odpověď s prahem z konfigurace', () => {
    const r = run('/pojistka', { ...base, safetyPctOverride: { pct: 95, until: NEXT.toISOString() } });
    assert.equal(r.control.safetyPctOverride, null);
    assert.match(r.replies[0], new RegExp(`${tw.safetyPct} %`));
  });
  test('control.json drží override (zápis → čtení), nesmysl se zahodí', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'pojistka-')), 'c.json');
    writeControl(f, { ...base, safetyPctOverride: { pct: 96, until: NEXT.toISOString() } });
    assert.deepEqual(readControl(f).safetyPctOverride, { pct: 96, until: NEXT.toISOString() });
    writeControl(f, { ...base, safetyPctOverride: { pct: 'x' } });
    assert.equal(readControl(f).safetyPctOverride, null);
  });
});

describe('override v token-watch', () => {
  const meas = (t, pct) => ({ ts: new Date(t).toISOString(), pct });
  const stage = (now, pct, ov) => assess({ tw, now: new Date(now), entries: [], control: { measurements: [meas(now - HOUR, pct)], safetyPctOverride: ov } });
  const until = NEXT.toISOString();
  test('platný override má přednost před pojistkou 90 (mimo závěr týdne)', () => {
    assert.equal(stage(NOW.getTime(), 93, undefined).stage, '🔴');
    assert.equal(stage(NOW.getTime(), 93, { pct: 95, until }).stage, '🟢');
    assert.equal(stage(NOW.getTime(), 95, { pct: 95, until }).stage, '🔴');
  });
  test('přednost před závěrečným prahem 97: override 85 v závěru týdne brzdí od 85', () => {
    const now = NEXT.getTime() - 5 * HOUR;
    assert.equal(stage(now, 92, undefined).stage, '🟢');
    const a = stage(now, 92, { pct: 85, until });
    assert.equal(a.stage, '🔴');
    assert.equal(a.safetyPct, 85);
    assert.match(a.reasons[0], /pojistka 85 % \(notify, do /);
  });
  test('po `until` se override ignoruje (týden začíná znovu s 90)', () => {
    const past = new Date(NOW.getTime() - 1).toISOString();
    assert.equal(stage(NOW.getTime(), 93, { pct: 99, until: past }).stage, '🔴');
    assert.equal(stage(NEXT.getTime() + HOUR, 93, { pct: 99, until }).safetyPct, 90);
  });
});
