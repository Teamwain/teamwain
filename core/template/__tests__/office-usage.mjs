// T134 (#1290): which apps are really used. Never who opened them, no number and no day where fewer than five may enter, "not known" is said, nothing stops by itself. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, APP2, DESK_APP, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';
import { change, page, withDesk } from './office-base.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, GATE = 'https://gate.example';
const load = (w, file) => import(`file://${join(w.starters, 'web-internal-people/src', file)}`);
const mail = (i) => `p${i}@acme.example`, crew = (n) => Array.from({ length: n }, (_, i) => mail(i + 1));
const settle = (w) => Promise.allSettled(w.behind);
/** One click of a person in an app, as the lock of the app asks the gate. */
const visit = async (w, email, aud = APP) => { w.appEnv.ACCESS_AUD = aud; const { status } = await w.openApp(await SIGNERS.ours.sign(w.appClaims({ email, aud: [aud] }))); await settle(w); return status; };
const each = async (w, list, aud) => { for (const email of list) assert.equal(await visit(w, email, aud), 200, email); };
const rowsOf = (w, table = 'usage') => w.db.rows(`SELECT * FROM ${table} ORDER BY ${table === 'usage' ? '1, 2' : 1}`);
const only = (w, aud, n) => w.db.sqlite.prepare('DELETE FROM grants WHERE aud = ? AND email NOT IN (SELECT email FROM grants WHERE aud = ? ORDER BY email DESC LIMIT ?)').run(aud, aud, n);
/** Six more people, both apps for everybody, counting on. */
const start = async (w, n = 6) => {
  await w.seed(); w.coreEnv.GATE_URL = GATE;
  for (const email of crew(n)) { w.db.sqlite.prepare("INSERT INTO people (email, role, added_at) VALUES (?, 'user', 'x')").run(email); for (const aud of [APP, APP2]) w.db.sqlite.prepare('INSERT INTO grants (aud, email) VALUES (?, ?)').run(aud, email); }
  assert.equal((await change(w, '/usage', { action: 'usage', on: 'yes' })).status, 303);
};
const today = async (w, back = 0) => (await load(w, 'usage.mjs')).dayOf(w.clock - back * DAY);
/** What happened before: `days` = how many days ago the app was opened -> how many times. */
const past = async (w, aud, days) => { for (const [ago, opens] of days) w.db.sqlite.prepare('INSERT INTO usage (day, aud, opens) VALUES (?, ?, ?)').run(await today(w, ago), aud, opens); };
/** The gate left its sign on every day but these. */
const signs = async (w, missing = []) => { w.db.sqlite.exec('DELETE FROM usage_alive'); for (let n = 0; n <= 40; n += 1) if (!missing.includes(n)) w.db.sqlite.prepare('INSERT INTO usage_alive VALUES (?)').run(await today(w, n)); };
/** Counting has been on for so many days without a gap and the apps are here for so many. */
const since = async (w, counted, ages = {}) => {
  await signs(w); w.db.sqlite.prepare("UPDATE settings SET value = ? WHERE key = 'usage'").run(JSON.stringify({ on: true, since: await today(w, counted) }));
  for (const [aud, days] of Object.entries({ [APP]: 200, [APP2]: 200, ...ages })) w.db.sqlite.prepare('UPDATE app_since SET at = ? WHERE aud = ?').run(new Date(w.clock - days * DAY).toISOString(), aud);
};
const about = async (w, name) => new RegExp(`<strong>${name}</strong><span>([^<]*)</span></div></a>`).exec((await page(w, '/usage')).text)?.[1];
const offered = async (w) => [...(await page(w, '/usage')).text.matchAll(/name="aud" value="([a-f0-9]{64})"><input type="hidden" name="state" value="stopped"/g)].map((m) => m[1]);
const report = async (w) => { const res = await w.admin({ action: 'usage-file' }, { path: '/usage', headers: { 'Accept-Language': 'en' } }); assert.match(res.headers.get('Content-Disposition') ?? '', /attachment/); return res.text(); };
const UNKNOWN = 'Not known yet whether it is used';
/** Everything a copy of the database would hold now. */
const wholeDatabase = (w) => JSON.stringify(w.db.rows("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map(({ name }) => [name, w.db.rows(`SELECT * FROM "${name}"`)]));

export const USAGE_SCENARIOS = {
  'usage: off until an administrator switches it on, and off again': async (w) => {
    await w.seed(); await visit(w, JANA); await w.jobs(w.clock);
    const stored = () => ['usage', 'usage_months', 'usage_alive'].map((t) => rowsOf(w, t).length); assert.deepEqual(stored(), [0, 0, 0]);
    assert.match((await page(w, '/usage')).text, /Counting is off.*Tell the people in the company first/); assert.ok(!(await page(w)).text.includes('Not known yet whether'));
    assert.equal((await change(w, '/usage', { action: 'usage', on: 'yes' }, { email: JANA })).status, 403); assert.equal((await change(w, '/usage', { action: 'usage', on: 'maybe' })).status, 400);
    await change(w, '/usage', { action: 'usage', on: 'yes' }); w.clock += 31 * MIN; await visit(w, JANA); assert.deepEqual(stored(), [0, 1, 0]);
    await change(w, '/usage', { action: 'usage', on: 'no' }); w.db.sqlite.exec('DELETE FROM usage_months'); w.clock += 31 * MIN; await visit(w, JANA); assert.deepEqual(stored(), [0, 0, 0], 'nothing more');
  },
  'usage: openings of a day are counted, a click after a click is the same opening': async (w) => {
    await start(w); const day = await today(w);
    await each(w, crew(6)); await each(w, crew(6)); assert.deepEqual(rowsOf(w), [{ day, aud: APP, opens: 6 }]);
    w.clock += 31 * MIN; await visit(w, mail(1)); await each(w, crew(5), APP2); assert.equal(await visit(w, 'nobody@else.example'), 403);
    assert.deepEqual(rowsOf(w), [{ day, aud: APP, opens: 7 }, { day, aud: APP2, opens: 5 }]); assert.equal(await about(w, 'Faktury'), 'Opened about 7× in 7 days');
    const { dayOf } = await load(w, 'usage.mjs'); while (dayOf(w.clock + 20 * MIN) === day) w.clock += 20 * MIN;
    await visit(w, mail(2)); w.clock += 20 * MIN; await visit(w, mail(2)); assert.equal(rowsOf(w).filter((r) => r.day > day)[0]?.opens, 1, 'a new day counts anew, also for somebody who never left');
  },
  'usage: whoever opened an app, the database is the same; nothing put into it finds out more': async (w) => {
    await start(w); w.db.sqlite.prepare('INSERT INTO grants (aud, email) VALUES (?, ?)').run(APP, OWNER); await visit(w, OWNER, APP); w.db.sqlite.exec('DELETE FROM usage'); w.clock += 31 * MIN;
    const after = async (email, aud) => { w.db.sqlite.exec('DELETE FROM usage; DELETE FROM usage_months'); assert.equal(await visit(w, email, aud), 200); return wholeDatabase(w); };
    const first = await after(mail(1), APP); assert.ok(rowsOf(w).length === 1); for (const email of [mail(2), mail(6), JANA, OWNER]) assert.equal(await after(email, APP), first, `${email} looks like anybody else`);
    only(w, APP2, 4); const small = await after(mail(5), APP2); assert.equal(await after(mail(6), APP2), small, 'the same for an app of a few');
    const columns = (t) => w.db.rows(`SELECT name FROM pragma_table_info('${t}')`).map((c) => c.name); assert.deepEqual(['usage', 'usage_months', 'usage_alive', 'app_since'].map(columns), [['day', 'aud', 'opens'], ['aud', 'month'], ['day'], ['aud', 'at']], 'no person, no mark, no key');
    // The attack of the review: an old day, a mark of somebody, invented marks around it and a changed public key. There is nothing to put them into and nothing that would count them.
    for (const table of ['usage_marks', 'usage_keys']) assert.throws(() => w.db.sqlite.prepare(`SELECT * FROM ${table}`), /no such table/);
    w.net['gate.example'] = () => Response.json({ ok: true }); await past(w, APP, [[3, 5]]);
    w.db.sqlite.exec(`CREATE TABLE usage_keys (day TEXT, public_key TEXT, private_key TEXT); CREATE TABLE usage_marks (day TEXT, aud TEXT, mark TEXT); INSERT INTO usage_keys VALUES ('${await today(w, 3)}', 'mine', 'mine')`);
    for (let i = 0; i < 6; i += 1) w.db.sqlite.prepare('INSERT INTO usage_marks VALUES (?, ?, ?)').run(await today(w, 3), APP, `mark ${i}`);
    const before = wholeDatabase(w); await w.jobs(Math.ceil(w.clock / (6 * HOUR)) * 6 * HOUR); assert.equal(wholeDatabase(w), before, 'the core counts nothing out of the database');
    assert.ok(!w.logs.some((l) => l.includes('@')));
  },
  'usage: where fewer than five may enter there is no number and no day, only a month': async (w) => {
    await start(w); only(w, APP, 1); only(w, APP2, 4); const alone = w.db.rows('SELECT email FROM grants WHERE aud = ?', APP)[0].email, month = (await today(w)).slice(0, 7);
    await visit(w, alone); await visit(w, w.db.rows('SELECT email FROM grants WHERE aud = ?', APP2)[0].email, APP2);
    const once = [rowsOf(w), rowsOf(w, 'usage_months')]; assert.deepEqual(once, [[], [APP, APP2].map((aud) => ({ aud, month }))]);
    w.clock += 31 * MIN; await visit(w, alone); if ((await today(w, -1)).startsWith(month)) { w.clock += DAY; await visit(w, alone); } assert.deepEqual([rowsOf(w), rowsOf(w, 'usage_months')], once, 'opened once or every day: the same');
    assert.deepEqual([await about(w, 'Faktury'), await about(w, 'Sklad')], ['In use', 'In use']);
    w.db.sqlite.prepare('INSERT INTO grants (aud, email) SELECT ?, email FROM people WHERE email NOT IN (SELECT email FROM grants WHERE aud = ?) LIMIT 1').run(APP2, APP2); w.clock += 31 * MIN; await visit(w, w.db.rows('SELECT email FROM grants WHERE aud = ?', APP2)[0].email, APP2); assert.deepEqual(rowsOf(w).map((r) => [r.aud, r.opens]), [[APP2, 1]], 'five may enter now');
    only(w, APP2, 4); assert.equal(await about(w, 'Sklad'), 'In use', 'and four again: the older number is not shown'); await since(w, 100); assert.match(await report(w), /Sklad<\/td><td>[^<]*<\/td><td>In use<\/td><td>–</);
  },
  'usage: a small company has no number in any app': async (w) => {
    await start(w); w.db.sqlite.prepare('DELETE FROM people WHERE email IN (?, ?, ?, ?)').run(...crew(4)); await each(w, [mail(5), mail(6), JANA]); assert.deepEqual([rowsOf(w), rowsOf(w, 'usage_months').length], [[], 1]);
  },
  'usage: an app of a few is offered only when the whole month is far enough': async (w) => {
    await start(w); only(w, APP, 1); w.clock = Date.parse('2031-03-20T12:00:00Z'); await since(w, 100, { [APP]: 200 }); await past(w, APP2, [[1, 9]]);
    const at = async (month) => { w.db.sqlite.prepare('INSERT INTO usage_months VALUES (?, ?) ON CONFLICT (aud) DO UPDATE SET month = excluded.month').run(APP, month); return [await about(w, 'Faktury'), await offered(w)]; };
    assert.deepEqual([await at('2031-03'), await at('2031-02'), await at('2031-01')], [['In use', []], ['In use', []], ['Not in use', [APP]]]);
    // The first day of a month: opened while four might enter, the fifth one came the same day. No day is stored, so no number is said.
    w.clock = Date.parse('2031-04-01T12:00:00Z'); await since(w, 100); await at('2031-04'); for (const email of crew(5)) w.db.sqlite.prepare('INSERT INTO grants (aud, email) VALUES (?, ?) ON CONFLICT DO NOTHING').run(APP, email);
    assert.equal(await about(w, 'Faktury'), 'In use', 'no number without a day'); await past(w, APP, [[20, 9]]); assert.equal(await about(w, 'Faktury'), 'In use', 'an older day is not the last opening'); await past(w, APP, [[0, 3]]); assert.equal(await about(w, 'Faktury'), 'Opened about 3× in 7 days');
    w.db.sqlite.prepare('DELETE FROM usage WHERE aud = ?').run(APP); only(w, APP, 1); w.clock = Date.parse('2031-03-20T12:00:00Z');
    const state = async (age) => { await since(w, 100, { [APP]: age }); return /Faktury<\/td><td>[^<]*<\/td><td>([^<]*)</.exec(await report(w))[1]; };
    await at('2031-03'); assert.deepEqual([await state(60), await state(40)], ['In use', UNKNOWN], 'the month reaches into its first 30 days');
    w.db.sqlite.prepare("INSERT INTO usage VALUES ('2031-03-18', ?, 9)").run(APP); assert.equal(await state(47), 'In use', 'a day that is known counts');
  },
  'usage: an app opens the same when nothing can be counted; the gate rests after a failure': async (w) => {
    await start(w); const real = w.db.prepare, lines = () => w.logs.filter((l) => l.includes('usage-not-written')).length; let asked = 0;
    w.db.prepare = (sql) => { if (sql.includes("key = 'usage'")) { asked += 1; throw new Error('D1_ERROR'); } return real(sql); };
    assert.equal(await visit(w, mail(1)), 200); assert.ok((await settle(w)).every((r) => r.status === 'fulfilled')); await each(w, crew(3)); assert.deepEqual([asked, lines()], [1, 1], 'not with every click');
    assert.ok(!w.logs.some((l) => l.includes('@'))); w.db.prepare = real; w.clock += 4 * MIN; await visit(w, mail(1)); assert.deepEqual(rowsOf(w), []); w.clock += 2 * MIN; await visit(w, mail(1)); assert.equal(rowsOf(w)[0]?.opens, 1, 'after the pause the same person is counted');
    w.db.prepare = (sql) => (sql.includes("key = 'usage'") ? { first: () => new Promise(() => {}) } : real(sql)); w.appEnv.ACCESS_AUD = APP;
    assert.equal((await w.openApp(await SIGNERS.ours.sign(w.appClaims({ email: mail(2) })))).status, 200, 'it does not wait'); w.db.prepare = real; w.behind.length = 0;
    const { waitUntil } = w.ctx; w.ctx.waitUntil = () => { throw new Error('too late'); }; assert.equal(await visit(w, mail(3)), 200); w.ctx.waitUntil = waitUntil;
  },
  'usage: a database without migration 0014 works as before': async (w) => {
    await start(w); await change(w, '/usage', { action: 'usage', on: 'no' }); w.db.sqlite.exec('DROP TABLE usage; DROP TABLE usage_months; DROP TABLE usage_alive; DROP TRIGGER app_added; DROP TABLE app_since'); const lines = w.logs.length;
    const real = w.db.prepare, asked = []; w.db.prepare = (sql) => { if (/usage/.test(sql)) asked.push(sql); return real(sql); };
    await each(w, crew(3)); assert.ok(asked.length === 3 && asked.every((sql) => sql.includes('FROM settings') && !/usage_|INTO usage/.test(sql)), 'off: only the settings are read'); w.db.prepare = real;
    const res = await w.admin({ action: 'papers' }, { path: '/papers', headers: { 'Accept-Language': 'en' } }); assert.equal(res.status, 200); assert.match(await res.text(), /Use of the apps: not counted/);
    assert.equal((await page(w)).status, 200); assert.equal((await page(w, `/app?id=${APP}`)).status, 200); assert.match((await page(w, '/usage')).text, /not up to date yet/); await w.cron(); await w.jobs(w.clock);
    assert.match((await change(w, '/usage', { action: 'usage', on: 'yes' })).text, /not up to date yet/); assert.deepEqual(w.logs.slice(lines), [], 'no error in the log');
    w.db.sqlite.prepare("UPDATE settings SET value = '{\"on\":true}' WHERE key = 'usage'").run(); w.clock += 31 * MIN; await each(w, crew(4)); assert.equal(w.logs.slice(lines).length, 1, 'on: one line, then a pause');
  },
  'usage: the sign of the gate comes from the core, not from people': async (w) => {
    await start(w); w.net['gate.example'] = (url) => w.gate(new URL(url).pathname); const at = Math.ceil(w.clock / (6 * HOUR)) * 6 * HOUR; w.clock = at;
    await each(w, crew(2)); await w.gate('/keys'); await settle(w); assert.deepEqual(rowsOf(w, 'usage_alive'), [], 'an opening or a sign-in leaves none');
    await w.jobs(at + 5 * MIN); await settle(w); assert.deepEqual(rowsOf(w, 'usage_alive'), [], 'a few times a day is enough'); await w.jobs(at); await settle(w); assert.deepEqual(rowsOf(w, 'usage_alive'), [{ day: await today(w) }]);
    const writes = () => w.db.queries, was = writes(); for (let i = 0; i < 5; i += 1) { const res = await w.gate('/alive'); assert.deepEqual([res.status, await res.json()], [200, { ok: true }]); } await settle(w); assert.equal(writes(), was, 'whoever asks again and again writes nothing');
    const { PARTS } = await load(w, 'office/parts/index.mjs'), order = PARTS.flatMap((p) => p.jobs).map((j) => j.id); assert.ok(order.indexOf('backups') >= 0 && order.indexOf('backups') < order.indexOf('usage'), 'the copies of data go first');
    await change(w, '/usage', { action: 'usage', on: 'no' }); w.db.sqlite.exec('DELETE FROM usage_alive'); w.fetched.length = 0; w.clock += DAY; await w.jobs(w.clock); await w.gate('/alive'); await settle(w); assert.deepEqual([rowsOf(w, 'usage_alive'), w.fetched.filter((u) => u.includes('/alive'))], [[], []], 'switched off');
  },
  'usage: the desk is no app': async (w) => {
    await withDesk(w); await start(w); for (const email of crew(6)) w.db.sqlite.prepare('INSERT INTO grants (aud, email) VALUES (?, ?) ON CONFLICT DO NOTHING').run(DESK_APP, email);
    for (const email of crew(3)) await w.desk('/', undefined, { email }); await settle(w); await visit(w, mail(1)); assert.deepEqual([rowsOf(w).map((r) => r.aud), rowsOf(w, 'usage_months')], [[APP], []]);
  },
  'usage: the day is the day in the company, also when the clocks change': async (w) => {
    const { dayOf } = await load(w, 'usage.mjs'), at = (s) => Date.parse(s);
    assert.deepEqual(['2026-10-24T21:59:59Z', '2026-10-24T22:00:00Z', '2026-10-25T22:59:59Z', '2026-10-25T23:00:00Z', '2027-03-27T23:00:00Z', '2027-03-28T21:59:59Z', '2027-03-28T22:00:00Z'].map((s) => dayOf(at(s))), ['2026-10-24', '2026-10-25', '2026-10-25', '2026-10-26', '2027-03-28', '2027-03-28', '2027-03-29']);
    await start(w); const { readUse } = await load(w, 'office/parts/usage.mjs'), ago = async (now) => (await readUse({ db: w.db, now: at(now) })).apps.get(APP).ago;
    w.db.sqlite.prepare("INSERT INTO usage VALUES ('2026-10-25', ?, 3)").run(APP); assert.deepEqual([await ago('2026-10-26T00:30:00+01:00'), await ago('2026-11-24T23:30:00+01:00'), await ago('2027-04-03T00:30:00+02:00')], [1, 30, 160]);
  },
  'usage: an app nobody opened for 30 days is offered, never stopped by itself': async (w) => {
    await start(w); await since(w, 100); await past(w, APP, [[40, 7]]); await past(w, APP2, [[3, 7], [1, 6]]); const LAST = 'Last opened, as far as we know, 40 days ago';
    assert.deepEqual([await about(w, 'Faktury'), await about(w, 'Sklad')], [LAST, 'Opened about 13× in 7 days']); assert.deepEqual(await offered(w), [APP]);
    assert.ok((await page(w)).text.includes(`<td data-label="Last used"><span>${LAST}</span>`)); assert.ok((await page(w, `/app?id=${APP}`)).text.includes(LAST));
    for (let i = 0; i < 3; i += 1) await w.jobs(w.clock + i * DAY); await w.cron(); assert.equal(await visit(w, mail(1)), 200, 'it still runs'); assert.deepEqual(await offered(w), [], 'and now somebody uses it');
    w.db.sqlite.exec('DELETE FROM usage'); await past(w, APP, [[30, 7]]); await past(w, APP2, [[1, 6]]); assert.deepEqual(await offered(w), [APP], '30 days'); w.db.sqlite.prepare('UPDATE usage SET day = ? WHERE aud = ?').run(await today(w, 29), APP); assert.deepEqual(await offered(w), [], '29 days');
    w.db.sqlite.prepare('DELETE FROM usage WHERE aud = ?').run(APP); assert.deepEqual([await about(w, 'Faktury'), await offered(w)], [UNKNOWN, []], 'no opening at all: it may be without our lock'); assert.match((await page(w, '/usage')).text, /In use: 1\. Not in use: 0\. Not known yet: 1\..*the app may be without our lock/); await past(w, APP, [[40, 7]]); assert.deepEqual(await offered(w), [APP]);
    await since(w, 29); assert.deepEqual([await about(w, 'Faktury'), await offered(w)], [LAST, []], 'not counted long enough'); await since(w, 100, { [APP]: 29 }); assert.deepEqual(await offered(w), [], 'a new app gets its time');
    await since(w, 100); await change(w, '/usage', { action: 'state', aud: APP, state: 'stopped' }); assert.deepEqual([await about(w, 'Faktury'), await offered(w)], [undefined, []], 'a stopped one is not offered again'); assert.equal(await visit(w, mail(2)), 403);
    await change(w, '/', { action: 'state', aud: APP, state: 'running' }); assert.deepEqual(await offered(w), [], 'started again, it gets 30 days');
    w.db.sqlite.exec("DELETE FROM usage; DELETE FROM history WHERE action = 'start-app'"); await past(w, APP, [[40, 7]]); await past(w, APP2, [[35, 6]]); assert.deepEqual([await about(w, 'Faktury'), await offered(w)], [LAST, []], 'nothing new from any app: they may ask another gate');
  },
  'usage: when the gate did not count for a while, no app is offered': async (w) => {
    await start(w); await since(w, 100); await past(w, APP2, [[25, 6], [1, 6]]); w.db.sqlite.prepare('INSERT INTO usage_months VALUES (?, ?)').run(APP, (await today(w, 70)).slice(0, 7)); assert.deepEqual(await offered(w), [APP]);
    await signs(w, [10, 11]); assert.deepEqual(await offered(w), [APP], 'two days are no gap');
    for (const gap of [[10, 11, 12], [1, 2, 3], [28, 29, 30], Array.from({ length: 23 }, (_, i) => i + 2), Array.from({ length: 41 }, (_, i) => i)]) { await signs(w, gap); assert.deepEqual([await about(w, 'Faktury'), await offered(w)], [UNKNOWN, []], `no sign on ${gap}`); }
    assert.match((await page(w, '/usage')).text, /In use: 1\. Not in use: 0\. Not known yet: 1\./);
  },
  'usage: the summary after 30 days, on the page and in a file': async (w) => {
    await start(w); const third = 'e'.repeat(64), young = 'f'.repeat(64);
    await w.admin({ action: 'add-app', aud: third, name: 'Plan <b>' }); await w.admin({ action: 'add-app', aud: young, name: 'New one' });
    const sum = async () => /Apps added at least 30 days ago: (\d+)\. In use: (\d+)\. Not in use: (\d+)\. Not known yet: (\d+)\./.exec((await page(w, '/usage')).text).slice(1).map(Number);
    await since(w, 100, { [third]: 31, [young]: 29 }); await past(w, APP, [[2, 14], [9, 16], [30, 99]]); await past(w, APP2, [[45, 7]]); await past(w, third, [[29, 9]]); await past(w, young, [[1, 9]]);
    assert.deepEqual(await sum(), [3, 1, 1, 1], 'opened only in its first days = too early to say'); await since(w, 100, { [third]: 37 }); w.db.sqlite.prepare('UPDATE usage SET day = ? WHERE aud = ?').run(await today(w, 20), third); assert.deepEqual(await sum(), [3, 1, 2, 0], 'and later it is not in use');
    const text = await report(w); assert.match(text, /Faktury<\/td><td>[^<]+<\/td><td>In use<\/td><td>30</); assert.match(text, /add up only days when at least 5 people were allowed in\. A dash = fewer are allowed now, or we have no opening/); assert.match(text, /Plan &lt;b&gt;/); assert.ok(!text.includes('New one') && !text.includes('@') && !/Removed apps/.test(text));
    w.db.sqlite.prepare('UPDATE app_since SET at = NULL WHERE aud = ?').run(APP); assert.match(await report(w), /Faktury<\/td><td>more than 12 months ago/);
    await change(w, '/usage', { action: 'state', aud: APP, state: 'stopped' }); assert.deepEqual(await sum(), [3, 0, 3, 0], 'a stopped one is not in use');
    await w.admin({ action: 'remove-app', aud: APP2 }); for (const table of ['usage', 'app_since']) assert.deepEqual(w.db.rows(`SELECT * FROM ${table} WHERE aud = ?`, APP2), []); assert.deepEqual(await sum(), [2, 0, 2, 0]); assert.match(await report(w), /Removed apps are not in the sum, in the last 12 months: 1\./);
    assert.equal((await w.admin({ action: 'usage-file' }, { path: '/usage', email: JANA })).status, 403); for (const lang of ['cs', 'de']) { const res = await w.admin(null, { path: '/usage', headers: { 'Accept-Language': lang } }); assert.doesNotMatch(await res.text(), /undefined|\{\w+\}/, lang); }
  },
  'usage: everything goes after 400 days; the papers and the README say what is stored': async (w) => {
    await start(w); const { USAGE_DAYS } = await load(w, 'retention.mjs'); assert.equal(USAGE_DAYS, 400); w.clock = Date.parse('2032-06-15T12:00:00Z');
    await past(w, APP, [[401, 7], [400, 7], [1, 7]]); for (const ago of [401, 400]) w.db.sqlite.prepare('INSERT INTO usage_alive VALUES (?)').run(await today(w, ago)); w.db.sqlite.prepare("INSERT INTO usage_months VALUES (?, '2031-05'), (?, '2031-06')").run(APP, APP2);
    await w.cron(); assert.deepEqual(rowsOf(w).map((r) => r.day), [await today(w, 400), await today(w, 1)]); assert.deepEqual([rowsOf(w, 'usage_alive'), rowsOf(w, 'usage_months')], [[{ day: await today(w, 400) }], [{ aud: APP2, month: '2031-06' }]]);
    const papers = async (lang) => (await w.admin({ action: 'papers' }, { path: '/papers', headers: { 'Accept-Language': lang } })).text(), UNITS = { cs: ['400 dní', 'nepočítá se', 'jediný člověk', 'den toho prvního otevření', 'smělo aspoň 5, zůstanou'], en: ['400 days', 'not counted', 'only one person', 'the day of that first opening', 'at least 5 were allowed stay'], de: ['400 Tage', 'nicht gezählt', 'nur eine Person', 'den Tag dieser ersten Öffnung', 'mindestens 5 Berechtigten bis'] };
    for (const [lang, [days, not, one, ...more]] of Object.entries(UNITS)) { const text = await papers(lang), readme = readFileSync(join(w.starters, `web-internal-people/README.${lang}.md`), 'utf8'), note = await (await w.admin(null, { path: '/usage', headers: { 'Accept-Language': lang } })).text(); assert.ok(text.includes(`: ${days}`) && !text.includes(not), lang); for (const said of more) assert.ok(text.includes(said), `${lang}: ${said}`); assert.ok(readme.includes(`| ${days} |`), lang); for (const said of [text, readme, note]) assert.ok(said.includes(one), `${lang}: an app of one person says who it was`); }
    await change(w, '/usage', { action: 'usage', on: 'no' }); assert.ok((await papers('en')).includes('400 days'), 'stored numbers are still said'); w.db.sqlite.exec('DELETE FROM usage'); assert.ok((await papers('en')).includes('400 days'), 'a month too');
    w.db.sqlite.exec('DELETE FROM usage_months'); for (const [lang, [days, not]] of Object.entries(UNITS)) { const text = await papers(lang); assert.ok(text.includes(not) && !text.includes(days), lang); }
  },
  'usage: a company that has the list already keeps it, and its apps know their age': async (w) => {
    const db = createDb(w.starters, { until: '0014_usage.sql' }); db.sqlite.exec(`INSERT INTO apps VALUES ('${APP}', 'Faktury'), ('${APP2}', 'Sklad'); INSERT INTO history (at, actor, action, app) VALUES ('2026-01-01T00:00:00.000Z', 'x', 'add-app', 'Faktury'), ('2026-05-01T00:00:00.000Z', 'x', 'add-app', 'Faktury')`);
    const before = db.rows('SELECT * FROM apps'); db.migrate('0014_usage.sql'); assert.deepEqual(db.rows("SELECT name FROM pragma_table_info('usage') WHERE pk > 0 ORDER BY pk").map((c) => c.name), ['aud', 'day'], 'read app by app'); assert.deepEqual(db.rows('SELECT * FROM apps'), before);
    assert.deepEqual(db.rows('SELECT * FROM app_since ORDER BY aud'), [{ aud: APP, at: '2026-05-01T00:00:00.000Z' }, { aud: APP2, at: null }]);
    db.sqlite.exec(`INSERT INTO apps VALUES ('${DESK_APP}', 'Desk')`); assert.match(db.rows('SELECT at FROM app_since WHERE aud = ?', DESK_APP)[0].at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  },
};
