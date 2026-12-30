// Ported from <upstream> scripts/ops/__tests__/dispatch-strop.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the commands run over the core (`processCommands`) through bot-helpers.mjs (the sender check is the adapter's,
// the bot test of the notify adapter, bot.test.mjs), the data of the project (limits, ceiling, token-watch) come from the sample project. Rest 1:1. No network.
// SAMOCHOD-4 (#1125): /strop N v botu PM + withStrop (strop souběhu z control.json). Bez sítě.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDispatch, wq } from './work-helpers.mjs';
import { readControl, withStrop, stropCeiling, writeControl } from '../dispatch-control.mjs';
import { ME, msg, processUpdates } from './bot-helpers.mjs';

const cfg = { ...loadDispatch(), bot: { maxParallelSessionsCeiling: 999 } }; // the sample project raises the ceiling like the upstream repo did (#1246)
const DEF = wq.limits.maxParallelSessions;
const CEIL = stropCeiling(cfg);
const NOW = new Date('2026-11-13T10:00:00Z');
const run = (text, control = { measurements: [], paused: false, offset: 0 }, o = {}) =>
  processUpdates([msg(text, o)], control, { allowedId: ME, now: NOW, stav: () => 'STAV', strop: { def: DEF, ceiling: CEIL } });

describe('/strop — příkaz', () => {
  test('konfigurace: strop stropu 999 (#1246, plovoucí strop; ruční mez), výchozí z work-queue', () => {
    assert.equal(CEIL, 999);
    assert.equal(stropCeiling(loadDispatch()), 6, 'the default of the data is 6');
    assert.ok(DEF >= 1 && DEF <= CEIL);
  });
  test('/strop 5 od povoleného uživatele → uloženo 5, odpověď s předchozí hodnotou', () => {
    const r = run('/strop 5');
    assert.equal(r.control.maxParallelSessions, 5);
    assert.equal(r.replies[0], `Strop souběhu: 5 (dřív ${DEF})`);
  });
  test('od jiného from.id nebo ze skupiny → ignorováno, nic se neuloží', () => {
    for (const o of [{ from: 7 }, { type: 'group' }]) {
      const r = run('/strop 5', undefined, o);
      assert.equal(r.control.maxParallelSessions ?? null, null);
      assert.equal(r.replies.length, 0);
      assert.equal(r.ignored, 1);
    }
  });
  test('/strop 0, /strop 7 (nad stropem), /strop x, /strop 3.5, /strop -1 → chyba s rozsahem, hodnota beze změny', () => {
    for (const t of ['/strop 0', `/strop ${CEIL + 1}`, '/strop x', '/strop 3.5', '/strop -1', '/strop 05x']) {
      const r = run(t, { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 });
      assert.equal(r.control.maxParallelSessions, 4, t);
      assert.match(r.replies[0], new RegExp(`1–${CEIL}`), t);
    }
  });
  test('/strop bez čísla → null (zpět na konfiguraci)', () => {
    const r = run('/strop', { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 });
    assert.equal(r.control.maxParallelSessions, null);
    assert.match(r.replies[0], new RegExp(`${DEF} \\(dřív 4\\)`));
  });
  test('/strop 1 a /strop strop-stropu (hranice) projdou; /noc není příkaz (zahozeno)', () => {
    assert.equal(run('/strop 1').control.maxParallelSessions, 1);
    const top = Math.min(CEIL, 99); // parser /strop bere 1–2 číslice (the command parser, #1246)
    assert.equal(run(`/strop ${top}`).control.maxParallelSessions, top);
    const n = run('/noc plna');
    assert.equal(n.ignored, 1);
    assert.equal(n.control.night, undefined);
  });
});

describe('control.json a withStrop', () => {
  const dir = mkdtempSync(join(tmpdir(), 'strop-'));
  test('zápis a čtení control.json drží maxParallelSessions', () => {
    const f = join(dir, 'c.json');
    writeControl(f, { measurements: [], paused: false, offset: 3, maxParallelSessions: 5 });
    assert.equal(readControl(f).maxParallelSessions, 5);
    writeControl(f, { ...readControl(f), maxParallelSessions: null });
    assert.equal(readControl(f).maxParallelSessions, null);
  });
  test('poškozený control.json → konfigurace', () => {
    const f = join(dir, 'bad.json');
    writeFileSync(f, '{nejde');
    const w = withStrop(wq, cfg, readControl(f));
    assert.equal(w.limits.maxParallelSessions, DEF);
    assert.equal(w.limits.stropBot, undefined);
  });
  test('control 5 → tick vidí strop 5 (a stropBot); mimo rozsah / nečíslo → konfigurace', () => {
    const w = withStrop(wq, cfg, { maxParallelSessions: 4 });
    assert.equal(w.limits.maxParallelSessions, 4);
    for (const bad of [0, CEIL + 1, 'x', 2.5, null, undefined]) assert.equal(withStrop(wq, cfg, { maxParallelSessions: bad }).limits.maxParallelSessions, DEF);
    assert.equal(wq.limits.maxParallelSessions, DEF, 'původní wq se nemění');
  });
  test('bot nezvedne strop stropu: bez sekce bot platí výchozích 6', () => {
    assert.equal(stropCeiling({}), 6);
    assert.equal(withStrop(wq, {}, { maxParallelSessions: 9 }).limits.maxParallelSessions, DEF);
  });
});
