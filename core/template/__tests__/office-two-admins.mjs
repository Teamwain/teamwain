// T264 (#1598): two administrators at once never overwrite each other, and going back in time never says what is not true. Cloudflare and Microsoft are made up.
import assert from 'node:assert/strict';
import { APP, OWNER, createDb } from './internal-helpers.mjs';
import { PETR, change, page, shownNow, shownOn } from './office-base.mjs';
import { seenNow, withStorage } from './office-backups.mjs';
import { allow, confirm, connected, jobs } from './office-links.mjs';

const MINUTE = 60_000, AT = `/app?id=${APP}`, BACK = `/data-back?id=${APP}`, TO = '2026-12-28T05:00:00.000Z', CF = 'api.cloudflare.com';
const value = (text, action, name) => new RegExp(`name="action" value="${action}"(?:(?!</form>)[^])*?name="${name}" value="([^"]*)"`).exec(text)?.[1];
const restores = (w) => w.cf.log.filter((l) => l.startsWith('time_travel/restore'));
/** Two administrators, the database of an app, the middle of a day. `once(fn)` = runs while Cloudflare is doing the next thing. */
async function two(w) {
  await withStorage(w); await w.admin({ action: 'add', email: PETR, role: 'admin' }); w.clock = Date.UTC(2026, 11, 28, 13, 0); w.cf.log.length = 0;
  const real = w.net[CF]; w.cfReal = real;
  w.once = (fn) => { w.net[CF] = async (...a) => { w.net[CF] = real; return fn(() => real(...a)); }; };
  w.back = async (email = OWNER, text) => change(w, `${BACK}&to=${TO}`, { action: 'data-back', aud: APP, to: TO, seen: value(text ?? (await page(w, `${BACK}&to=${TO}`, { email })).text, 'data-back', 'seen') }, { email });
  w.undo = async (email = OWNER, text, at = AT) => { const from = text ?? (await page(w, AT, { email })).text; return change(w, at, { action: 'data-undo', id: value(from, 'data-undo', 'id'), held: value(from, 'data-undo', 'held') }, { email }); };
  w.returns = () => w.db.rows('SELECT * FROM returns ORDER BY id'); w.did = () => w.db.rows("SELECT action FROM history WHERE action LIKE 'data-%' ORDER BY id").map((r) => r.action);
  return w;
}
const down = (w, sql) => w.db.sqlite.exec(`CREATE TRIGGER down BEFORE ${sql} BEGIN SELECT RAISE(ABORT, 'down'); END`), up = (w) => w.db.sqlite.exec('DROP TRIGGER down');
/** Cloudflare does it and only then answers with a fault of the server. */
const doneButFault = (status) => async (go) => { await go(); return Response.json({ success: false, errors: [{ code: 7500 }] }, { status }); };
const lost = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); };

