// T189 (#1395): where a connection says "everybody only their own", an app gets only the rows of the person whose sign-in it passes on. Invented people and data only.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';
import { EN, PETR, change, page, shownNow } from './office-base.mjs';
import { allow, confirm, connected, jobs } from './office-links.mjs';

const JAN = 'jan@ucetni.example', JANAX = 'jana@ucetni.example.com', TITLE = 'Sklad: Holidays', SIGN = { error: 'sign-in' };
const HOLIDAYS = { columns: ['Email', 'Name', 'Days'], rows: [[JANA, 'Jana', 5], [JAN, 'Jan', 7], [` ${JANA.toUpperCase()} `, 'Jana', 2], [OWNER, 'Olga', 9], [null, 'nobody', 1], ['jana', 'short', 3], [JANAX, 'longer', 4], [`x${JANA}`, 'more', 6], [12, 'number', 8]] };
const load = (w, file) => import(join(w.starters, 'web-internal-people/src/office', file));
/** A sign-in of a person to an app, as Cloudflare adds it to a request. */
const signed = (w, email = JANA, claims = {}, signer = SIGNERS.ours) => signer.sign(w.appClaims({ email, ...claims }));
const read = async (w, signIn, aud = APP, title = TITLE) => w.call(aud, 'read', title, ...(signIn === undefined ? [] : [{ signIn }]));
const days = async (w, email) => (await read(w, await signed(w, email))).rows?.map((r) => r.at(-1));
const link = (w) => w.db.rows('SELECT id, state, own FROM links ORDER BY id')[0], seers = (w) => w.db.rows('SELECT email FROM link_all ORDER BY email').map((r) => r.email), was = (w) => JSON.stringify([link(w).own, seers(w)]);
const choose = (w, own, all = '', more = {}, options) => change(w, '/links', { action: 'link-rows', aud: APP, set: 1, own, seers: all, 'rows-was': was(w), ...more }, options);
/** Sklad offers a table, Faktury reads the names and the days, everybody only their own. Jan may enter Faktury too. */
async function lent(w, own = '=Email', all = '') {
  await w.seed(); await w.admin({ action: 'add', email: JAN, role: 'user' }); await w.admin({ action: 'allow', email: JAN, aud: APP });
  await w.call(APP2, 'publish', 'Holidays', HOLIDAYS); await w.call(APP, 'ask', '1', { columns: ['Name', 'Days'] }); await allow(w, ['Name', 'Days']); await w.call(APP2, 'publish', 'Holidays', HOLIDAYS);
  if (own) assert.equal((await choose(w, own, all)).status, 303);
}

