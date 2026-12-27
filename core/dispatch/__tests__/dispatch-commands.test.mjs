// Ported from <upstream> scripts/ops/__tests__/dispatch-commands.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the wire tag is `dispatch-cmd`, the commands go through processCommands (the general core of the bot),
// the control file is a parameter (no `paths.control`), the defaults come from DISPATCH_DEFAULTS; the test of the bot unit of the Dispatcher loop belongs to #117 (docs/testy-parita-vynechano.json).
// PULPIT-AKCE-3 (#1713): podepsané příkazy z pulpitu (komentáře `dispatch-cmd v1` v issue stavu) → stejné jádro jako bot (applyCommand). Bez sítě.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DISPATCH_DEFAULTS } from '#core/config/dispatch.mjs';
import { applyCommand, processCommands, readControl, writeControl } from '../dispatch-control.mjs';
import {
  commandLine, commandResultLines, commandsStep, commandText, parseCommands, readCommandKey, readCommandsState, signCommand, verifyCommand, MAX_PER_PASS,
} from '../dispatch-commands.mjs';
import { pulpitLines, renderStateBody, tempoLine } from '../state-issue.mjs';

// Testovací vektor formátu (wire tag `dispatch-cmd`; pulpit projektu musí podepisovat stejně).
const VECTOR = { key: 'cmd-test-key-0123456789abcdef0123456789abcdef', id: '00000000-0000-4000-8000-000000000001', cmd: 'cap', value: '2', at: 1764000000000 };
const VECTOR_SIG = 'e5cdb842d04e2aca8cc5eb9ebba8b397767d80b0056e6c53e0461780ca8a801f';

const KEY = VECTOR.key;
const NOW = new Date('2026-11-27T12:00:00Z');
const STROP = { def: 5, ceiling: 6 };
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const cmd = (c, value = '-', o = {}) => ({ id: o.id ?? uuid(), cmd: c, value, at: o.at ?? NOW.getTime() - 60_000 });
const comment = (cmds, key = KEY, extra = '') => ({ body: `${extra}${cmds.map((c) => commandLine(key, c)).join('\n')}`, updated_at: NOW.toISOString() });

function setup(control = { measurements: [], paused: false, offset: 0 }) {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-'));
  const controlFile = join(dir, 'control.json');
  writeControl(controlFile, control);
  const cfg = { commands: { enabled: true, issue: 1210, keyFile: join(dir, 'key'), maxAgeMin: 60 } };
  return { dir, controlFile, cfg, stateFile: join(dir, 'commands-state.json') };
}
const clientOf = (comments, calls = []) => ({ call: async (m, p) => { calls.push([m, p]); return comments; } });
async function run(comments, o = {}) {
  const s = o.setup ?? setup(o.control);
  const r = await commandsStep({ cfg: s.cfg, controlFile: s.controlFile, client: o.client ?? clientOf(comments), now: NOW, strop: STROP, readKey: () => (o.key ?? KEY), onVeto: o.onVeto, onUnveto: o.onUnveto });
  return { ...r, s, control: readControl(s.controlFile), state: readCommandsState(s.stateFile) };
}
// port: the bot path = processCommands over an authorised item (the authorisation itself is the adapter's, the bot test of the notify adapter, bot.test.mjs)
const tg = (text, control = { measurements: [], paused: false, offset: 0 }) =>
  processCommands([{ text }], control, { nextOffset: 2, now: NOW, stav: () => 'STAV', strop: STROP, tempo: { def: 'naplno' } });

