// T191 (#1397): a table that suddenly looks wrong is said to the administrator once, and the apps get the data all the same. Invented companies, people and data only.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, createDb } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';
import { allow, confirm, connected, excel, jobs } from './office-links.mjs';

const TITLE = 'Sklad: Orders', DAY = 86_400_000, HEAD = ['Customer', 'Price'];
const load = (w) => import(join(w.starters, 'web-internal-people/src/office/shape.mjs'));
const orders = (n, from = 0) => Array.from({ length: n }, (_, i) => [`Customer ${from + i}`, 100 + i]);
const publish = (w, rows, columns = HEAD) => w.call(APP2, 'publish', 'Orders', { columns, rows });
const read = (w) => w.call(APP, 'read', TITLE);
const said = (w, kind = 'source-strange') => w.db.rows('SELECT facts, urgent, aud FROM notices WHERE kind = ? ORDER BY id', kind).map((r) => ({ ...r, facts: JSON.parse(r.facts) }));
const shape = (w) => w.db.rows('SELECT * FROM set_shape')[0], plain = (html) => html.replace(/[\u00a0\u202f]/g, ' ');
const seen = async (w) => /name="action" value="shape-ok"><input type="hidden" name="set" value="1"><input type="hidden" name="seen" value="([^"]*)"/.exec((await page(w)).text)?.[1].replaceAll('&quot;', '"');
const fine = async (w, key, options) => change(w, '/links', { action: 'shape-ok', set: 1, seen: key ?? await seen(w) }, options);
/** Sklad offers its orders and Faktury may read them. */
async function lent(w, rows) { await w.seed(); await publish(w, rows); await w.call(APP, 'ask', '1'); await allow(w, HEAD); await publish(w, rows); }

