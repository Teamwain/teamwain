// Ported from <upstream> scripts/ops/__tests__/limit-ask.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the question goes through the notify channel (fake `notify`), the answer through processCommands over
// authorised items; the sender checks (a foreign `from.id`, a group) are the adapter's and live in the bot test of the notify adapter, bot.test.mjs (same test names).
// SAMOCHOD-7 (#983): bot se sám ptá na týdenní limit; odpověď číslem jen na otevřenou otázku od povoleného uživatele. Bez sítě (falešný kanál notify).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dueWindow, askStep, ASK_TEXT } from '../limit-ask.mjs';
import { processCommands, readControl, writeControl } from '../dispatch-control.mjs';

const tw = { workWeek: { days: [1, 2, 3, 4, 5], timezone: 'Europe/Prague' }, askAfterH: 4, askAt: ['09:00', '13:00', '17:00'] };
// Úterý 10. 11. 2026 (zimní čas, UTC+1): 09:10 Praha = 08:10 UTC.
const TUE_9 = new Date('2026-11-10T08:10:00Z');
const SAT_9 = new Date('2026-11-14T08:10:00Z');
const hAgo = (now, h) => new Date(now.getTime() - h * 3_600_000).toISOString();
const ctl = (now, h, extra = {}) => ({ measurements: h === null ? [] : [{ ts: hAgo(now, h), pct: 10 }], paused: false, offset: 0, ...extra });

describe('dueWindow — kdy se ptát', () => {
  test('pracovní den, v okně, měření starší než askAfterH → okno', () => {
    assert.equal(dueWindow({ now: TUE_9, control: ctl(TUE_9, 5), tw }), '2026-11-10@09:00');
    assert.equal(dueWindow({ now: TUE_9, control: ctl(TUE_9, null), tw }), '2026-11-10@09:00');
  });
  test('čerstvé měření (3 h), mimo okno (10:00), víkend → nic', () => {
    assert.equal(dueWindow({ now: TUE_9, control: ctl(TUE_9, 3), tw }), null);
    const t10 = new Date('2026-11-10T09:40:00Z'); // 10:40 Praha
    assert.equal(dueWindow({ now: t10, control: ctl(t10, 9), tw }), null);
    assert.equal(dueWindow({ now: SAT_9, control: ctl(SAT_9, 9), tw }), null);
  });
  test('ve stejném okně podruhé ne; v dalším okně ano', () => {
    assert.equal(dueWindow({ now: TUE_9, control: ctl(TUE_9, 9, { askWindow: '2026-11-10@09:00' }), tw }), null);
    const t13 = new Date('2026-11-10T12:00:00Z');
    assert.equal(dueWindow({ now: t13, control: ctl(t13, 9, { askWindow: '2026-11-10@09:00' }), tw }), '2026-11-10@13:00');
  });
  test('nečitelný control / chybějící workWeek → nic (fail closed)', () => {
    assert.equal(dueWindow({ now: TUE_9, control: { corrupt: true, paused: true, measurements: [] }, tw }), null);
    assert.equal(dueWindow({ now: TUE_9, control: ctl(TUE_9, 9), tw: { askAt: tw.askAt } }), null);
  });
});