describe('formát a podpis', () => {
  test('testovací vektor formátu: pevná sig a řádek (wire tag dispatch-cmd)', () => {
    assert.equal(signCommand(VECTOR.key, VECTOR), VECTOR_SIG);
    assert.equal(commandLine(VECTOR.key, VECTOR), `<!-- dispatch-cmd v1 id=${VECTOR.id} cmd=cap value=2 at=1764000000000 sig=${VECTOR_SIG} -->`);
  });
  test('parse + verify: platný projde; jiný klíč, změněná hodnota nebo cmd neprojdou', () => {
    const [c] = parseCommands(`text okolo\n${commandLine(KEY, VECTOR)}\nkonec`);
    assert.equal(verifyCommand(KEY, c), true);
    assert.equal(verifyCommand(`${KEY}x`, c), false);
    assert.equal(verifyCommand(KEY, { ...c, value: '3' }), false);
    assert.equal(verifyCommand(KEY, { ...c, cmd: 'guard' }), false);
    assert.equal(verifyCommand('', c), false);
  });
  test('komentář bez dispatch-cmd / s cizím tvarem → žádný příkaz', () => {
    assert.deepEqual(parseCommands('Ahoj, /strop 9'), []);
    assert.deepEqual(parseCommands('<!-- dispatch-cmd v1 id=x cmd=cap value=2 at=1 sig=00 -->'), []);
    assert.deepEqual(parseCommands('<!-- dispatch-cmd v2 id=00000000-0000-4000-8000-000000000001 cmd=cap value=2 at=1764000000000 sig=' + VECTOR_SIG + ' -->'), []);
  });
  test('commandText: převod na text příkazu bota', () => {
    assert.equal(commandText('pause', '-'), '/teamwain pauza');
    assert.equal(commandText('start', '-'), '/teamwain start');
    assert.equal(commandText('pause', '1'), null);
    assert.equal(commandText('cap', 'auto'), '/strop');
    assert.equal(commandText('cap', '3'), '/strop 3');
    assert.equal(commandText('guard', 'clear'), '/pojistka');
    assert.equal(commandText('guard', '95'), '/pojistka 95');
    assert.equal(commandText('tempo', 'usporne'), '/tempo usporne');
    assert.equal(commandText('tempo', 'clear'), '/tempo');
    assert.equal(commandText('veto', '1713'), '/veto_1713');
    assert.equal(commandText('unveto', '0'), null);
  });
  test('applyCommand = processCommands (bot) pro všechny příkazy pulpitu', () => {
    const base = { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 };
    for (const text of ['/teamwain pauza', '/teamwain start', '/strop 3', '/strop', '/strop 7', '/pojistka 95', '/pojistka 100', '/pojistka', '/tempo usporne', '/tempo turbo', '/tempo']) {
      const a = applyCommand(text, base, { now: NOW, stav: () => 'STAV', strop: STROP, tempo: { def: 'naplno' } });
      const t = tg(text, base);
      assert.deepEqual({ ...a.control, offset: 2 }, t.control, text);
      assert.deepEqual([a.reply], t.replies, text);
    }
  });
});