export const SHAPE_SCENARIOS = {
  'shape: what is a number and what is strange': async (w) => {
    const { RULES, isNumber, shapeOf, strangeIn, usualDays } = await load(w);
    for (const v of [5, -2.5, '5', '1234,50', '1 234,50 Kč', '1\u00a0234,50\u00a0Kč', '1\u202f200', '€ 1,234.50', '1.234.567,8 €', '$12', '1 200,-', '1 200,- Kč', '-3', '−3', '+4', '15 %', "1'200 CHF", '99 CZK', '0,5', '(1 234,50)', '1 234,50-', '-€1.234,50', '($12)', '777 123 456', '+1 234 567,50']) assert.equal(isNumber(v), true, String(v));
    for (const v of ['', ' ', null, true, 'Bolt', '2027-01-01', '1. 2. 2027', '12.10.2027', 'N/A', '12 ks', '5 a 6', 'Kč', '1 2 3', '9'.repeat(41), '+420 777 123 456', '+420777123456', '(viz níže)', '-', '()']) assert.equal(isNumber(v), false, String(v));
    const table = (rows) => shapeOf({ columns: HEAD, rows }), what = (was, now) => strangeIn(table(was), table(now)).map((o) => [o.what, o.column ?? '']);
    assert.deepEqual(table([['a', 1], ['b', 'x'], ['', null], [null, '2,5 Kč']]), { rows: 4, columns: [['Customer', 0.5, 0], ['Price', 0.25, 0.667]] });
    assert.deepEqual([what(orders(100), orders(51)), what(orders(100), orders(50)), what(orders(100), orders(49))], [[], [], [['less', '']]]);
    assert.deepEqual([what(orders(RULES.small), orders(2)), what(orders(RULES.small + 1), orders(2)), what(orders(5), orders(2)), what(orders(5), []), what([], []), what([], orders(3))], [[], [['less', '']], [], [['none', '']], [], []]);
    const priced = (n, price) => orders(10).map((r, i) => [r[0], i < n ? price : r[1]]);
    assert.deepEqual([what(orders(10), priced(5, 'on request')), what(orders(10), priced(6, 'on request')), what(orders(10), priced(10, '1 234,50 Kč'))], [[], [['text', 'Price']], []]);
    assert.deepEqual([what(orders(10), priced(9, null)), what(orders(10), priced(10, ' ')), what(priced(5, null), priced(10, null))], [[], [['empty', 'Price']], []], 'a column that was half empty was not full');
    assert.deepEqual(strangeIn(table(orders(10)), shapeOf({ columns: ['PRICE', 'New'], rows: [['x', null]] })).map((o) => o.what), ['text'], 'the same column in another place; a new one has nothing to compare');
    assert.deepEqual([[7, 7, 7, 7], [1, 1, 1, 3], [7, 7, 7], [7, 7, 7, 8], []].map(usualDays), [7, 3, null, null, null]);
    assert.deepEqual([[1, 1, 1, 1], [1, 1, 1, 1, 1, 1], [1, 1, 3, 1, 8], [1, 9, 1, 3, 1, 8]].map(usualDays), [null, 1, 3, null], 'four working days say nothing about a weekend; one holiday does not switch it off, two do');
  },
  'shape: a table that lost its rows is said once, the app gets the data and hears it too': async (w) => {
    await lent(w, orders(1200)); assert.equal('strange' in await read(w), false); w.clock += DAY;
    for (const n of [3, 3, 2]) await publish(w, orders(n));
    const got = await read(w); assert.deepEqual([got.rows.length, got.strange], [2, true], 'the data are given out all the same');
    assert.equal(said(w).length, 1); assert.deepEqual([said(w)[0].urgent, said(w)[0].aud], [1, APP2]);
    const text = plain((await page(w)).text); assert.match(text, /Orders: yesterday 1,200 rows, today 3\. The apps still get the data/); assert.match(text, /Data look different than before: Sklad: Orders[^]*Before 1,200 rows, now 2\.[^]*It is all right/);
    for (const [lang, words] of [['cs', /Je to v pořádku[^]*Orders: včera 1 200 řádků, dnes 3\./], ['de', /Orders: gestern 1\.200 Zeilen, heute 3\./]]) { const html = plain((await page(w, '/', { headers: { 'Accept-Language': lang } })).text); assert.match(html, words); assert.doesNotMatch(html, /undefined|\{\w+\}/); }
    await publish(w, orders(1100)); assert.equal('strange' in await read(w), false, 'it is back by itself'); assert.equal(await seen(w), undefined); await publish(w, orders(4)); assert.equal(said(w).length, 2, 'another loss is another piece of news'); assert.match(plain((await page(w)).text), /before 1,100 rows, now 4\./, 'the same day is not yesterday');
  },
  'shape: 49 % fewer rows is nothing, 51 % is said once; a small table may lose most of them': async (w) => {
    await lent(w, orders(100)); await publish(w, orders(51)); assert.deepEqual(said(w), []); await publish(w, orders(100)); await publish(w, orders(49)); await publish(w, orders(48)); assert.equal(said(w).length, 1);
    await fine(w); for (const n of [25, 15, 5, 2]) { w.clock += DAY; await publish(w, orders(n)); } assert.equal(said(w).length, 1, 'day by day it may get smaller, and from five rows to two');
  },
  'shape: "it is all right" makes the new shape the right one; only an administrator says it, and only about what the page showed': async (w) => {
    await lent(w, orders(300)); await publish(w, orders(5)); const key = await seen(w); assert.ok(key);
    assert.equal((await fine(w, key, { email: JANA })).status, 403); assert.equal((await fine(w, '')).status, 400); const { shapeOk } = await load(w), { ADMIN } = await import(join(w.starters, 'web-internal-people/src/office/shared.mjs'));
    await w.during(async () => assert.equal(await shapeOk(w.db, JANA, ADMIN, { id: 1, key, at: 'x' }), false, 'asked again inside the change')); assert.equal((await read(w)).strange, true);
    await publish(w, orders(1)); assert.equal((await fine(w, key)).status, 400, 'five rows were shown, one is there: worse than what was confirmed'); assert.notEqual(await seen(w), key);
    await publish(w, []); const late = await fine(w, key); assert.equal(late.status, 400); assert.match(late.text, /It has changed meanwhile/); assert.equal((await read(w)).strange, true, 'a page about five rows says nothing about none');
    assert.equal((await fine(w)).status, 303); assert.equal('strange' in await read(w), false); for (let i = 0; i < 3; i += 1) { w.clock += DAY; await publish(w, []); } assert.equal(said(w).length, 1, 'empty for the season'); assert.equal(await seen(w), undefined);
  },
  'shape: a table cut bit by bit during one day is said too': async (w) => {
    await lent(w, orders(1200)); for (const n of [700, 700]) await publish(w, orders(n)); assert.deepEqual(said(w), []); await publish(w, orders(400)); assert.deepEqual(said(w).map((n) => n.facts.odd), [[{ what: 'less', was: 1200, now: 400 }]]);
    await fine(w); await publish(w, orders(900)); await publish(w, orders(400)); assert.equal(said(w).length, 2, 'compared with the longest one since');
    w.clock += DAY; await publish(w, orders(1000)); const part = (n) => orders(1000).map((r, i) => [r[0], i < n ? 'on request' : r[1]]); await publish(w, part(450)); assert.equal(said(w).length, 2); await publish(w, part(900)); assert.deepEqual(said(w)[2].facts.odd.map((o) => [o.what, o.column]), [['text', 'Price']]);
  },
  'shape: numbers that became text and an emptied column are said with the name of the column': async (w) => {
    await lent(w, orders(30)); await publish(w, orders(30).map((r, i) => [r[0], `${i} 234,50 Kč`])); assert.deepEqual(said(w), [], 'still numbers'); await publish(w, orders(30).map(() => ['', 'on request']));
    assert.deepEqual(said(w)[0].facts.odd.map((o) => [o.what, o.column]), [['empty', 'Customer'], ['text', 'Price']]); assert.match((await page(w)).text, /Orders: the column Customer was filled in, now 100% of it is empty; the column Price held numbers, now 100% of it is text\./);
  },
  'shape: only counts and shares are remembered, never a value': async (w) => {
    const rows = orders(40).map((r, i) => [`Secret${i} Novak`, 987_654 + i]); await lent(w, rows); await publish(w, rows.slice(0, 3)); await publish(w, [['Hidden Maly', 'astma']]);
    const kept = JSON.stringify([w.db.rows('SELECT * FROM set_shape'), w.db.rows('SELECT * FROM notices')]); assert.doesNotMatch(kept, /Secret|Novak|9876|Hidden|Maly|astma/); assert.match(kept, /Customer/);
    for (const text of [shape(w).good, shape(w).now]) { const { rows: n, columns } = JSON.parse(text); assert.equal(typeof n, 'number'); for (const [name, ...shares] of columns) { assert.ok(HEAD.includes(name)); assert.equal(shares.length, 2); assert.ok(shares.every((s) => s >= 0 && s <= 1)); } }
  },
  'shape: a file is watched the same way; what an administrator has just confirmed is a new beginning': async (w) => {
    const { back } = await connected(w), put = async (rows, days = 1) => { w.clock += days * DAY; w.ms.tag = `t${w.clock}`; w.ms.bytes = await excel(w, [['Item', 'Price'], ...rows]); await jobs(w); }, file = (n) => Array.from({ length: n }, (_, i) => [`Bolt ${i}`, i + 1]);
    await back(); await confirm(w, ['Item', 'Price']); await w.call(APP, 'ask', '1'); await allow(w, ['Item', 'Price']); await put(file(60)); await put(file(3)); await put(file(2));
    assert.deepEqual([said(w).length, said(w)[0].facts.id, said(w)[0].aud, (await w.call(APP, 'read', '1')).strange], [1, 1, null, true]); assert.match((await page(w)).text, /Prices\.xlsx: yesterday 60 rows, today 3\./);
    assert.match((await page(w, '/links')).text, /Data look different than before: Prices\.xlsx/); await confirm(w, ['Item', 'Price'], { top: '0' }); await put(file(2)); assert.equal('strange' in await w.call(APP, 'read', '1'), false); assert.equal(said(w).length, 1);
    w.ms.given = false; await put(file(2)); assert.deepEqual(await w.call(APP, 'read', '1'), { error: 'lost' }); w.ms.given = true; await put(file(2)); await put([]); assert.equal(said(w).length, 2); assert.match((await page(w)).text, /yesterday 2 rows, today 0/);
    await change(w, '/links', { action: 'source-remove', id: 1 }); assert.equal(shape(w), undefined, 'goes with the table');
  },
  'shape: a table that changed every week and stopped is said once; one without a habit never': async (w) => {
    await lent(w, orders(30)); let n = 0; const next = (days, same = false) => { w.clock += days * DAY; if (!same) n += 1; return publish(w, orders(30, n)); }, still = () => said(w, 'source-still').length, wait = async (days) => { w.clock += days * DAY; await jobs(w); };
    for (let i = 0; i < 3; i += 1) await next(7); await wait(30); assert.equal(still(), 0, 'three pauses are no habit yet'); w.db.sqlite.exec(`UPDATE set_shape SET changed_at = '${new Date(w.clock - 7 * DAY).toISOString()}'`);
    await next(0); assert.equal(shape(w).gaps, '[7,7,7,7]'); for (let i = 0; i < 5; i += 1) await publish(w, orders(30, n += 1)); assert.equal(shape(w).gaps, '[7,7,7,7]', 'many changes in one day are one');
    await wait(10); await next(0, true); await wait(10); assert.equal(still(), 0, 'twenty days'); await wait(1); await wait(1); await wait(30); assert.equal(still(), 1, 'three times the usual week, once, although the app sends the same rows again');
    assert.deepEqual([said(w, 'source-still')[0].urgent, said(w, 'source-still')[0].facts.days, said(w, 'source-still')[0].facts.usual], [0, 21, 7]); assert.match((await page(w)).text, /Orders: days since the last change: 21\. Before it was 7 at most/); assert.equal('strange' in await read(w), false);
    await next(0); assert.equal(shape(w).gaps, '[7,7,7,7]', 'the pause somebody heard about is not usual'); await wait(21); assert.equal(still(), 2, 'a new pause after a change');
    await next(0); await next(9); await wait(20); assert.equal(still(), 2); await wait(1); assert.equal(still(), 3, 'one holiday does not switch it off'); await next(0); await next(9); await wait(60); assert.equal(still(), 3, 'not always every week any more');
  },
  'shape: calendars and channels are not watched; a stopped app and an unread table are not called quiet': async (w) => {
    await lent(w, orders(30)); const { shapeBefore } = await load(w), ask = (kind, place) => shapeBefore(w.db, 1, ['[]'], { kind, place: JSON.stringify(place) });
    await w.during(async () => { assert.equal(await ask('google', { calendar: 'x' }), null); assert.equal(await ask('slack', {}), null); assert.ok(await ask('google', { item: 'x' })); });
    const old = () => w.db.sqlite.exec("UPDATE set_shape SET gaps = '[1,1,1,3]', changed_at = '2020-01-01T00:00:00.000Z', still_at = ''"), still = () => said(w, 'source-still').length; old();
    await change(w, `/app?id=${APP2}`, { action: 'state', aud: APP2, state: 'stopped' }); await jobs(w); assert.equal(still(), 0); await change(w, `/app?id=${APP2}`, { action: 'state', aud: APP2, state: 'running' });
    await change(w, '/links', { action: 'link-stop', aud: APP, set: 1 }); w.clock += 300_000; await jobs(w); assert.equal(still(), 0); await change(w, '/links', { action: 'link-make', aud: APP, set: 1 }); await allow(w, HEAD); await publish(w, orders(30)); old(); w.clock += 300_000; await jobs(w); assert.equal(still(), 1);
  },
  'shape: an older database reads as before, and a fault here never stops the data': async (w) => {
    const old = createDb(w.starters, { until: '0020' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old;
    await lent(w, orders(100)); await publish(w, orders(3)); await jobs(w); const { at, ...got } = await read(w); assert.ok(at); assert.deepEqual(got, { name: TITLE, columns: HEAD, rows: orders(3) });
    assert.equal((await page(w, '/links')).status, 200); assert.ok(!w.logs.some((l) => /shape-failed|job-failed|part-failed/.test(l))); assert.deepEqual(said(w), []);
    old.migrate('0020_set_shape.sql'); await publish(w, orders(100)); await publish(w, orders(3)); assert.equal((await read(w)).strange, true);
    old.sqlite.exec("UPDATE set_shape SET good = 'broken'"); await publish(w, orders(7)); assert.equal((await read(w)).rows.length, 7); assert.ok(w.logs.some((l) => l.includes('shape-failed')) && !w.logs.some((l) => l.includes('Customer')));
  },
};
