// Ported from <upstream> scripts/ops/__tests__/unveto.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the commands go through the notify channel (`pollStep` with a fake `notify`; the sender check is the adapter's,
// the bot test of the notify adapter, bot.test.mjs), the log entry is written `by: 'owner-bot'` (data-free name). Rest 1:1. No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseUnvetoCommand } from '../veto-bot.mjs';
import { processCommands } from '../dispatch-control.mjs';
import { pollStep } from '../dispatch-poll.mjs';
import { botUnveto, pendingVetoes, readVetoLog, vetoedPrs } from '../dispatch-veto-log.mjs';

const NOW = new Date('2026-11-12T10:00:00Z');
const msg = (id, text) => ({ id, text, date: 1 }); // item of an authorised sender (the adapter dropped the others)
const logFile = (lines) => { const f = join(mkdtempSync(join(tmpdir(), 'unveto-')), 'veto.jsonl'); writeFileSync(f, lines.length ? `${lines.join('\n')}\n` : ''); return f; };
const veto = (pr, extra = {}) => JSON.stringify({ ts: NOW.toISOString(), since: NOW.toISOString(), pr, written: [], unwritten: [], ...extra });
const unveto = (pr) => JSON.stringify({ ts: NOW.toISOString(), pr, unveto: true, by: 'owner-bot' });
const vetoed = (lines) => vetoedPrs(readVetoLog(logFile(lines)));

describe('parseUnvetoCommand', () => {
  test('platné tvary', () => {
    assert.equal(parseUnvetoCommand('/unveto_42'), 42);
    assert.equal(parseUnvetoCommand('/unveto 42'), 42);
    assert.equal(parseUnvetoCommand('/unveto_42@some_bot'), 42);
  });
  test('neplatné → null', () => {
    for (const t of ['/unveto_0', '/unveto_42 extra', '/unveto', '/unveto_', '/unveto_-1', '/unveto_42x', '/veto_42', ' /unveto_1', null, 5]) assert.equal(parseUnvetoCommand(t), null, String(t));
  });
});

describe('processUpdates', () => {
  const run = (items) => processCommands(items, { measurements: [], paused: false, offset: 0 }, { now: NOW, stav: () => '' });
  test('autorizovaný odesílatel → unvetoes, veto neovlivněno', () => {
    const r = run([msg(1, '/unveto_42'), msg(2, '/unveto 42'), msg(3, '/veto_5'), msg(4, '/unveto_9')]);
    assert.deepEqual(r.unvetoes, [42, 9]);
    assert.deepEqual(r.vetoes, [5]);
  });
  test('cizí from.id → ignorováno', () => {
    // the adapter drops a foreign sender and counts it in `ignored`; the core only passes the number on (the bot test of the notify adapter, bot.test.mjs, same name)
    const r = processCommands([], { measurements: [], paused: false, offset: 0 }, { now: NOW, stav: () => '', ignored: 1 });
    assert.deepEqual(r.unvetoes, []);
    assert.equal(r.ignored, 1);
  });
  test('skupinový chat → ignorováno', () => {
    // a group chat never becomes an item (adapter); a command-looking text without an item is nothing
    assert.deepEqual(processCommands([], { measurements: [], paused: false, offset: 0 }, { now: NOW, stav: () => '' }).unvetoes, []);
  });
});

describe('vetoedPrs — pořadí záznamů', () => {
  test('veto → unveto → odblokováno', () => assert.equal(vetoed([veto(5), unveto(5)]).has(5), false));
  test('unveto → veto → blok', () => assert.equal(vetoed([unveto(5), veto(5)]).has(5), true));
  test('unveto jen jednoho PR', () => { const s = vetoed([veto(5), veto(6), unveto(5)]); assert.equal(s.has(5), false); assert.equal(s.has(6), true); });
  test('poškozený řádek bez čísla mezi záznamy → blok všeho', () => {
    const s = vetoed([veto(5), '{"ts":"2026', unveto(5)]);
    assert.equal(s.all, true); assert.equal(s.has(5), true); assert.equal(s.has(999), true);
  });
  test('poškozený řádek s číslem PR za unveto → znovu vetované', () => assert.equal(vetoed([veto(5), unveto(5), '{"pr": 5, "ts":"2026']).has(5), true));
  test('platné unveto za poškozeným řádkem s číslem → odblokováno', () => assert.equal(vetoed([veto(5), '{"pr": 5, "ts":"2026', unveto(5)]).has(5), false));
  test('oříznutý řádek unveto (s číslem) se nepočítá jako odveto', () => assert.equal(vetoed([veto(5), '{"ts":"x","pr":5,"unveto":tr']).has(5), true));
});