describe('askStep — odeslání a zápis', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ask-'));
  const file = join(dir, 'control.json');
  const SECRET = ['123456789', 'AAH-SYNTHETICtokenFORtests_xyz'].join(':');
  // fake notify channel (notify-channel.mjs): records the texts, the id of the message comes back as `ref` (a string), as the adapter returns it
  const mkNotify = (calls, fail = null) => ({ ok: true, send: async (text, opts) => { calls.push({ text, opts }); if (fail) throw fail; return { sent: true, ref: '777' }; } });
  test('pošle otázku jen kanálem notify a uloží askedAt / askId / askWindow; podruhé ne', async () => {
    writeControl(file, ctl(TUE_9, 9, { offset: 5 }));
    const calls = [];
    const r = await askStep({ notify: mkNotify(calls), controlFile: file, now: TUE_9, tw });
    assert.equal(r.asked, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].text, ASK_TEXT);
    assert.equal(calls[0].opts.silent, false);
    const c = readControl(file);
    assert.deepEqual([c.askId, c.askWindow, c.askedAt, c.offset], [777, '2026-11-10@09:00', TUE_9.toISOString(), 5]);
    assert.equal((await askStep({ notify: mkNotify(calls), controlFile: file, now: TUE_9, tw })).asked, false);
    assert.equal(calls.length, 1);
  });
  test('nečitelný control.json → nic se neposílá', async () => {
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{nope');
    const calls = [];
    assert.equal((await askStep({ notify: mkNotify(calls), controlFile: bad, now: TUE_9, tw })).asked, false);
    assert.equal(calls.length, 0);
    assert.equal(readFileSync(bad, 'utf8'), '{nope');
  });
  test('chyba kanálu notify → řádek, bez výjimky a bez zápisu okna', async () => {
    const f2 = join(dir, 'c2.json');
    writeControl(f2, ctl(TUE_9, 9));
    const r = await askStep({ notify: mkNotify([], new Error('boom')), controlFile: f2, now: TUE_9, tw });
    assert.equal(r.asked, false);
    assert.equal(readControl(f2).askWindow, null);
  });
  test('kanál nedoručil / chybí kanál → nic se nezapíše (otázka bez id by nešla spárovat s odpovědí)', async () => {
    const f3 = join(dir, 'c3.json');
    writeControl(f3, ctl(TUE_9, 9));
    assert.equal((await askStep({ notify: { ok: true, send: async () => ({ sent: false, error: 'HTTP 401' }) }, controlFile: f3, now: TUE_9, tw })).asked, false);
    assert.equal((await askStep({ notify: { ok: false }, controlFile: f3, now: TUE_9, tw })).asked, false);
    assert.equal(readControl(f3).askWindow, null);
  });
});

describe('processUpdates — odpověď číslem', () => { // port: processCommands over the items of authorised senders
  const now = new Date(TUE_9.getTime() + 10 * 60_000);
  const open = { measurements: [], paused: false, offset: 0, askedAt: TUE_9.toISOString(), askId: 777, askWindow: '2026-11-10@09:00' };
  // item of an authorised sender as the adapter hands it over: { text, replyTo, date }; `reply_to_message` of the update = `replyTo`
  const upd = (text, o = {}) => [{ text, date: Math.floor(now.getTime() / 1000), replyTo: o.reply_to_message?.message_id ?? null, ...(o.date !== undefined ? { date: o.date } : {}) }];
  const run = (items, control = open) => processCommands(items, control, { now, stav: () => 'stav' });
  test('číslo po otázce = měření + 📏 Uloženo, otázka se uzavře', () => {
    const r = run(upd('16'));
    assert.deepEqual(r.control.measurements.map((x) => x.pct), [16]);
    assert.ok(r.replies[0].startsWith('📏 Uloženo: 16 %'));
    assert.equal(r.control.askedAt, null);
    assert.equal(run(upd('17'), r.control).control.measurements.length, 1, 'po uzavření se další číslo zahodí');
  });
  test('odpověď na otázku (reply_to_message) projde; reply na jinou zprávu ne', () => {
    assert.equal(run(upd('20', { reply_to_message: { message_id: 777 } })).control.measurements.length, 1);
    assert.equal(run(upd('20', { reply_to_message: { message_id: 1 } })).control.measurements.length, 0);
  });
  test('číslo bez otázky = zahozeno', () => {
    const r = run(upd('16'), { measurements: [], paused: false, offset: 0 });
    assert.equal(r.control.measurements.length, 0);
    assert.equal(r.ignored, 1);
  });
  // parity: cizí from.id a skupina = zahozeno
  test('po 3 h od otázky = zahozeno', () => {
    const late = { ...open, askedAt: new Date(now.getTime() - 3 * 3_600_000).toISOString() };
    assert.equal(run(upd('16'), late).control.measurements.length, 0);
  });
  test('zpráva odeslaná před otázkou = zahozeno', () => {
    assert.equal(run(upd('16', { date: Math.floor(TUE_9.getTime() / 1000) - 600 })).control.measurements.length, 0);
  });
  test('101, -1, 1.5, 050, text = zahozeno; /limit NN dál funguje i bez otázky', () => {
    for (const t of ['101', '-1', '1.5', '050', '16 %', 'ahoj']) assert.equal(run(upd(t)).control.measurements.length, 0, t);
    assert.equal(run(upd('/limit 16'), { measurements: [], paused: false, offset: 0 }).control.measurements.length, 1);
  });
  test('writeControl zachová pole otázky', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ask-')), 'c.json');
    writeControl(f, open);
    const c = readControl(f);
    assert.deepEqual([c.askedAt, c.askId, c.askWindow], [open.askedAt, 777, open.askWindow]);
  });
});