export const TWO_SCENARIOS = {
  'two: a return is undone once, also when two administrators tap at the same moment or one of them later': async (w) => {
    await two(w); assert.equal((await w.back()).to, AT); const { text } = await page(w, AT, { email: PETR }); let second, seen;
    w.once(async (go) => { second = await w.undo(PETR, text); seen = (await page(w, AT)).text; return go(); });
    assert.equal((await w.undo()).to, AT); assert.equal(second.status, 400); assert.match(second.text, /Something has been done with the data of this app since the page was opened, so nothing happened now/); assert.match(seen, /being undone right now/); assert.doesNotMatch(seen, /value="data-undo"/);
    assert.equal(restores(w).length, 2, 'there and back'); assert.equal((await w.undo(PETR, text)).status, 400); assert.equal(restores(w).length, 2, 'what people did since stays'); assert.equal((await change(w, AT, { action: 'data-undo', id: 1, held: w.returns()[0].held_at })).status, 400, 'nor when it knows who held it'); assert.equal(restores(w).length, 2); assert.deepEqual(w.did(), ['data-back', 'data-undo']);
  },
  'two: a refusal of Cloudflare lets the undo go again at once, a fall in the middle after minutes and never silently': async (w) => {
    await two(w); await w.back(); w.cf.status = 400; assert.match((await w.undo()).text, /the data stayed as they are/); assert.equal(w.returns()[0].held_at, null); w.cf.status = 200;
    const { text } = await page(w, AT); w.once(lost); const unsure = await w.undo(); assert.equal(unsure.status, 400); assert.match(unsure.text, /we do not know whether it was undone/); assert.doesNotMatch(unsure.text, /stayed as they are/);
    assert.equal((await w.undo(PETR, text)).status, 400, 'held'); w.clock += 6 * MINUTE; const later = (await page(w, AT)).text; assert.match(later, /Somebody began to undo the return[^]*what people did in the app after that goes away/);
    const asked = restores(w).length; assert.equal((await w.undo(PETR, text)).status, 400, 'a page that does not know of the try'); assert.equal(restores(w).length, asked); assert.equal((await w.undo(PETR, later)).to, AT, 'not held for ever'); assert.equal(restores(w).length, asked + 1);
  },
  'two: undone but not written down is said so, and it is not done again by an old page': async (w) => {
    await two(w); await w.back(); const { text } = await page(w, AT); down(w, "INSERT ON history WHEN NEW.action = 'data-undo'"); const said = await w.undo(); up(w);
    assert.match(said.text, /It is undone, only writing it down did not work/); w.clock += 6 * MINUTE; assert.equal((await w.undo(PETR, text)).status, 400); assert.equal(restores(w).length, 2);
  },
  'two: data are taken back once, the second administrator hears that somebody was faster': async (w) => {
    await two(w); const { text } = await page(w, `${BACK}&to=${TO}`, { email: PETR }); let second, seen;
    w.once(async (go) => { second = await w.back(PETR); seen = (await page(w, AT)).text; return go(); }); assert.equal((await w.back()).to, AT);
    assert.equal(second.status, 400); assert.match(second.text, /Something has been done with the data/); assert.match(seen, /are going back to[^]*right now/); assert.equal((await w.back(PETR, text)).status, 400, 'a page opened before the first return'); assert.equal(restores(w).length, 1); assert.deepEqual([w.returns().length, w.did()], [1, ['data-back']]);
    assert.equal((await w.back(PETR)).to, AT, 'after another look it goes'); const old = await change(w, AT, { action: 'data-undo', id: 1, held: '' }); assert.equal(old.status, 400, 'only the last return can be undone'); assert.equal(restores(w).length, 2);
  },
  'back: the data are back and the writing fails: the page says the truth and the way back stays': async (w) => {
    await two(w); w.once(async (go) => { assert.deepEqual(w.returns().map((r) => [r.state, r.before]), [['going', new Date(w.clock).toISOString()]], 'written down before'); return go(); });
    down(w, "INSERT ON notices WHEN NEW.kind = 'data-back'"); const said = await w.back(); up(w); assert.equal(said.status, 400); assert.match(said.text, /The data are back, only writing it down did not work[^]*In 5 minutes it can be undone/); assert.doesNotMatch(said.text, /stayed as they are|Nothing/);
    const began = new Date(w.clock).toISOString(); w.clock += 6 * MINUTE; const { text } = await page(w, AT); assert.match(text, /we do not know whether it worked[^]*Undo it/); assert.equal((await w.undo(PETR, text)).to, AT); assert.equal(restores(w).at(-1), `time_travel/restore 1?timestamp=${encodeURIComponent(began)}`, 'to the time just before'); assert.ok(w.returns()[0].undone_at);
  },
  'back: no answer is no "nothing has changed"; a refusal leaves nothing behind; a fall before the question changes nothing': async (w) => {
    await two(w); for (const answer of [lost, async () => new Response('<html>', { status: 502 }), async () => new Response('half', { status: 200 })]) { w.once(answer); const said = await w.back(); assert.match(said.text, /we do not know whether the data came back/); assert.equal(w.returns().at(-1).state, 'going'); w.clock += 6 * MINUTE; }
    const n = w.returns().length; w.cf.status = 400; assert.match((await w.back()).text, /the data stayed as they are/); assert.equal(w.returns().length, n); w.cf.status = 200;
    const asked = restores(w).length; down(w, 'INSERT ON returns'); assert.match((await w.back()).text, /the data stayed as they are/); up(w); assert.equal(restores(w).length, asked, 'nothing written down, nothing asked');
    const { CORE } = w.adminEnv; w.adminEnv.CORE = { ...CORE, restore: lost, undo: lost }; assert.match((await w.back()).text, /we do not know whether the data came back/); assert.match((await w.undo()).text, /we do not know whether it was undone/); w.adminEnv.CORE = CORE;
    w.once(async () => Response.json({ success: true, result: {} })); assert.equal((await w.back()).to, AT, 'done, only without a mark'); assert.deepEqual([w.returns().at(-1).state, w.returns().at(-1).before], ['done', new Date(w.clock).toISOString()]);
  },
  'back: the returns from before this change stay and can be undone': async (w) => {
    const old = createDb(w.starters, { until: '0026' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await two(w);
    old.sqlite.prepare("INSERT INTO returns (aud, at, actor, to_time, before) VALUES (?, ?, 'x', ?, 'mark-1'), (?, ?, 'x', ?, 'mark-2')").run(APP, TO, TO, APP, TO, TO); old.sqlite.prepare('UPDATE returns SET undone_at = ? WHERE id = 1').run(TO); const was = w.returns();
    assert.match((await page(w, AT)).text, /The data are back from[^]*Undo it/, 'the page works before the migration'); old.migrate('0026_returns.sql'); assert.deepEqual(w.returns(), was.map((r) => ({ ...r, state: 'done', held_at: null })));
    assert.equal((await w.undo()).to, AT); assert.equal(restores(w).at(-1), 'time_travel/restore 1?bookmark=mark-2');
  },
  'source: a page opened before another administrator changed the choice brings nothing back': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price', 'From']); await jobs(w); await w.call(APP, 'ask', '1'); await allow(w, ['Item', 'Price']); await jobs(w); await w.admin({ action: 'add', email: PETR, role: 'admin' });
    const old = shownOn((await page(w, '/source?id=1')).text); assert.equal(old, shownNow(w)); await confirm(w, ['Item']); await jobs(w); const columns = async () => (await w.call(APP, 'read', '1')).columns, held = () => JSON.stringify([w.db.rows('SELECT * FROM sources'), w.db.rows('SELECT * FROM sets'), w.db.rows('SELECT * FROM history')]); assert.deepEqual(await columns(), ['Item']);
    const kept = held();
    for (const [lang, said] of Object.entries({ cs: /mezitím změnil někdo jiný, proto se nic neuložilo/, en: /Somebody else has changed the choice of columns[^]*nothing was saved/, de: /deshalb wurde nichts gespeichert/ })) { const res = await w.admin([['action', 'source-names'], ['id', '1'], ['top', '1'], ['shown', old], ['column', 'Item'], ['column', 'Price']], { path: '/source?id=1', email: PETR, headers: { 'Accept-Language': lang } }), text = await res.text(); assert.equal(res.status, 400); assert.match(text, said); assert.doesNotMatch(text, /value="Price" checked/, 'the page shows what holds now'); }
    assert.equal((await confirm(w, ['Item', 'Price'], { shown: '' })).status, 400, 'a page that does not say what it showed'); await jobs(w); assert.equal(held(), kept); assert.deepEqual(await columns(), ['Item']);
    for (const sql of ['sensitive = 1', 'top = 0', "place = json_set(place, '$.item', 'ELSE')"]) { const shown = shownNow(w), [now] = w.db.rows('SELECT sensitive, top, place FROM sources'); w.db.sqlite.exec(`UPDATE sources SET ${sql}`); assert.equal((await confirm(w, ['Item', 'Price'], { shown })).status, 400, sql); assert.equal(w.db.rows('SELECT names FROM sources')[0].names, '["Item"]'); w.db.sqlite.prepare('UPDATE sources SET sensitive = ?, top = ?, place = ?').run(...Object.values(now)); }
  },
  'source: the choice changed between the look and the writing: the slower administrator writes nothing': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item']); const { prepare } = w.db;
    for (const [what, sql] of [['choice', `names = '["From"]'`], ['mark', 'sensitive = 1'], ['row', 'top = top + 1'], ['place', "place = json_set(place, '$.item', 'ELSE')"]]) {
      let once = false; const history = w.db.rows('SELECT * FROM history').length; w.db.prepare = function (q) { if (!once && /^SELECT json\(CASE WHEN EXISTS \(SELECT 1 FROM sources/.test(q)) { once = true; w.db.sqlite.exec(`UPDATE sources SET ${sql}`); } return prepare.call(this, q); };
      const said = await confirm(w, ['Item', 'Price']); w.db.prepare = prepare; assert.ok(once, what); assert.equal(said.status, 400, what); assert.match(said.text, /Somebody else has changed/); assert.equal(w.db.rows('SELECT names FROM sources')[0].names, '["From"]'); assert.equal(w.db.rows('SELECT * FROM history').length, history);
    }
    // the faster one comes after our choice is written and before the names of the table are
    let late = false; w.db.prepare = function (q) { if (!late && /^UPDATE sets SET name/.test(q)) { late = true; w.db.sqlite.exec(`UPDATE sources SET names = '["From"]'; UPDATE sets SET columns = '["From"]'`); } return prepare.call(this, q); };
    await confirm(w, ['Item', 'Price']); w.db.prepare = prepare; assert.ok(late); assert.equal(w.db.rows('SELECT columns FROM sets')[0].columns, '["From"]');
  },
  'fault: a fault of the server after the work is done is no "nothing has happened"; the way back stays and nobody goes back twice': async (w) => {
    await two(w); for (const status of [500, 504]) {
      const n = restores(w).length; w.once(doneButFault(status)); const said = await w.back(); assert.match(said.text, /we do not know whether the data came back/); assert.doesNotMatch(said.text, /stayed as they are/); assert.equal(w.returns().at(-1).state, 'going'); w.clock += 6 * MINUTE;
      const { text } = await page(w, AT, { email: PETR }); w.once(doneButFault(status)); assert.match((await w.undo()).text, /we do not know whether it was undone/); assert.equal((await w.undo(PETR, text)).status, 400); w.clock += 6 * MINUTE; assert.equal((await w.undo(PETR, text)).status, 400, 'the old page'); assert.equal(restores(w).length, n + 2, `${status}: there and back once`);
    }
  },
  'again: after "something has been done" and "we do not know" the page shows the last return, not the same button': async (w) => {
    await two(w); const { text } = await page(w, `${BACK}&to=${TO}`, { email: PETR }); w.once(doneButFault(500)); const unsure = await w.back();
    assert.match(unsure.text, /are going back to[^]*right now/); assert.doesNotMatch(unsure.text, /value="data-back"/); assert.doesNotMatch((await page(w, `${BACK}&to=${TO}`)).text, /value="data-back"/, 'nor while it goes'); const own = await w.back(OWNER, text); assert.equal(own.status, 400); assert.doesNotMatch(own.text, /value="data-back"|[Aa]nother administrator/);
    w.clock += 6 * MINUTE; const late = await w.back(PETR, text); assert.match(late.text, /we do not know whether it worked[^]*Undo it/); assert.doesNotMatch(late.text, /value="data-back"/); assert.equal((await w.undo(PETR, late.text)).to, AT, 'undone from there');
    const old = (await page(w, `${BACK}&to=${TO}`, { email: PETR })).text; assert.equal((await w.back()).to, AT); const asked = restores(w).length, second = await w.back(PETR, old); assert.match(second.text, /The data are back from[^]*Undo it/); assert.doesNotMatch(second.text, /value="data-back"/); assert.equal(restores(w).length, asked);
    assert.match((await page(w, `${BACK}&to=${TO}`, { email: PETR })).text, /The data are back from[^]*value="data-back"/, 'who really wants another return reads about the first one');
    for (const [lang, said] of Object.entries({ cs: /od otevření stránky už něco dělalo/, de: /seit dem Öffnen der Seite schon etwas gemacht/ })) assert.match((await change(w, `${BACK}&to=${TO}`, { action: 'data-back', aud: APP, to: TO, seen: 'x' }, { headers: { 'Accept-Language': lang } })).text, said);
  },
  'older: after an undo that was refused or is not sure the page of the app offers no button, not even for the return before': async (w) => {
    await two(w); await w.back(); await w.back(); assert.equal(w.returns().length, 2); const { text } = await page(w, AT, { email: PETR }); assert.equal(value(text, 'data-undo', 'id'), '2'); assert.equal((await w.undo()).to, AT);
    const none = (said, asked, what) => { assert.equal(said.status, 400, what); assert.doesNotMatch(said.text, /value="data-undo"/, what); assert.ok(said.text.includes(`href="${AT}">Open the page of the app again`), what); assert.equal(restores(w).length, asked, what); };
    const n = restores(w).length, said = await w.undo(PETR, text); none(said, n, 'moved'); assert.match(said.text, /so nothing happened now[^]*The data are back from/); assert.equal(w.returns()[0].undone_at, null);
    const { CORE } = w.adminEnv; for (const error of ['undo-unsure', 'undo-unsaved']) { w.adminEnv.CORE = { ...CORE, undo: async () => ({ error }) }; none(await w.undo(), n, error); } w.adminEnv.CORE = CORE;
    const again = await page(w, AT, { email: PETR }); assert.doesNotMatch(again.text, /Open the page of the app again/); assert.equal(value(again.text, 'data-undo', 'id'), '1'); assert.equal((await w.undo(PETR, again.text)).to, AT, 'a page opened again undoes the older one too'); assert.equal(restores(w).length, n + 1);
    for (const [fails, says] of [[async (go) => { await go(); throw new Error('x'); }, /we do not know whether it was undone/], [async (go) => { down(w, 'UPDATE OF undone_at ON returns'); return go(); }, /only writing it down did not work/]]) {
      await w.back(); await w.back(); const asked = restores(w).length; w.once(fails); const end = await w.undo(); w.db.sqlite.exec('DROP TRIGGER IF EXISTS down'); none(end, asked + 1, String(says)); assert.match(end.text, says); w.clock += 6 * MINUTE;
    }
  },
  'older too: nor does the page with the return of data, with a time in its address or without; after a return that was refused it still offers the way back': async (w) => {
    await two(w); await w.back(); const sure = `${BACK}&to=${TO}`, { CORE } = w.adminEnv;
    const none = (said, asked, what) => { assert.equal(said.status, 400, what); assert.doesNotMatch(said.text, /value="data-(undo|back)"/, what); assert.ok(said.text.includes(`href="${AT}">Open the page of the app again`), what); assert.equal(restores(w).length, asked, what); };
    for (const at of [sure, BACK]) {
      await w.back(); const { text } = await page(w, sure, { email: PETR }), id = value(text, 'data-undo', 'id'); assert.equal(id, String(w.returns().length)); assert.equal((await w.undo()).to, AT);
      const n = restores(w).length, said = await w.undo(PETR, text, at); none(said, n, at); assert.match(said.text, /so nothing happened now[^]*The data are back from/, 'the older return is said');
      for (const error of ['undo-unsure', 'undo-unsaved']) { w.adminEnv.CORE = { ...CORE, undo: async () => ({ error }) }; none(await w.undo(PETR, undefined, at), n, `${at} ${error}`); } w.adminEnv.CORE = CORE;
      const refused = await change(w, at, { action: 'data-back', aud: APP, to: TO, seen: 'x' }, { email: PETR }); assert.equal(refused.status, 400); assert.equal(value(refused.text, 'data-undo', 'id'), '1', 'a refused return'); assert.doesNotMatch(refused.text, /Open the page of the app again/); assert.equal(w.returns()[0].undone_at, null);
    }
    assert.equal((await w.undo(PETR, (await page(w, AT, { email: PETR })).text)).to, AT, 'a page opened again undoes the older one');
  },
  'refused: a 4xx without JSON is a refusal: nothing has happened and nothing stays behind': async (w) => {
    await two(w); w.once(async () => new Response('<html>', { status: 400 })); assert.match((await w.back()).text, /the data stayed as they are/); assert.equal(w.returns().length, 0);
    await w.back(); w.once(async () => new Response('<html>', { status: 429 })); assert.match((await w.undo()).text, /the data stayed as they are/); assert.equal(w.returns()[0].held_at, null);
  },
  'seen: a page that does not say what it showed takes nothing back': async (w) => {
    await two(w); const said = await change(w, `${BACK}&to=${TO}`, { action: 'data-back', aud: APP, to: TO }); assert.equal(said.status, 400); assert.match(said.text, /Something has been done/);
    assert.deepEqual(await w.adminEnv.CORE.restore({ aud: APP, to: TO, actor: OWNER }), { error: 'moved' }); assert.deepEqual([restores(w).length, w.returns().length], [0, 0]);
  },
  'free: nothing begins while the data are being taken back or that is being undone, whatever the asking one knows': async (w) => {
    await two(w); const { CORE } = w.adminEnv, moved = { error: 'moved' }, got = []; let middle;
    w.once(async (go) => { got.push(await CORE.undo({ id: 1, actor: PETR, held: '' })); return go(); }); assert.equal((await w.back()).to, AT); assert.deepEqual(got, [moved], 'an undo of what is still going'); assert.equal(restores(w).length, 1);
    w.once(async (go) => { middle = seenNow(w); got.push(await CORE.restore({ aud: APP, to: TO, actor: PETR, seen: middle }), await CORE.undo({ id: 1, actor: PETR, held: w.returns()[0].held_at })); return go(); }); assert.equal((await w.undo()).to, AT);
    assert.deepEqual(got, [moved, moved, moved]); assert.deepEqual([restores(w).length, w.returns().length], [2, 1]);
    assert.deepEqual(await CORE.restore({ aud: APP, to: TO, actor: PETR, seen: middle }), moved, 'seen before the end of the undo'); assert.equal(restores(w).length, 2);
  },
  'held: a try to undo makes an open page of a return old, and a refusal after it does not hide it': async (w) => {
    await two(w); await w.back(); const { text } = await page(w, `${BACK}&to=${TO}`, { email: PETR }); w.once(lost); await w.undo(); w.clock += 6 * MINUTE; const n = restores(w).length;
    assert.equal((await w.back(PETR, text)).status, 400); assert.equal(restores(w).length, n); const held = w.returns()[0].held_at; assert.ok(held);
    w.cf.status = 400; assert.match((await w.undo()).text, /the data stayed as they are/); w.cf.status = 200; assert.equal(w.returns()[0].held_at, held, 'the try before is still said'); assert.match((await page(w, AT)).text, /Somebody began to undo the return/);
  },
  'written: the end is written down on the second try': async (w) => {
    await two(w); const { batch } = w.db; let fell = 0; const failOnce = async (go) => { w.db.batch = async () => { fell += 1; w.db.batch = batch; throw new Error('down'); }; return go(); };
    w.once(failOnce); assert.equal((await w.back()).to, AT); assert.equal(w.returns()[0].state, 'done'); w.once(failOnce); assert.equal((await w.undo()).to, AT); assert.ok(w.returns()[0].undone_at); assert.equal(fell, 2); assert.deepEqual(w.did(), ['data-back', 'data-undo']);
  },
};
