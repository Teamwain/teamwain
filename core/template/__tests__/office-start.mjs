// T192 (#1398): an app with sensitive data starts only with an owner, a copy of data and somebody who may enter, or with a written reason. The change itself asks. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';
import { BASE, BASE2, NIGHT, withStorage } from './office-backups.mjs';
import { PETR, change, page, withDesk } from './office-base.mjs';
import { commandsOf } from './office-owners.mjs';

const at = `/app?id=${APP}`, start = `/start?id=${APP}`, WHY = 'Payday is tomorrow';
const data = (w) => import(`file://${join(w.starters, 'web-internal-people/src/office/data.mjs')}`);
const sql = (w, text) => w.db.sqlite.exec(text);
const state = (w, aud = APP) => w.db.rows('SELECT state FROM cards WHERE aud = ?', aud)[0]?.state;
const starts = (w) => w.db.rows("SELECT action, person FROM history WHERE action IN ('start-app', 'start-why') ORDER BY id").map((h) => [h.action, h.person].filter(Boolean).join(': '));
const go = (w, fields = {}, { path = start, ...options } = {}) => change(w, path, { action: 'state', aud: APP, state: 'running', ...fields }, options);
const setOwner = (w, email = OWNER) => sql(w, `INSERT INTO owners (aud, owner) VALUES ('${APP}', '${email}') ON CONFLICT (aud) DO UPDATE SET owner = excluded.owner`);
const DAY = 86_400_000, ago = (w, ms) => new Date(w.clock - ms).toISOString(), copy = (w, how = 'ok', time = ago(w, DAY / 2), base = 'base-1') => sql(w, `INSERT INTO backups (aud, at, state, mark) VALUES ('${APP}', '${time}', '${how}', '${base}')`);
const copyLine = async (w) => /that worked<\/strong><span>([^<]*)</.exec((await page(w, start)).text)[1], lines = (w, ...names) => w.db.rows(`SELECT actor, action, app FROM history WHERE action IN (${names.map((n) => `'${n}'`).join(', ')}) ORDER BY id`).map((h) => Object.values(h).join(' '));
/** Wages wait to be started; they have a database, Jana may enter, nobody is responsible and there is no copy. */
const wages = async (w, how = 'waiting') => { await withDesk(w); sql(w, `INSERT INTO cards (aud, state, sensitive, updated_at) VALUES ('${APP}', '${how}', 1, 'x'); INSERT INTO databases (aud, id) VALUES ('${APP}', 'base-1')`); return w; };
const seen = async (w) => /name="seen" value="([^"]*)"/.exec((await page(w, start)).text)?.[1];