describe('commandsStep (jednotka bota)', () => {
  test('platný příkaz → control.json změněn stejně jako bot, výsledek ok', async () => {
    const r = await run([comment([cmd('cap', '2')])]);
    assert.equal(r.control.maxParallelSessions, 2);
    assert.equal(r.control.maxParallelSessions, tg('/strop 2').control.maxParallelSessions);
    assert.equal(r.applied, 1);
    assert.equal(r.state.results.at(-1).ok, true);
    assert.equal(r.state.results.at(-1).reply, tg('/strop 2').replies[0]);
  });
  test('pauza / start / pojistka / tempo projdou jádrem', async () => {
    const r = await run([comment([cmd('pause'), cmd('guard', '95'), cmd('tempo', 'usporne')])]);
    assert.equal(r.control.paused, true);
    assert.equal(r.control.safetyPctOverride.pct, 95);
    assert.equal(r.control.tempo.level, 'usporne');
    assert.equal(r.state.results.length, 3);
  });
  test('jiný klíč / změněné value / at > 1 h / budoucí > 5 min → nic', async () => {
    const good = cmd('cap', '2');
    const changed = comment([good]);
    changed.body = changed.body.replace('value=2', 'value=3');
    for (const c of [
      comment([cmd('cap', '2')], `${KEY}-jiny`),
      changed,
      comment([cmd('cap', '2', { at: NOW.getTime() - 61 * 60_000 })]),
      comment([cmd('cap', '2', { at: NOW.getTime() + 6 * 60_000 })]),
    ]) {
      const r = await run([c], { control: { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 } });
      assert.equal(r.control.maxParallelSessions, 4);
      assert.equal(r.applied, 0);
      assert.equal(r.dropped, 1);
      assert.deepEqual(r.state.results, []);
    }
  });
  test('opakované id (i v dalším průchodu) → provede se jen jednou', async () => {
    const s = setup();
    const c = cmd('cap', '2');
    const r1 = await run([comment([c]), comment([c])], { setup: s });
    assert.equal(r1.applied, 1);
    assert.equal(r1.dropped, 1);
    writeControl(s.controlFile, { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 });
    const r2 = await run([comment([c])], { setup: s });
    assert.equal(r2.applied, 0);
    assert.equal(r2.control.maxParallelSessions, 4);
  });
  test('guard 100, cap nad strop, tempo turbo → odmítnuto stejnou odpovědí jako bot', async () => {
    const r = await run([comment([cmd('guard', '100'), cmd('cap', '7'), cmd('tempo', 'turbo')])], { control: { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 } });
    assert.equal(r.control.maxParallelSessions, 4);
    assert.equal(r.control.safetyPctOverride, null);
    assert.equal(r.control.tempo, null);
    assert.deepEqual(r.state.results.map((x) => x.ok), [false, false, false]);
    assert.deepEqual(r.state.results.map((x) => x.reply), ['/pojistka 100', '/strop 7', '/tempo turbo'].map((t) => tg(t).replies[0]));
  });
  test('chybí klíč → nic se nečte ani nemění + řádek journalu', async () => {
    const calls = [];
    const r = await run([comment([cmd('cap', '2')])], { key: '', client: clientOf([], calls) });
    assert.equal(calls.length, 0);
    assert.equal(r.control.maxParallelSessions ?? null, null);
    assert.match(r.lines[0], /klíč příkazů chybí/);
    assert.equal(existsSync(r.s.stateFile), false);
  });
  test('readCommandKey: chybí / špatný režim / krátký → prázdný (fail closed)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmd-key-'));
    assert.equal(readCommandKey(join(dir, 'nic')), '');
    // POUCENI(#2160): umask 077 (pool runnerů) by z mode 0o644 udělal 0600
    writeFileSync(join(dir, 'k644'), KEY); chmodSync(join(dir, 'k644'), 0o644);
    assert.equal(readCommandKey(join(dir, 'k644')), '');
    writeFileSync(join(dir, 'kshort'), 'kratky', { mode: 0o600 });
    assert.equal(readCommandKey(join(dir, 'kshort')), '');
    writeFileSync(join(dir, 'k600'), `${KEY}\n`, { mode: 0o600 });
    assert.equal(readCommandKey(join(dir, 'k600')), KEY);
  });
  test('selže čtení GitHubu → control.json beze změny, řádek journalu', async () => {
    const client = { call: async () => { const e = new Error('boom'); e.status = 502; throw e; } };
    const r = await run([], { client, control: { measurements: [], paused: false, offset: 0, maxParallelSessions: 4 } });
    assert.equal(r.control.maxParallelSessions, 4);
    assert.match(r.lines[0], /selhalo \(HTTP 502\)/);
  });
  test('komentář bez dispatch-cmd ignorován, vypnuto = žádné volání', async () => {
    const r = await run([{ body: '/strop 2 prosím', updated_at: NOW.toISOString() }]);
    assert.equal(r.applied + r.dropped, 0);
    assert.deepEqual(r.lines, []);
    const s = setup();
    s.cfg.commands.enabled = false;
    const calls = [];
    const off = await run([comment([cmd('cap', '2')])], { setup: s, client: clientOf([], calls) });
    assert.equal(calls.length, 0);
    assert.equal(off.control.maxParallelSessions ?? null, null);
  });
  test('čte jen nové komentáře (since nejvýš okno maxAgeMin), nejvýš 20 příkazů za průchod', async () => {
    const calls = [];
    const many = Array.from({ length: MAX_PER_PASS + 5 }, () => comment([cmd('pause')]));
    const r = await run(many, { client: clientOf(many, calls) });
    assert.equal(r.applied, MAX_PER_PASS);
    assert.match(calls[0][1], /^\/issues\/1210\/comments\?since=2026-11-27T11%3A00%3A00\.000Z&per_page=100$/);
  });
  test('komentář nad strop průchodu se zahodí a since se posune (kanál nestojí, recenze #1846 bod 2)', async () => {
    const big = { ...comment(Array.from({ length: MAX_PER_PASS + 1 }, () => cmd('pause'))), updated_at: '2026-11-27T11:30:00.000Z' };
    const r = await run([big, { ...comment([cmd('cap', '2')]), updated_at: '2026-11-27T11:31:00.000Z' }]);
    assert.equal(r.applied, 1);
    assert.equal(r.dropped, MAX_PER_PASS + 1);
    assert.equal(r.control.paused, false);
    assert.equal(r.state.since, '2026-11-27T11:31:00.000Z');
  });
  test('stav příkazů se bez změny nepřepisuje (recenze #1846 bod 3)', async () => {
    const r = await run([]);
    assert.equal(existsSync(r.s.stateFile), false);
    const once = await run([comment([cmd('start')])]);
    writeFileSync(once.s.stateFile, readFileSync(once.s.stateFile, 'utf8') + ' ');
    await run([], { setup: once.s });
    assert.match(readFileSync(once.s.stateFile, 'utf8'), / $/);
  });
  test('veto / unveto stejnou cestou jako bot (onVeto / onUnveto); bez zapisovače ⚠️ = odmítnuto', async () => {
    const seen = [];
    const r = await run([comment([cmd('veto', '1713'), cmd('unveto', '1712')])], { onVeto: async (n) => { seen.push(['veto', n]); return `🛑 Veto #${n} zapsáno`; }, onUnveto: async (n) => { seen.push(['unveto', n]); return `↩️ Veto #${n} zrušeno`; } });
    assert.deepEqual(seen, [['veto', 1713], ['unveto', 1712]]);
    assert.deepEqual(r.state.results.map((x) => x.ok), [true, true]);
    const bare = await run([comment([cmd('veto', '5')])]);
    assert.equal(bare.state.results[0].ok, false);
    assert.match(bare.state.results[0].reply, /NEZAPSÁNO/);
  });
});