export const OWN_SCENARIOS = {
  'own rows: a connection stays as it was until an administrator chooses; then everybody gets only their own': async (w) => {
    await lent(w, ''); assert.equal((await read(w)).rows.length, 9, 'as before'); assert.match((await page(w, '/links')).text, /everybody the app lets in may get all of them/);
    assert.equal((await choose(w, '=Email')).status, 303);
    assert.deepEqual([await days(w, JANA), await days(w, JAN)], [[5, 2], [7]], 'capital letters and spaces do not matter, a similar beginning or end does');
    const got = await read(w, await signed(w)); assert.deepEqual([got.name, got.columns], [TITLE, ['Name', 'Days']], 'the column with the e-mail need not be allowed');
    const { text } = await page(w, '/links'); assert.match(text, /Rows: everybody only their own, by the column Email\. Rows nobody sees as their own: 6\./, 'without an e-mail, or of somebody who may not enter'); assert.match(text, /<option value="=Email" selected>/);
    assert.equal(w.db.rows("SELECT * FROM history WHERE action = 'link-rows'").length, 1); assert.equal((await choose(w, '=Email')).status, 303); assert.equal(w.db.rows("SELECT * FROM history WHERE action = 'link-rows'").length, 1, 'nothing changed');
    assert.match((await page(w, `/app?id=${APP}`)).text, /everybody only their own/);
  },
  'own rows: without a good sign-in of a person to this very app there is no row': async (w) => {
    await lent(w); const good = await signed(w), [h, p, s] = good.split('.'), forged = (email) => Buffer.from(JSON.stringify(w.appClaims({ email }))).toString('base64url');
    for (const none of [undefined, null, '', 'x', 7, {}, [good], JANA, { email: JANA }]) assert.deepEqual(await read(w, none), SIGN, String(none));
    for (const args of [[null], ['x'], [good], [{ email: JANA }]]) assert.deepEqual(await w.call(APP, 'read', TITLE, ...args), SIGN);
    assert.deepEqual(await read(w, [h, forged(JAN), s].join('.')), SIGN, 'changed'); assert.deepEqual(await read(w, [h, p, ''].join('.')), SIGN);
    assert.deepEqual(await read(w, await signed(w, JANA, {}, SIGNERS.theirs)), SIGN, 'another company');
    assert.deepEqual(await read(w, await signed(w, JANA, { exp: w.sec() - 1 })), SIGN, 'run out');
    assert.deepEqual(await read(w, await signed(w, undefined, { email: undefined, common_name: 'robot' })), SIGN, 'a machine');
    assert.equal((await read(w, good)).rows.length, 2);
  },
  'own rows: the sign-in to another app is no sign-in to this one': async (w) => {
    await lent(w); await w.admin({ action: 'allow', email: JANA, aud: APP2 });
    assert.deepEqual(await read(w, await signed(w, JANA, { aud: [APP2] })), SIGN); assert.deepEqual(await read(w, await signed(w, JANA, { aud: [APP, APP2] })), SIGN);
  },
  'own rows: who may not enter the app now gets nothing, although the sign-in still holds': async (w) => {
    await lent(w, '=Email', JAN); assert.deepEqual(await read(w, await signed(w, OWNER)), SIGN, 'an administrator who may not enter the app');
    assert.equal((await days(w, JAN)).length, 9); await w.admin({ action: 'deny', email: JANA, aud: APP }); assert.deepEqual(await read(w, await signed(w)), SIGN);
    await w.admin({ action: 'deny', email: JAN, aud: APP }); await w.admin({ action: 'allow', email: JAN, aud: APP }); assert.deepEqual(await days(w, JAN), [7], 'let in again as everybody else'); await choose(w, '=Email', JAN); await w.admin({ action: 'remove', email: JAN }); assert.deepEqual(await read(w, await signed(w, JAN)), SIGN); assert.deepEqual(seers(w), []);
    await w.admin({ action: 'add', email: JAN, role: 'user' }); await w.admin({ action: 'allow', email: JAN, aud: APP }); assert.deepEqual(await days(w, JAN), [7], 'coming back does not bring everything back');
  },
  'own rows: who sees everything is chosen by an administrator from the people of the company': async (w) => {
    await lent(w); assert.equal((await choose(w, '=Email', `${JAN.toUpperCase()}\n${JAN}`)).status, 303); assert.deepEqual([(await days(w, JAN)).length, await days(w, JANA), seers(w)], [9, [5, 2], [JAN]], 'also the rows of nobody');
    assert.match((await page(w, '/links')).text, /All of them are seen by: jan@ucetni\.example\./);
    const bad = await choose(w, '=Email', `${JAN}, ${PETR}`); assert.equal(bad.status, 400); assert.match(bad.text, /not an e-mail of anybody on the page People: petr@acme\.example/);
    for (const own of ['=Nothing', '?', 'Email']) assert.equal((await choose(w, own)).status, 400, own);
    assert.equal((await choose(w, '', '', {}, { email: JANA })).status, 403);
    const { changeRows, decide } = await load(w, 'shared.mjs'), more = { aud: APP, set: 1, was: { own: 'Email', seers: [JAN] }, seen: '' };
    await w.during(async () => { assert.equal(await changeRows(w.db, JANA, { ...more, own: '', seers: [JANA] }), false); await decide(w.db, JANA, { ...more, columns: ['Name'], state: 'allowed', rows: { own: '', seers: [] } }); });
    assert.deepEqual([link(w).own, seers(w)], ['Email', [JAN]], 'asked again inside the change');
  },
  'own rows: whoever may not enter the app cannot be the one who sees everything': async (w) => {
    await lent(w); const EVA = 'eva@ucetni.example'; await w.admin({ action: 'add', email: EVA, role: 'user' }); const res = await choose(w, '=Email', EVA); assert.equal(res.status, 400); assert.match(res.text, /They may not enter the app: eva@ucetni\.example/); assert.deepEqual(seers(w), []);
    const { changeRows } = await load(w, 'shared.mjs'); await w.during(async () => assert.equal(await changeRows(w.db, OWNER, { aud: APP, set: 1, own: 'Email', seers: [EVA], was: { own: 'Email', seers: [] }, seen: '' }), false)); assert.deepEqual(seers(w), [], 'nor at the moment of writing');
    const { decide } = await load(w, 'shared.mjs'); await w.during(async () => assert.equal(await decide(w.db, OWNER, { aud: APP, set: 1, columns: ['Days'], state: 'allowed', seen: '', was: { own: 'Email', seers: [] }, rows: { own: 'Email', seers: [EVA] } }), false, 'the same together with the columns: it is said'));
    await w.admin({ action: 'allow', email: EVA, aud: APP }); assert.equal((await choose(w, '=Email', EVA)).status, 303); assert.deepEqual(seers(w), [EVA]);
  },
  'own rows: an older page never widens what another administrator has narrowed': async (w) => {
    await lent(w, ''); const before = was(w); await choose(w, '=Email');
    const late = await choose(w, '', '', { 'rows-was': before }); assert.equal(late.status, 400); assert.match(late.text, /Somebody has changed who will see which rows/); assert.match(late.text, /<option value="=Email" selected>/, 'the page shows what holds now, so a second tap widens nothing'); assert.equal(link(w).own, 'Email');
    const { changeRows, decide } = await load(w, 'shared.mjs'), stale = { aud: APP, set: 1, was: { own: '', seers: [] }, seen: '' };
    await w.during(async () => { assert.equal(await changeRows(w.db, OWNER, { ...stale, own: '', seers: [] }), false); assert.equal(await decide(w.db, OWNER, { ...stale, columns: ['Name'], state: 'allowed', rows: { own: 'Name', seers: [] } }), false); }); assert.equal(link(w).own, 'Email', 'also at the very moment of writing');
    await w.during(async () => assert.equal(await changeRows(w.db, OWNER, { ...stale, was: { own: 'Email', seers: [JAN] }, own: 'Email', seers: [JAN, JANA] }), false)); assert.deepEqual(seers(w), [], 'nor does somebody who saw everything come back');
    await allow(w, ['Days']); assert.deepEqual([link(w).own, await days(w, JANA)], ['Email', [5, 2]], 'a page from before says nothing about rows');
    await change(w, '/links', { action: 'link-stop', aud: APP, set: 1 }); await change(w, '/links', { action: 'link-make', aud: APP, set: 1 }); assert.deepEqual([link(w).state, link(w).own], ['asked', 'Email'], 'nor does stopping it and starting again');
    assert.match((await page(w, '/links')).text, /wants to read[^]*everybody only their own, by the column Email/);
    assert.equal((await change(w, '/links', [['action', 'link-allow'], ['aud', APP], ['set', '1'], ['rows-was', was(w)], ['own', '=Email'], ['seers', JAN], ['column', 'Days']])).status, 303); await w.call(APP2, 'publish', 'Holidays', HOLIDAYS); assert.deepEqual([(await days(w, JAN)).length, await days(w, JANA)], [9, [5, 2]], 'chosen together with the columns');
  },
  'own rows: without the column with the e-mail nobody gets anything and an administrator hears it once': async (w) => {
    await lent(w, '=Email', JAN); const other = { columns: ['Mail', 'Name', 'Days'], rows: HOLIDAYS.rows };
    for (const table of [other, HOLIDAYS, other]) await w.call(APP2, 'publish', 'Holidays', table);
    for (const email of [JANA, JAN]) assert.deepEqual(await read(w, await signed(w, email)), { error: 'broken' });
    assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'source-lost' AND json_extract(facts, '$.id') = 'rows'").length, 1); assert.match((await page(w)).text, /Faktury: an app lost the column with the e-mail[^]*not in &quot;Holidays&quot; any more/);
    const { text } = await page(w, '/links'); assert.match(text, /The column Email, by which everybody saw only their own, is not in the table/); assert.match(text, /<option value="\?" selected>/, 'the first choice is not "everybody"');
    assert.equal((await allow(w, ['Name'])).status, 400, 'one tap does not allow it'); assert.equal((await choose(w, '=Mail')).status, 303); assert.deepEqual(await days(w, JANA), [5, 2]);
    await w.call(APP2, 'publish', 'Holidays', { ...other, columns: ['MAIL', 'Name', 'Days'] }); assert.deepEqual(await days(w, JANA), [5, 2], 'a capital letter is the same name');
  },
  'own rows: a file is the same: the column renamed or not confirmed any more stops it': async (w) => {
    const { excel } = await import('./office-links.mjs'), { back } = await connected(w); w.ms.bytes = await excel(w, [['Email', 'Days'], [JANA, 5], [JAN, 7]]); await back(); await confirm(w, ['Email', 'Days'], { top: '0' });
    await w.call(APP, 'ask', '1', { columns: ['Days'] }); await allow(w, ['Days']); await jobs(w); assert.equal((await choose(w, '=Email')).status, 303);
    const mine = async () => read(w, await signed(w), APP, '1'), put = async (list) => { w.clock += 15 * 60_000; w.ms.tag = `t${w.clock}`; w.ms.bytes = await excel(w, list); await jobs(w); }; assert.deepEqual((await mine()).rows, [[5]]);
    await put([['Who', 'Days'], [JANA, 5]]); assert.deepEqual(await mine(), { error: 'broken' }); assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'source-lost'").length, 1);
    await put([['Days', 'Email'], [6, JANA], [7, JAN]]); assert.deepEqual((await mine()).rows, [[6]], 'the column may move');
    await confirm(w, ['Days'], { top: '0' }); await jobs(w); assert.deepEqual(await mine(), { error: 'broken' }); assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'source-lost' AND json_extract(facts, '$.id') = 'rows'").length, 1);
    // without names of columns a letter would follow the place, not the person
    await confirm(w, ['A', 'B'], { top: '-1' }); await allow(w, ['B']); assert.equal((await choose(w, '=A')).status, 400); w.db.sqlite.exec("UPDATE links SET own = 'A'"); await jobs(w); assert.deepEqual(await mine(), { error: 'broken' }); const { text } = await page(w, '/links'); assert.match(text, /does not work for this file/); assert.ok(!text.includes('value="=A"'));
  },
  'own rows: a second column of the same name gives nobody the rows of another person': async (w) => {
    const { excel } = await import('./office-links.mjs'), { back } = await connected(w), csv = (list) => new TextEncoder().encode(list.map((r) => r.join(';')).join('\r\n')); w.ms.bytes = await excel(w, [['Email', 'Days'], [JANA, 5], [JAN, 7]]); await back(); await confirm(w, ['Email', 'Days'], { top: '0' });
    await w.call(APP, 'ask', '1', { columns: ['Days'] }); await allow(w, ['Days']); await jobs(w); assert.equal((await choose(w, '=Email')).status, 303);
    const mine = async () => read(w, await signed(w), APP, '1'), told = () => w.db.rows("SELECT facts FROM notices WHERE json_extract(facts, '$.twice') = 'Email'").length, put = async (bytes) => { w.clock += 15 * 60_000; w.ms.tag = `t${w.clock}`; w.ms.bytes = bytes; await jobs(w); };
    for (const head of [['Email', 'Email', 'Days'], [' eMAIL', 'Email', 'Days'], ['Email', 'Days', 'EMAIL ']]) { // the e-mail of a manager put in from the left, in other letters, from the right
      await put(await excel(w, [head, head.map((h, i) => (/mail/i.test(h) ? (i === 0 ? JAN : JANA) : 5))])); assert.deepEqual([await mine(), told()], [{ error: 'broken' }, 1], head.join());
      w.clock += 15 * 60_000; w.ms.tag = `t${w.clock}`; await jobs(w); assert.equal(told(), 1, 'said once');
      await put(await excel(w, [['Email', 'Days'], [JANA, 5], [JAN, 7]])); assert.deepEqual((await mine()).rows, [[5]], 'one again, and it works by itself');
    }
    await put(await excel(w, [['Email', 'Email', 'Days'], [JAN, JANA, 5]])); const { text } = await page(w, '/links'); assert.match(text, /The column Email is in the table more than once/); assert.ok(!text.includes('value="=Email"')); assert.match((await page(w, '/')).text, /has more columns Email/);
    assert.equal((await choose(w, '=Email')).status, 400); assert.equal((await choose(w, '')).status, 303); assert.deepEqual((await mine()).rows, [[5]], 'everybody sees everything: as before');
    const late = await choose(w, '=Email'); assert.equal(late.status, 400); assert.match(late.text, /more than once/); assert.equal(link(w).own, '');
    const { tableOf, readGrid } = await load(w, 'tabular.mjs'), grid = async (list) => (await readGrid(csv(list), { csv: true })).rows; // CSV goes the same way
    assert.deepEqual(tableOf(await grid([['Email', 'Days', 'Email'], ['a@x.example', '5', 'b@x.example']]), ['Email', 'Days'], 0).twice, ['Email']); assert.deepEqual(tableOf(await grid([['Email', 'Days'], ['a@x.example', '5']]), ['Email', 'Days'], 0).twice, []);
  },
  'own rows: a file read before we looked for a second column gives nothing until it is read again': async (w) => {
    const old = createDb(w.starters, { until: '0019' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old;
    const { excel } = await import('./office-links.mjs'), { back } = await connected(w), mine = async () => read(w, await signed(w), APP, '1'); w.ms.bytes = await excel(w, [['Email', 'Email', 'Days'], [JANA, JAN, 5]]); await back(); await confirm(w, ['Email', 'Days'], { top: '0' });
    await w.call(APP, 'ask', '1', { columns: ['Days'] }); await allow(w, ['Days']); await jobs(w); w.clock += 900_000; await jobs(w); assert.deepEqual((await mine()).rows, [[5]]); assert.notEqual(old.rows('SELECT mark FROM sources')[0].mark, '', 'it would not be read again by itself');
    old.migrate('0019_own_rows.sql'); assert.deepEqual((await mine()).rows, [[5]], 'everybody sees everything: as before'); assert.equal((await choose(w, '=Email')).status, 303); assert.deepEqual(await mine(), { error: 'empty' }); assert.match((await page(w, '/links')).text, /The file is being read again now, until then the app gets nothing/);
    w.clock += 300_000; await jobs(w); assert.deepEqual(await mine(), { error: 'broken' }); assert.equal(w.db.rows("SELECT * FROM notices WHERE json_extract(facts, '$.twice') = 'Email'").length, 1, 'the file is the same, it was read again all the same');
  },
  'own rows: a choice from an older page never lands in the form of another connection': async (w) => {
    await lent(w); await w.call(APP2, 'publish', 'Plans', { columns: ['Email', 'Plan'], rows: [[JANA, 'x']] }); await w.call(APP, 'ask', '2'); const plans = (action, more) => change(w, '/links', [['action', action], ['aud', APP], ['set', '2'], ...more]);
    await plans('link-allow', [['column', 'Plan']]); const seen = '["",[]]', holds = /<option value="=Email" selected>/, safe = async (res, why) => { assert.equal(res.status, 400, why); assert.match(res.text, holds, why); assert.ok(!/<option value="" selected>/.test(res.text), why); };
    await plans('link-stop', []); await safe(await plans('link-rows', [['own', ''], ['seers', ''], ['rows-was', seen]]), 'the other one was stopped meanwhile: a second tap must not open the holidays');
    await plans('link-make', []); { const res = await plans('link-rows', [['own', ''], ['seers', ''], ['rows-was', seen]]); assert.equal(res.status, 400, 'it only waits'); assert.match(res.text, holds); } await plans('link-stop', []);
    await plans('link-make', []); await plans('link-allow', [['column', 'Plan'], ['own', '=Email'], ['seers', ''], ['rows-was', seen]]); await plans('link-stop', []); await plans('link-make', []); const old = await plans('link-allow', [['own', ''], ['seers', ''], ['rows-was', seen]]); assert.equal(old.status, 400); assert.match(old.text, /Somebody has changed who will see which rows/, 'also with no column ticked'); await plans('link-stop', []);
    const { refill } = await load(w, 'ui.mjs'), form = (set) => `<form><input type="hidden" name="action" value="link-rows"><input type="hidden" name="aud" value="${APP}"><input type="hidden" name="set" value="${set}"><textarea name="seers">old</textarea></form>`, sent = [['aud', APP], ['set', '2'], ['seers', 'new']];
    assert.equal(refill(form(1), 'link-rows', sent), form(1)); assert.match(refill(form(2), 'link-rows', sent), />new</);
    w.db.sqlite.exec("CREATE TRIGGER down BEFORE UPDATE OF own ON links BEGIN SELECT RAISE(ABORT, 'down'); END"); await safe(await choose(w, ''), 'after a fault the page shows what holds'); w.db.sqlite.exec('DROP TRIGGER down'); assert.equal(link(w).own, 'Email'); assert.ok(w.logs.some((l) => l.includes('change-failed')));
  },
  'own rows: in a list a name that leads to another column waits for an administrator': async (w) => {
    await lent(w); const at = new Date(w.clock).toISOString(), keys = (mail) => JSON.stringify({ Email: mail, Days: 'k2' });
    w.db.sqlite.prepare("INSERT INTO sources (id, kind, what, name, place, names, keys, state, at, actor) VALUES (5, 'notion', 'list', 'Base', '{}', '[\"Email\",\"Days\"]', ?, 'ok', ?, ?)").run(keys('k1'), at, OWNER);
    w.db.sqlite.exec(`INSERT INTO sets (id, source, name, columns, at) VALUES (9, 5, 'Base', '["Email","Days"]', 'x'); INSERT INTO links (aud, set_id, columns, state, at, actor, own) VALUES ('${APP}', 9, '["Days"]', 'allowed', 'x', 'x', 'Email')`);
    const save = (mail) => change(w, '/source?id=5', [['action', 'source-names'], ['id', '5'], ['shown', shownNow(w, 5)], ['top', '0'], ['column', 'Email'], ['column', 'Days'], ['key', JSON.stringify(['Email', mail])], ['key', JSON.stringify(['Days', 'k2'])]]), state = () => w.db.rows('SELECT state FROM links WHERE set_id = 9')[0].state;
    assert.equal((await save('k1')).status, 303); assert.equal(state(), 'allowed'); assert.equal((await save('k3')).status, 303); assert.equal(state(), 'asked', 'the e-mail of somebody else, for example of the boss');
    w.db.sqlite.exec("UPDATE links SET state = 'allowed', own = '' WHERE set_id = 9"); const { prepare } = w.db; let hit = 0; w.db.prepare = (sql) => { if (sql.startsWith('SELECT l.id, l.columns FROM links')) { hit += 1; w.db.sqlite.exec("UPDATE links SET own = 'Email' WHERE set_id = 9"); } return prepare.call(w.db, sql); };
    await save('k4'); w.db.prepare = prepare; assert.equal(hit, 1); assert.equal(state(), 'asked', 'another administrator has chosen that column at the very moment');
  },
  'own rows: a file of a folder is opened only for whoever may see its row': async (w) => {
    await lent(w); w.db.sqlite.exec(`INSERT INTO sources (id, kind, what, name, place, names, state, at, actor) VALUES (5, 'google', 'files', 'Slips', '{"folder":true}', '["Name","Content"]', 'ok', 'x', 'x'); INSERT INTO sets (id, source, name, columns, rows, at, twice) VALUES (9, 5, 'Slips', '["Name","Content"]', 2, 'x', '[]');
      INSERT INTO links (aud, set_id, columns, state, at, actor, own) VALUES ('${APP}', 9, '["Name","Content"]', 'allowed', 'x', 'x', 'Name'); INSERT INTO set_rows VALUES (9, 0, '[["${JANA}","t1"],["${JAN}","t2"]]')`);
    for (const call of ['open', 'text']) { assert.deepEqual(await w.call(APP, call, 'Slips', 't1'), SIGN, call); assert.deepEqual(await w.call(APP, call, 'Slips', 't2', { signIn: await signed(w) }), { error: 'not-allowed' }, 'of a colleague'); assert.notDeepEqual(await w.call(APP, call, 'Slips', 't1', { signIn: await signed(w) }), SIGN); }
  },
  'own rows: sensitive data come with the advice, the papers for IT say which way it is': async (w) => {
    await lent(w, ''); const paper = async (lang = 'en') => (await w.admin({ action: 'papers' }, { path: '/papers', headers: { ...EN, 'Accept-Language': lang } })).text(), tip = /We recommend &quot;only their own&quot;/;
    assert.doesNotMatch((await page(w, '/links')).text, tip); w.db.sqlite.prepare("INSERT INTO cards (aud, sensitive, updated_at) VALUES (?, 1, 'x') ON CONFLICT (aud) DO UPDATE SET sensitive = 1").run(APP2); assert.match((await page(w, '/links')).text, tip);
    assert.match(await paper(), /Faktury reads Sklad: Holidays: Name, Days<[^]*Faktury, Sklad: Holidays\. Rows: everybody the app lets in may get all of them/); await choose(w, '=Email', JAN); assert.doesNotMatch((await page(w, '/links')).text, tip);
    assert.match(await paper(), /Faktury, Sklad: Holidays\. Rows: everybody only their own, by the column Email\. All of them are seen by: jan@ucetni\.example\./); for (const lang of ['cs', 'de']) assert.doesNotMatch(await paper(lang), /undefined|\{\w+\}/);
    for (const lang of ['cs', 'de']) assert.doesNotMatch((await page(w, '/links', { headers: { 'Accept-Language': lang } })).text, /undefined|\{\w+\}/);
  },
  'own rows: an older database reads as before; a table that got lost is no older database': async (w) => {
    const old = createDb(w.starters, { until: '0019' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await lent(w, '');
    assert.equal((await read(w)).rows.length, 9); const { text } = await page(w, '/links'); assert.match(text, /Faktury reads: Sklad: Holidays/); assert.ok(!text.includes('name="own"') && !text.includes('rows-was')); await change(w, '/links', { action: 'link-stop', aud: APP, set: 1 }); assert.deepEqual(await read(w), { error: 'not-allowed' });
    await change(w, '/links', { action: 'link-make', aud: APP, set: 1 }); await allow(w, ['Name']); await w.call(APP2, 'publish', 'Holidays', HOLIDAYS); old.migrate('0019_own_rows.sql'); assert.equal((await read(w)).rows.length, 9); await choose(w, '=Email'); assert.deepEqual(await read(w), SIGN);
    old.sqlite.exec('DROP TABLE link_all'); assert.deepEqual(await read(w), { error: 'failed' });
  },
};
