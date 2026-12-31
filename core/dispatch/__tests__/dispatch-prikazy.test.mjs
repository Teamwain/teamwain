// Ported from <upstream> scripts/ops/__tests__/dispatch-prikazy.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the commands run over the core (`processCommands`) through bot-helpers.mjs (the sender check is the adapter's,
// the bot test of the notify adapter, bot.test.mjs), the data of the project (limits, ceiling, token-watch) come from the sample project. Only the command half is here: the pulpit copy and the ring policy of the chat service are the transport of #117 (docs/testy-parita-vynechano.json). Rest 1:1. No network.
// TG-PRIKAZY-1 (#1673): příkazy bota bez ohledu na velikost písmen a odpověď na neznámý příkaz. Bez sítě, pevné hodiny.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadDispatch } from './work-helpers.mjs';
import { normalizeCommand } from '../dispatch-control.mjs';
import { ME, msg, processUpdates } from './bot-helpers.mjs';

const tw = { ...loadDispatch().tokenWatch, mode: 'owner' };
const NOW = new Date('2026-11-23T08:00:00Z');
const base = { measurements: [], paused: false, offset: 0 };
const run = (text, o = {}) => processUpdates([msg(text, o)], base, { allowedId: ME, now: NOW, stav: () => 'STAV', pojistka: tw });

describe('normalizace názvu příkazu', () => {
  test('/Pojistka 99 → override 99', () => assert.equal(run('/Pojistka 99').control.safetyPctOverride.pct, 99));
  test('/POJISTKA 95', () => assert.equal(run('/POJISTKA 95').control.safetyPctOverride.pct, 95));
  test('/pojistka@SomeBot 90', () => assert.equal(run('/pojistka@SomeBot 90').control.safetyPctOverride.pct, 90));
  test('/pojistka  99 (2 mezery)', () => assert.equal(run('/pojistka  99').control.safetyPctOverride.pct, 99));
  test('/Limit 40', () => assert.equal(run('/Limit 40').control.measurements[0].pct, 40));
  test('/Teamwain stav', () => assert.deepEqual(run('/Teamwain stav').replies, ['STAV']));
  test('/Veto_12@Bot → veto 12, /UNVETO_5 → unveto 5', () => {
    assert.deepEqual(run('/Veto_12@Bot').vetoes, [12]);
    assert.deepEqual(run('/UNVETO_5').unvetoes, [5]);
  });
  test('argumenty se nenormalizují', () => {
    assert.equal(normalizeCommand('/Strop ABC@X'), '/strop ABC@X');
    assert.equal(normalizeCommand('hello /Foo'), 'hello /Foo');
  });
});

describe('neznámý příkaz a hranice', () => {
  test('/foo → ❓ odpověď', () => assert.match(run('/foo').replies[0], /^❓ Neznámý příkaz „\/foo“\. Znám: .*\/pojistka N/));
  test('/Pojistka 100 → rozsah, nic se neuloží', () => {
    const r = run('/Pojistka 100');
    assert.match(r.replies[0], /80–99/);
    assert.equal(r.control.safetyPctOverride ?? null, null);
  });
  test('neautorizovaný /Pojistka 99 → nic', () => {
    for (const o of [{ from: 7 }, { type: 'group' }]) {
      const r = run('/Pojistka 99', o);
      assert.equal(r.replies.length, 0);
      assert.equal(r.control.safetyPctOverride ?? null, null);
    }
    assert.equal(run('/foo', { from: 7 }).replies.length, 0);
  });
  test('holý text bez / → ignorován beze odpovědi', () => {
    const r = run('ahoj');
    assert.equal(r.replies.length, 0);
    assert.equal(r.ignored, 1);
  });
  test('❓ ukáže max 20 znaků a bez řídicích znaků', () => {
    const r = run(`/x${'a'.repeat(50)}\u0007\n`);
    assert.match(r.replies[0], /^❓ Neznámý příkaz „.{20}“\./);
    assert.doesNotMatch(r.replies[0], /[\u0000-\u0009\u000b-\u001f]/);
  });
});