describe('výsledek do #1210', () => {
  test('commandResultLines: posledních 5, nejnovější první, jen pole formátu', () => {
    const results = Array.from({ length: 7 }, (_, i) => ({ id: uuid(), cmd: 'cap', value: String(i + 1), ok: i % 2 === 0, reply: `odp ${i}\ndruhý` }));
    const lines = commandResultLines({ results });
    assert.equal(lines.length, 5);
    assert.match(lines[0], /^Příkaz z pulpitu: [0-9a-f]{8} · cap 7 · ok · odp 6 druhý$/);
    assert.match(lines[1], / · odmítnuto · /);
  });
  test('pulpitLines + renderStateBody: tempo a výsledky pod řádkem Řízení', () => {
    const cfg = { adaptive: { defaultTempo: 'naplno' }, tokenWatch: { weekReset: { timezone: 'Europe/Prague' } } };
    assert.equal(tempoLine({ control: {}, cfg, now: NOW }), 'Tempo Teamwain: naplno (konfigurace)');
    assert.match(tempoLine({ control: { tempo: { level: 'usporne', until: '2026-11-30T21:00:00Z' } }, cfg, now: NOW }), /^Tempo Teamwain: usporne \(ručně, do .+\)$/);
    assert.equal(tempoLine({ control: { tempo: { level: 'usporne', until: '2026-11-01T00:00:00Z' } }, cfg, now: NOW }), 'Tempo Teamwain: naplno (konfigurace)');
    const commands = { results: [{ id: VECTOR.id, cmd: 'cap', value: '2', ok: true, reply: 'Strop souběhu: 2 (dřív 5)' }] };
    const lines = pulpitLines({ control: {}, cfg, now: NOW, commands });
    const body = renderStateBody({ stav: 'Teamwain: běží\nDalší', tokens: '', stage: '🟢', factoryState: {}, now: NOW, control: 'Řízení: pauza ne', pulpit: lines });
    const block = body.split('```')[1].split('\n');
    const i = block.indexOf('Řízení: pauza ne');
    assert.deepEqual(block.slice(i + 1, i + 3), ['Tempo Teamwain: naplno (konfigurace)', 'Příkaz z pulpitu: 00000000 · cap 2 · ok · Strop souběhu: 2 (dřív 5)']);
  });
  test('dispatch data › commands: výchozí vypnuto, bez čísla issue a klíče (fail closed); okno 60 min (#1713)', () => {
    const c = DISPATCH_DEFAULTS.commands;
    assert.deepEqual({ enabled: c.enabled, issue: c.issue, keyFile: c.keyFile, maxAgeMin: c.maxAgeMin }, { enabled: false, issue: null, keyFile: null, maxAgeMin: 60 });
    assert.equal(DISPATCH_DEFAULTS.stateIssue.number, null);
  });
  test('commands-state.json se ukládá a čte zpět; nečitelný = prázdný', async () => {
    const r = await run([comment([cmd('start')])]);
    assert.equal(JSON.parse(readFileSync(r.s.stateFile, 'utf8')).results.length, 1);
    writeFileSync(r.s.stateFile, '{rozbité');
    assert.deepEqual(readCommandsState(r.s.stateFile), { since: null, seen: {}, results: [] });
  });
});