export const START_SCENARIOS = {
  'start: sensitive data: the page says what is missing and where to fill it in, one tap does not start it': async (w) => {
    await wages(w);
    const home = (await page(w)).text; assert.match(home, new RegExp(`Faktury: a new app waits to be started[^]*href="/start\\?id=${APP}">Start<`)); assert.doesNotMatch(home, /name="state" value="running"/);
    assert.match((await page(w, at)).text, new RegExp(`href="/start\\?id=${APP}">Start<`));
    const { text } = await page(w, start);
    assert.match(text, /<h1>Before you start it<\/h1>[^]*Owner<\/strong><span>Missing[^]*worked<\/strong><span>Missing[^]*Who may enter<\/strong><span>Done: jana@ucetni\.example/);
    assert.match(text, new RegExp(`class="btn main" href="/app\\?id=${APP}">Choose the owner<`)); assert.equal(text.match(/btn main/g).length, 1, 'the main button leads to what is missing'); assert.match(text, /href="\/settings">Check the storage/);
    for (const path of ['/', at, '/usage']) { const res = await go(w, {}, { path }); assert.deepEqual([res.status, res.to, state(w)], [303, start, 'waiting'], path); }
    assert.equal((await go(w)).status, 400); assert.deepEqual([state(w), starts(w)], ['waiting', []]);
    setOwner(w); assert.match((await page(w, start)).text, /btn main" href="\/settings"/, 'the next one'); copy(w);
    const ready = (await page(w, start)).text; assert.match(ready, /Done: owner@acme\.example[^]*Done: [A-Z][a-z]{2} \d+, 20\d\d/); assert.match(ready, /<button class="btn main">Start</); assert.doesNotMatch(ready, /name="why"|Missing/);
    const done = await go(w); assert.deepEqual([done.status, done.to, state(w), starts(w)], [303, at, 'running', ['start-app']]);
    assert.equal((await page(w, start)).res.headers.get('Location'), at, 'it runs, nothing to start'); assert.equal((await page(w, '/start?id=x')).status, 404); assert.equal((await page(w, start, { email: JANA })).status, 403);
    sql(w, `INSERT INTO cards (aud, state, updated_at) VALUES ('${APP2}', 'waiting', 'x')`); assert.equal((await page(w, `/start?id=${APP2}`)).res.headers.get('Location'), `/app?id=${APP2}`);
    assert.equal((await go(w, { aud: APP2 }, { path: '/' })).to, '/', 'another app starts with one tap as before'); assert.equal(state(w, APP2), 'running');
    for (const lang of ['cs', 'de']) { sql(w, `UPDATE cards SET state = 'stopped' WHERE aud = '${APP}'`); assert.doesNotMatch((await page(w, start, { headers: { 'Accept-Language': lang } })).text, /undefined|\{\w+\}|Before you/, lang); }
  },
  'start: sensitive data: a reason of 5 to 200 characters stays in the history as plain text': async (w) => {
    await wages(w); const said = await seen(w); assert.equal(said, 'owner copy');
    for (const why of ['', '    ', 'abcd', ' a \n b ', 'x'.repeat(201), '\u200b\u200b\u200b\u200b\u200b']) { const res = await go(w, { why, seen: said }); assert.equal(res.status, 400, JSON.stringify(why)); assert.match(res.text, /write the reason, 5 to 200 characters/); }
    assert.equal((await go(w, { why: WHY })).status, 400, 'a reason for nothing the page has shown'); assert.deepEqual([state(w), starts(w)], ['waiting', []]);
    assert.match((await go(w, { why: 'abcd', seen: said })).text, /name="why" value="abcd"/, 'what was written stays');
    assert.equal((await go(w, { why: '<b>Pay</b>\r\n=day\u202e\tis  near', seen: said })).to, at);
    assert.deepEqual([state(w), starts(w)], ['running', ['start-app', 'start-why: <b>Pay</b> =day is near']]);
    for (const path of ['/record', '/people']) { const { text } = await page(w, path); assert.match(text, /(?:&lt;|&#60;)b(?:&gt;|&#62;)Pay(?:&lt;|&#60;)\/b(?:&gt;|&#62;) =day is near/, path); assert.doesNotMatch(text, /<b>Pay|<td>undefined|undefined ·/, path); }
    assert.match(await (await w.admin({ action: 'record-file' }, { path: '/record', headers: { 'Accept-Language': 'en' } })).text(), /"<b>Pay<\/b> =day is near","Faktury"/);
    for (const why of ['12345', 'x'.repeat(200)]) { await go(w, { state: 'stopped' }); assert.equal((await go(w, { why, seen: said })).status, 303); }
    setOwner(w); copy(w); await go(w, { state: 'stopped' }); assert.equal((await go(w, { why: WHY, seen: said })).status, 303); assert.equal(starts(w).at(-1), 'start-app', 'nothing was missing any more, so there is nothing to excuse');
  },
  'start: sensitive data: what holds at the moment of writing decides, not what the page showed': async (w) => {
    await wages(w); await w.admin({ action: 'add', email: PETR, role: 'user' }); setOwner(w, PETR); const said = await seen(w); assert.equal(said, 'copy');
    await w.admin({ action: 'remove', email: PETR }); const late = await go(w, { why: WHY, seen: said });
    assert.deepEqual([late.status, state(w), starts(w)], [400, 'waiting', []]); assert.match(late.text, /something more is missing by now[^]*Nobody is responsible[^]*name="seen" value="owner copy"[^]*name="why" value="Payday is tomorrow"/);
    setOwner(w); copy(w); assert.equal(await seen(w), ''); sql(w, 'DELETE FROM grants'); assert.equal((await go(w)).status, 400, 'everything was there a moment ago'); assert.equal(state(w), 'waiting');
    const { startApp } = await data(w), both = await w.during(() => Promise.all(['first one', 'second one'].map((why) => startApp(w.db, OWNER, APP, { why, seen: ['people'] }))));
    assert.deepEqual([both, starts(w)], [[true, false], ['start-app', 'start-why: first one']]);
    assert.equal((await go(w, { why: WHY, seen: 'people' })).to, start, 'who was slower is led on'); assert.equal(starts(w).length, 2);
  },
  'start: sensitive data: a copy is needed only with a database, and one that cannot be read is missing': async (w) => {
    await wages(w); setOwner(w); const line = () => copyLine(w), held = async (why) => { assert.equal((await go(w)).status, 400, why); assert.equal(state(w), 'waiting', why); };
    copy(w, 'failed'); copy(w, 'running'); assert.match(await line(), /^Missing/); await held('none has worked');
    copy(w, 'ok', 'garbage'); assert.match(await line(), /^Not known/); await held('nobody knows when');
    sql(w, 'ALTER TABLE backups RENAME TO gone'); assert.match(await line(), /^Not known/); await held('the table is gone'); sql(w, 'ALTER TABLE gone RENAME TO backups');
    sql(w, 'DELETE FROM databases'); assert.match(await line(), /^Not needed/); assert.equal((await go(w)).status, 303); assert.equal(state(w), 'running');
    for (const until of ['0009', '0011', '0015']) {
      const old = createDb(w.starters, { until }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await w.seed();
      sql(w, `INSERT INTO cards (aud, state, sensitive, updated_at) VALUES ('${APP}', 'stopped', 1, 'x'), ('${APP2}', 'stopped', 0, 'x')`);
      assert.match((await page(w, start)).text, /Owner<\/strong><span>Not known/, until); assert.equal((await go(w)).status, 400, until); assert.equal(state(w), 'stopped');
      await go(w, { aud: APP2 }, { path: '/' }); assert.equal(state(w, APP2), 'running', `${until}: another app as before`); assert.equal((await go(w, { why: WHY, seen: await seen(w) })).status, 303); assert.equal(state(w), 'running', until);
    }
  },
  'start: sensitive data: a running app is never stopped by it, it gets a card, and stopping asks nothing': async (w) => {
    await withDesk(w); sql(w, `INSERT INTO databases (aud, id) VALUES ('${APP}', 'base-1')`); setOwner(w); const NO = /no copy of data: 1/;
    assert.doesNotMatch((await page(w)).text, NO); await change(w, at, { action: 'card', aud: APP, about: '', url: '', repo: '', sensitive: 'yes' });
    assert.equal(state(w), 'running'); assert.equal((await w.openApp(await SIGNERS.ours.sign(w.appClaims()))).status, 200); assert.match((await page(w)).text, new RegExp(`${NO.source}[^]*href="/app\\?id=${APP}">Faktury<`));
    sql(w, 'DELETE FROM owners'); assert.match((await page(w)).text, /sensitive data and no owner: 1/);
    for (const path of [at, '/', start]) { sql(w, `UPDATE cards SET state = 'running' WHERE aud = '${APP}'`); assert.equal((await go(w, { state: 'stopped' }, { path })).status, 303); assert.equal(state(w), 'stopped', path); }
    assert.doesNotMatch((await page(w)).text, NO, 'a stopped one lets nobody in'); sql(w, `UPDATE cards SET state = 'running' WHERE aud = '${APP}'`); copy(w); assert.doesNotMatch((await page(w)).text, NO);
    sql(w, 'DROP TABLE backups; DROP TABLE owners'); assert.equal((await go(w, { state: 'stopped' }, { path: at })).status, 303); assert.equal(state(w), 'stopped', 'also when nothing about it can be read');
  },
  'start: sensitive data: no other way starts it': async (w) => {
    await wages(w, 'stopped'); const still = (why) => assert.deepEqual([state(w), starts(w)], ['stopped', []], why), { saveCard, startApp } = await data(w);
    for (const fields of [{ action: 'card', about: 'x', url: '', repo: '', sensitive: 'yes' }, { action: 'level', level: 'critical' }, { action: 'owners', owner: '', deputy: '', was: '' }]) { await change(w, at, { aud: APP, state: 'running', ...fields }); still(fields.action); }
    await assert.rejects(w.during(() => saveCard(w.db, OWNER, APP, { state: 'running' }))); await assert.rejects(w.during(() => saveCard(w.db, null, APP, { state: 'running' }))); still('the code of another part');
    await w.during(() => startApp(w.db, JANA, APP, { why: WHY, seen: ['owner', 'copy', 'people'] })); still('not an administrator'); assert.equal((await go(w, { why: WHY, seen: 'owner copy' }, { email: JANA })).status, 403); still('a colleague');
    const { run, app } = commandsOf(w); await run('setup'); await app(' --sensitive'); const [{ aud }] = w.db.rows("SELECT aud FROM apps WHERE name = 'Stock'"); sql(w, `UPDATE cards SET state = 'stopped' WHERE aud = '${aud}'`); await app(' --sensitive'); assert.equal(state(w, aud), 'stopped', '`office app` leaves a stopped one stopped');
    sql(w, `UPDATE cards SET sensitive = 0, state = 'running' WHERE aud = '${APP}'; INSERT INTO cards (aud, sensitive, updated_at) VALUES ('${APP2}', 1, 'x')`); await w.call(APP2, 'publish', 'Wages', { columns: ['Name'] }); await w.call(APP, 'ask', 'Sklad: Wages'); await change(w, '/links', [['action', 'link-allow'], ['aud', APP], ['set', '1'], ['column', 'Name']]);
    sql(w, `UPDATE cards SET sensitive = 0, state = 'stopped' WHERE aud = '${APP}'`); assert.equal((await go(w, {}, { path: '/' })).to, start); still('it reads sensitive data of another app');
  },
  'start: sensitive data: an app that comes back on the page People waits, and nobody who is let in gets there before it is started': async (w) => {
    await wages(w, 'stopped'); setOwner(w); copy(w); await w.admin({ action: 'remove-app', aud: APP }); assert.deepEqual(w.db.rows('SELECT aud FROM cards'), []);
    const open = async () => (await w.openApp(await SIGNERS.ours.sign(w.appClaims()))).status, card = () => w.db.rows('SELECT state, sensitive FROM cards WHERE aud = ?', APP);
    // the app and its card are one change: when the card cannot be written, the app is not there either
    sql(w, "CREATE TRIGGER broken BEFORE INSERT ON cards BEGIN SELECT RAISE(ABORT, 'broken'); END"); await w.admin({ action: 'add-app', aud: APP, name: 'Faktury' }); assert.deepEqual(w.db.rows('SELECT aud FROM apps WHERE aud = ?', APP), [], 'both or nothing'); sql(w, 'DROP TRIGGER broken');
    await w.admin({ action: 'add-app', aud: APP, name: 'Faktury' }); assert.deepEqual(card(), [{ state: 'waiting', sensitive: 1 }]);
    await w.admin({ action: 'allow', email: JANA, aud: APP }); assert.equal(await open(), 403, 'let in, but it was not started'); assert.equal((await go(w)).status, 400); assert.equal(await open(), 403);
    setOwner(w); assert.equal((await go(w)).status, 303); assert.equal(await open(), 200);
    const { markReturns } = await import(`file://${join(w.starters, 'web-internal-people/src/office/shared.mjs')}`); sql(w, `INSERT INTO marked (thing, at) VALUES ('${APP}', 'x')`); await w.during(() => w.db.batch(markReturns(w.db, OWNER, APP))); assert.deepEqual(card(), [{ state: 'running', sensitive: 1 }], 'one that runs is never stopped by it');
    await w.admin({ action: 'remove-app', aud: APP2 }); await w.admin({ action: 'add-app', aud: APP2, name: 'Sklad' }); assert.equal(state(w, APP2), undefined, 'without sensitive data as before');
    sql(w, 'DROP TABLE marked'); await w.admin({ action: 'remove-app', aud: APP2 }); await w.admin({ action: 'add-app', aud: APP2, name: 'Sklad' }); assert.equal(w.db.rows('SELECT aud FROM apps WHERE aud = ?', APP2).length, 1, 'an older database adds it too');
  },
  'start: sensitive data: only a copy from the last 90 days and of the present database counts': async (w) => {
    await wages(w); setOwner(w); const other = async (time, base) => { sql(w, 'DELETE FROM backups'); copy(w, 'ok', time, base); };
    for (const [why, time, base] of [['2019', '2019-05-01T01:00:00.000Z'], ['2999', '2999-01-01T00:00:00.000Z'], ['a number', '12'], ['a day too old', ago(w, 91 * DAY)], ['tomorrow', ago(w, -DAY)], ['of the database before', ago(w, DAY), 'base-0'], ['nobody knows of which', ago(w, DAY), '']]) {
      await other(time, base); assert.match(await copyLine(w), /^Missing: a copy of the present database from the last 90 days/, why); assert.equal((await go(w)).status, 400, why); assert.equal(state(w), 'waiting', why);
      sql(w, `UPDATE cards SET state = 'running' WHERE aud = '${APP}'`); assert.match((await page(w)).text, /no copy of data: 1/, why); sql(w, `UPDATE cards SET state = 'waiting' WHERE aud = '${APP}'`);
    }
    await other(ago(w, 89 * DAY)); copy(w, 'ok', '2999-01-01T00:00:00.000Z'); copy(w, 'ok', 'garbage'); assert.match(await copyLine(w), /^Done: (?!.*2999)/, 'one good is enough and it is the one that is shown'); assert.equal((await go(w)).status, 303); assert.equal(state(w), 'running');
  },
  'start: sensitive data: the copy made at night counts until the number of the database changes, and the history says so': async (w) => {
    await withStorage(w); setOwner(w); sql(w, `INSERT INTO cards (aud, state, sensitive, updated_at) VALUES ('${APP}', 'waiting', 1, 'x')`); const base = (id, options) => change(w, at, { action: 'data-base', aud: APP, base: id }, options), NAMES = ['base-set', 'base-gone'], SET = `${OWNER} base-set Faktury`;
    assert.match(await copyLine(w), /^Missing/); await w.run(NIGHT, 30); assert.match(await copyLine(w), /^Done/); await base(BASE); assert.deepEqual(lines(w, ...NAMES), [SET], 'saved as it was = no line'); assert.match(await copyLine(w), /^Done/);
    await base(BASE2, { email: JANA }); assert.match(await copyLine(w), /^Done/); await base(BASE2); assert.match(await copyLine(w), /^Missing/, 'a copy of the old database'); assert.equal((await go(w)).status, 400);
    sql(w, `INSERT INTO backups (aud, at, state, mark) VALUES ('${APP}', '${ago(w, 0)}', 'running', 'm')`); const half = () => w.db.rows("SELECT id FROM backups WHERE state = 'running'").length; await base(BASE2); assert.equal(half(), 1); await base(BASE); assert.equal(half(), 0, 'half a copy of the other database is not finished');
    assert.match(await copyLine(w), /^Done/, 'back at the database the copy is of'); await base(''); assert.match(await copyLine(w), /^Not needed/); await base(''); assert.deepEqual(lines(w, ...NAMES), [SET, SET, SET, `${OWNER} base-gone Faktury`]); assert.match((await page(w, '/record')).text, /number of the database of the app deleted/);
  },
  'start: sensitive data: without the tables of copies only their card is missing': async (w) => {
    for (const table of ['backups', 'databases']) { await withDesk(w).catch(() => {}); sql(w, `INSERT INTO cards (aud, sensitive, updated_at) VALUES ('${APP}', 1, 'x') ON CONFLICT DO NOTHING; DROP TABLE ${table}`); const { text } = await page(w); assert.match(text, /sensitive data and no owner: 1/, table); assert.match(text, /Apps that need an owner|Needs an owner|need an owner/, table); assert.doesNotMatch(text, /could not find out everything/, table); }
  },
  'start: sensitive data: taking the mark off has its own line in the history': async (w) => {
    await wages(w, 'stopped'); const off = (was = '1', options) => change(w, at, { action: 'card', aud: APP, about: '', url: '', repo: '', was }, options), said = () => lines(w, 'mark-off');
    await off('0'); assert.deepEqual(said(), [], 'a page from before the mark takes nothing off'); await off('1', { email: JANA }); assert.deepEqual(said(), []);
    await off(); assert.deepEqual(said(), [`${OWNER} mark-off Faktury`]); await off(); assert.equal(said().length, 1, 'it was off already'); assert.match((await page(w, '/record')).text, /no longer marked as one with sensitive data/);
    await go(w, {}, { path: '/' }); await change(w, at, { action: 'card', aud: APP, about: '', url: '', repo: '', sensitive: 'yes', was: '0' }); assert.deepEqual(lines(w, 'mark-off', 'start-app'), [`${OWNER} mark-off Faktury`, `${OWNER} start-app Faktury`], 'whoever goes round it is seen');
  },
};