describe('pendingVetoes', () => {
  test('po unveto se nezapsané SHA neopakují', () => {
    const sha = 'a'.repeat(40);
    const lines = [veto(5, { unwritten: [sha] })];
    assert.equal(pendingVetoes(readVetoLog(logFile(lines)), NOW).length, 1);
    assert.equal(pendingVetoes(readVetoLog(logFile([...lines, unveto(5)])), NOW).length, 0);
  });
});

describe('botUnveto', () => {
  test('PR s vetem → append řádku, nic se nemaže', () => {
    const f = logFile([veto(5)]);
    const before = readFileSync(f, 'utf8');
    const reply = botUnveto({ n: 5, now: NOW, vetoLog: f });
    assert.match(reply, /^↩️ Veto #5 zrušeno — Dispečer vydá kód Recenzenta B až pro novou hlavu\. Staré SHA zůstávají zablokované\./);
    const after = readFileSync(f, 'utf8');
    assert.ok(after.startsWith(before));
    assert.deepEqual(JSON.parse(after.slice(before.length)), { ts: NOW.toISOString(), pr: 5, unveto: true, by: 'owner-bot' });
    assert.equal(vetoedPrs(readVetoLog(f)).has(5), false);
  });
  test('PR bez veta → ℹ️ a žádný zápis', () => {
    const f = logFile([veto(6)]);
    const before = readFileSync(f, 'utf8');
    assert.equal(botUnveto({ n: 5, now: NOW, vetoLog: f }), 'ℹ️ #5 nemá veto');
    assert.equal(readFileSync(f, 'utf8'), before);
  });
  test('druhé unveto téhož PR → ℹ️', () => {
    const f = logFile([veto(5), unveto(5)]);
    assert.equal(botUnveto({ n: 5, now: NOW, vetoLog: f }), 'ℹ️ #5 nemá veto');
  });
  test('chybějící soubor → ℹ️', () => assert.equal(botUnveto({ n: 5, now: NOW, vetoLog: join(tmpdir(), 'neexistuje-unveto', 'x.jsonl') }), 'ℹ️ #5 nemá veto'));
  test('selhání zápisu → ⚠️', () => {
    const f = logFile([veto(5)]);
    assert.match(botUnveto({ n: 5, now: NOW, vetoLog: f, append: () => { throw new Error('disk'); } }), /^⚠️ Veto #5 NEZRUŠENO/);
  });
  test('nečitelný řádek bez čísla: unveto zapíše, ale blok všeho zůstává a odpověď to řekne', () => {
    const f = logFile([veto(5), '{"ts":"2026']);
    assert.match(botUnveto({ n: 5, now: NOW, vetoLog: f }), /blokuje kódy všech PR/);
    assert.equal(vetoedPrs(readVetoLog(f)).all, true);
  });
});

describe('pollOnce — unveto bez zápisu na GitHub', () => {
  const setup = (items) => {
    const sent = [];
    const notify = { ok: true, send: async (text) => { sent.push(text); return { sent: true }; }, poll: async () => ({ ok: true, items, ignored: 0, nextOffset: 2 }), redact: (x) => x };
    const control = join(mkdtempSync(join(tmpdir(), 'unveto-c-')), 'control.json');
    return { sent, notify, control };
  };
  const poll = (s, extra = {}) => pollStep({ notify: s.notify, controlFile: s.control, now: NOW, stav: () => '', ...extra });
  test('autorizovaný /unveto_N → onUnveto, odpověď v chatu, žádné GitHub volání', async () => {
    const f = logFile([veto(5)]);
    const s = setup([msg(1, '/unveto_5')]);
    await poll(s, { onUnveto: (n) => botUnveto({ n, now: NOW, vetoLog: f }) });
    assert.match(s.sent[0], /^↩️ Veto #5 zrušeno/);
    assert.equal(vetoedPrs(readVetoLog(f)).has(5), false);
  });
  test('cizí from.id → žádný zápis ani odpověď', async () => {
    const f = logFile([veto(5)]);
    const s = setup([]); // dropped by the adapter
    let called = false;
    await poll(s, { onUnveto: () => { called = true; return 'x'; } });
    assert.equal(called, false);
    assert.deepEqual(s.sent, []);
    assert.equal(vetoedPrs(readVetoLog(f)).has(5), true);
  });
  test('bez zapisovače → ⚠️ NEZRUŠENO (veto zůstává)', async () => {
    const s = setup([msg(1, '/unveto_5')]);
    await poll(s);
    assert.match(s.sent[0], /^⚠️ Veto #5 NEZRUŠENO/);
  });
});
