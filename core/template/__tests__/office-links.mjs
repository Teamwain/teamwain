// T103e (#1203): data one app lends to another and Excel files of Microsoft 365. Microsoft is made up here, but it checks the proof of the office the way the real one does: by the keys the gate publishes.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, readAnswer } from './internal-helpers.mjs';
import { change, page } from './office-base.mjs';

const enc = (s) => new TextEncoder().encode(s);
const TENANT = '11111111-2222-3333-4444-555555555555', CLIENT = '66666666-7777-8888-9999-000000000000', GATE = 'https://gate.example', LINK = 'https://acme.sharepoint.com/:x:/s/team/Eabc?e=1';
const STOCK = { columns: ['Item', 'Pieces', 'Price'], rows: [['Bolt', 40, 2.5], ['Nut', 7, 1]] };
const load = (w, file) => import(join(w.starters, 'web-internal-people/src/office', file));
export const jobs = (w) => w.jobs(Math.floor(w.clock / 300_000) * 300_000);
/** What the page of an administrator sends along: what the names meant when it was opened. */
export const seenOn = async (w, set = 1, aud = APP) => new RegExp(`name="aud" value="${aud}"><input type="hidden" name="set" value="${set}"><input type="hidden" name="seen" value="([^"]*)"`).exec((await page(w, '/links')).text)?.[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&');
export const allow = async (w, columns, set = 1, aud = APP, options) => { const seen = await seenOn(w, set, aud) ?? w.db.rows(`SELECT f.keys FROM sets s JOIN sources f ON f.id = s.source WHERE s.id = ${set}`)[0]?.keys; return change(w, '/links', [['action', 'link-allow'], ['aud', aud], ['set', String(set)], ...(seen ? [['seen', seen]] : []), ...columns.map((c) => ['column', c])], options); };

/** An Excel file with a title above the table, a date, a number, a formula and a hidden sheet in front. */
export async function excel(w, rows, more = '') {
  const { writeZip } = await load(w, 'zip-write.mjs');
  const cell = (v, ref) => (v === null ? '' : typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : v.date ? `<c r="${ref}" s="1"><v>${v.date}</v></c>` : v.f ? `<c r="${ref}"><f>${v.f}</f><v>${v.v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`);
  return writeZip([
    ['xl/workbook.xml', enc(`<workbook xmlns:r="r">${more}<sheets><sheet name="Secret" sheetId="1" state="hidden" r:id="a"/><sheet name="Prices" sheetId="2" r:id="b"/></sheets></workbook>`)],
    ['xl/_rels/workbook.xml.rels', enc('<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="/xl/worksheets/sheet2.xml"/></Relationships>')],
    ['xl/styles.xml', enc('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>')],
    ['xl/worksheets/sheet1.xml', enc('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hidden</t></is></c></row></sheetData></worksheet>')],
    ['xl/worksheets/sheet2.xml', enc(`<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(v, `${'ABCDE'[j]}${i + 1}`)).join('')}</row>`).join('')}</sheetData></worksheet>`)],
  ]);
}
const PRICES = [['Prices 2027', null, null], ['Item', 'Price', 'From'], ['Bolt', 2.5, { date: 46388 }], ['Nut', { f: 'B3*2', v: 5 }, null]];

/** Microsoft with one file; `m.log` = what it was asked. */
export async function withMicrosoft(w) {
  await w.seed();
  w.adminEnv.OFFICE_SEAL = w.coreEnv.OFFICE_SEAL = 'x'.repeat(40);
  w.adminEnv.ADMIN_URL = 'https://admin.example'; w.adminEnv.GATE_URL = w.coreEnv.GATE_URL = GATE;
  const m = w.ms = { log: [], given: false, tag: 'c1', bytes: await excel(w, PRICES), name: 'Prices.xlsx', refuse: false };
  w.net['login.microsoftonline.com'] = async (url, init) => {
    const f = new URLSearchParams(init.body), { keys } = await (await w.gate('/m365/keys')).json(), a = await readAnswer(f.get('client_assertion'), keys[0]);
    const about = await (await w.gate('/m365/.well-known/openid-configuration')).json();
    m.log.push(`token ${f.get('grant_type')}`);
    const good = a.valid && a.header.kid === keys[0].kid && a.claims.iss === `${GATE}/m365` && a.claims.iss === about.issuer.replace('https://gate.example', GATE) && a.claims.sub === 'company-office' && a.claims.aud === 'api://AzureADTokenExchange' && a.claims.exp - a.claims.iat <= 600 && a.claims.iat < Date.now() / 1000 - 5 && String(url).includes(TENANT) && f.get('client_id') === CLIENT;
    if (!good || m.refuse) return Response.json({ error: 'invalid_client', error_codes: [70021], error_description: 'jana@acme.example' }, { status: 401 });
    if (f.get('grant_type') === 'authorization_code') { assert.equal(f.get('code'), 'the-code'); assert.ok(f.get('code_verifier').length > 40); return Response.json({ access_token: 'person' }); }
    return Response.json({ access_token: 'office' });
  };
  w.net['graph.microsoft.com'] = async (url, init) => {
    const path = decodeURIComponent(String(url).split('/v1.0')[1]), who = init.headers.Authorization.slice(7);
    m.log.push(`${who} ${init.method ?? 'GET'} ${path.split('?')[0]}`);
    if (path.startsWith('/shares/')) return who === 'person' ? Response.json({ id: 'ITEM', name: m.name, ...(m.facet ?? { file: {} }), parentReference: { driveId: 'b!D' } }) : new Response('', { status: 403 });
    if (path.endsWith('/permissions')) { assert.deepEqual(JSON.parse(init.body), { roles: ['read'], grantedToV2: { application: { id: CLIENT } } }); assert.equal(who, 'person'); m.given = true; return Response.json({}, { status: 201 }); }
    if (who !== 'office' || !m.given) return new Response('', { status: 403 });
    return path.endsWith('/content') ? new Response(m.bytes) : Response.json({ id: 'ITEM', name: m.name, size: m.bytes.length, cTag: m.tag });
  };
  return w;
}
export async function connected(w) {
  await withMicrosoft(w);
  assert.equal((await change(w, '/links', { action: 'm365-save', tenant: TENANT, client: CLIENT })).status, 303);
  const { to } = await change(w, '/links', { action: 'm365-add', link: LINK, sheet: '' }), url = new URL(to);
  return { url, back: (more = {}, options) => page(w, `/microsoft?${new URLSearchParams({ state: url.searchParams.get('state'), code: 'the-code', ...more })}`, options) };
}
/** The administrator looks at the file and confirms the names of the columns. */
export const confirm = (w, columns, more = {}, id = 1) => change(w, `/source?id=${id}`, [['action', 'source-names'], ['id', String(id)], ...Object.entries({ top: '1', ...more }), ...columns.map((c) => ['column', c])]);
/** Connects one more file (or the same one again) from the page Connections. */
const again = async (w, sheet = '') => { const url = new URL((await change(w, '/links', { action: 'm365-add', link: LINK, sheet })).to); return page(w, `/microsoft?state=${url.searchParams.get('state')}&code=the-code`); };

export const LINK_SCENARIOS = {
  'links: nothing flows by itself; an administrator allows columns and stops it at once': async (w) => {
    await w.seed();
    assert.deepEqual(await w.call(APP2, 'publish', 'Stock', STOCK), { wanted: false });
    assert.deepEqual(w.db.rows('SELECT rows, (SELECT COUNT(*) FROM set_rows) AS copies FROM sets'), [{ rows: null, copies: 0 }], 'data nobody may read are not kept');
    assert.deepEqual(await w.call(APP, 'read', 'Sklad: Stock'), { error: 'not-allowed' });
    assert.deepEqual(await w.call(APP, 'offers'), [{ id: 1, name: 'Sklad: Stock', columns: STOCK.columns }]);
    assert.deepEqual(await w.call(APP, 'ask', 'sklad: stock', { columns: ['item', 'PIECES'], why: 'To <offer> a date.' }), { state: 'asked' });
    assert.deepEqual(await w.call(APP, 'read', 'Sklad: Stock'), { error: 'waiting' });
    const { text } = await page(w);
    assert.match(text, /Faktury wants to read: Sklad: Stock[^]*To &lt;offer&gt; a date\.[^]*It will see only: Item, Pieces/);
    assert.equal((await allow(w, ['Nonsense'])).status, 400); assert.equal((await allow(w, ['Item', 'Pieces', 'Nonsense'])).status, 303);
    assert.deepEqual(JSON.parse(w.db.rows('SELECT columns FROM links')[0].columns), ['Item', 'Pieces']);
    assert.deepEqual(await w.call(APP, 'read', 'Sklad: Stock'), { error: 'empty' });
    assert.deepEqual(await w.call(APP2, 'publish', 'Stock', STOCK), { wanted: true });
    const got = await w.call(APP, 'read', 'Sklad: Stock');
    assert.deepEqual([got.name, got.columns, got.rows], ['Sklad: Stock', ['Item', 'Pieces'], [['Bolt', 40], ['Nut', 7]]], 'the price was not allowed');
    assert.match((await page(w, '/links')).text, /Faktury reads: Sklad: Stock[^]*Only reads: Item, Pieces/);
    await change(w, '/links', { action: 'link-stop', aud: APP, set: 1 });
    assert.deepEqual([await w.call(APP, 'read', 'Sklad: Stock'), w.db.rows('SELECT * FROM set_rows').length], [{ error: 'not-allowed' }, 0], 'the copy is gone too');
    assert.deepEqual(await w.call(APP, 'ask', 'Sklad: Stock'), { state: 'refused' }, 'not asked again');
    assert.ok(!(await page(w)).text.includes('wants to read'));
    assert.deepEqual(w.db.rows("SELECT action FROM history WHERE action LIKE 'link-%'").map((r) => r.action), ['link-allow', 'link-stop']);
  },
  'links: an app cannot help itself: another name, another number, a column that was not allowed': async (w) => {
    await w.seed();
    await w.call(APP2, 'publish', 'Stock', STOCK); await w.call(APP, 'ask', 'Sklad: Stock');
    await allow(w, ['Item']); await w.call(APP2, 'publish', 'Stock', STOCK);
    assert.deepEqual(await w.call(APP, 'ask', 'Sklad: Stock', { columns: ['Item', 'Price'] }), { state: 'allowed' });
    assert.deepEqual((await w.call(APP, 'read', '1')).columns, ['Item'], 'asking again does not widen what is allowed');
    for (const [aud, ...args] of [[APP2, 'read', 'Sklad: Stock'], [undefined, 'read', '1', APP], ['x', 'read', '1'], [undefined, 'publish', 'Stock', STOCK]]) assert.ok((await w.call(aud, ...args)).error, String(aud));
    await w.call(APP, 'publish', 'Stock', { columns: ['Item'], rows: [['fake']] });
    assert.deepEqual((await w.call(APP, 'read', 'Sklad: Stock')).rows, [['Bolt'], ['Nut']], 'a set of the same name stays with its owner');
    for (const bad of [null, {}, { columns: [] }, { columns: ['a', 'A'] }, { columns: ['a'], rows: [['x', 'y']] }, { columns: ['a'], rows: [[{ x: 1 }]] }, { columns: ['a'], rows: [['x'.repeat(2001)]] }, { columns: ['a'], rows: Array(20_001).fill(['x']) }, { columns: Array.from({ length: 41 }, (_, i) => `c${i}`) }]) assert.deepEqual(await w.call(APP, 'publish', 'Bad', bad), { error: 'invalid' });
    assert.deepEqual(await w.call(APP, 'ask', 'Faktury: Stock'), { error: 'invalid' }, 'its own table');
    for (const name of ['', '<b>', 'x'.repeat(61), 7]) assert.deepEqual(await w.call(APP, 'publish', name, { columns: ['a'] }), { error: 'invalid' });
    for (let i = 0; i < 25; i += 1) await w.call(APP, 'publish', `n${i}`, { columns: ['a'] });
    assert.equal(w.db.rows('SELECT COUNT(*) AS n FROM sets WHERE aud = ?', APP)[0].n, 20);
    await change(w, `/app?id=${APP2}`, { action: 'state', aud: APP2, state: 'stopped' });
    assert.deepEqual(await w.call(APP2, 'publish', 'Stock', STOCK), { error: 'refused' });
  },
  'links: only an administrator decides; sensitive data are said and not offered': async (w) => {
    await w.seed();
    await w.call(APP2, 'publish', 'Wages', { columns: ['Name', 'Wage'], rows: [['x', 1]] });
    await change(w, `/app?id=${APP2}`, { action: 'card', aud: APP2, about: '', url: '', owner: '', repo: '', sensitive: 'yes' });
    assert.deepEqual(await w.call(APP, 'offers'), []);
    await change(w, '/links', { action: 'link-make', aud: APP, set: 1 });
    assert.match((await page(w, '/links')).text, /there are wages, health or reviews/);
    assert.equal((await allow(w, ['Name'], 1, APP, { email: JANA })).status, 403);
    assert.equal((await allow(w, ['Nothing'])).status, 400);
    assert.equal((await allow(w, [])).status, 400);
    assert.equal((await change(w, '/links', { action: 'link-make', aud: APP2, set: 1 })).status, 400, 'an app does not read itself');
    const { decide } = await load(w, 'shared.mjs');
    await w.during(() => decide(w.db, JANA, { aud: APP, set: 1, columns: ['Name', 'Wage'], state: 'allowed' }));
    assert.deepEqual(await w.call(APP, 'read', '1'), { error: 'waiting' }, 'asked again inside the change');
    await change(w, '/links', { action: 'link-stop', aud: APP, set: 1 });
    await change(w, '/links', { action: 'link-make', aud: APP, set: 1 });
    assert.deepEqual(await w.call(APP, 'read', '1'), { error: 'waiting' }, 'an administrator may change their mind');
  },
  'microsoft: one file, only reading, the sign-in of the administrator is used once and not kept': async (w) => {
    const { url, back } = await connected(w), q = url.searchParams;
    assert.deepEqual([url.host, q.get('client_id'), q.get('redirect_uri'), q.get('code_challenge_method'), q.get('response_type')], ['login.microsoftonline.com', CLIENT, 'https://admin.example/microsoft', 'S256', 'code']);
    assert.equal((await back({}, { email: JANA })).status, 403);
    assert.match((await back({ state: 'other' })).text, /ran out/);
    const done = await back();
    assert.deepEqual([done.status, done.res.headers.get('Location')], [303, '/source?id=1']);
    assert.match((await back()).text, /ran out/, 'the way back works once');
    assert.ok(!JSON.stringify(w.db.rows('SELECT * FROM sources')).includes('person') && w.db.rows('SELECT * FROM sign_ins').length === 0);
    await jobs(w);
    assert.deepEqual([await w.call(APP, 'offers'), w.db.rows('SELECT * FROM sets')], [[], []], 'nobody has said yet what the names of the columns are');
    assert.match((await page(w)).text, /Check what the apps will see: Prices\.xlsx/);
    const look = (await page(w, '/source?id=1')).text;
    assert.match(look, /Prices 2027[^]*<tr aria-current="true"><th>The names are here<\/th><td>Item<\/td><td>Price<\/td><td>From<\/td>[^]*Bolt/); assert.match(look, /value="Item" checked/);
    assert.ok(!JSON.stringify(w.db.rows('SELECT * FROM sources')).includes('Bolt'), 'what the administrator saw is stored nowhere');
    assert.equal((await confirm(w, ['Item', 'Price', 'From'])).to, '/links');
    await jobs(w);
    assert.match((await page(w, '/links')).text, /Prices\.xlsx[^]*Ready, no app reads it yet/);
    assert.deepEqual(await w.call(APP, 'offers'), [{ id: 1, name: 'Prices.xlsx', columns: ['Item', 'Price', 'From'] }]);
    assert.equal(w.db.rows('SELECT * FROM set_rows').length, 0);
    await w.call(APP, 'ask', 'Prices.xlsx'); await allow(w, ['Item', 'Price', 'From']);
    await jobs(w);
    assert.deepEqual((await w.call(APP, 'read', 'prices.xlsx')).rows, [['Bolt', 2.5, '2027-01-01'], ['Nut', 5, null]]);
    assert.ok(w.ms.log.filter((l) => l.startsWith('office')).every((l) => l.startsWith('office GET /drives/b!D/items/ITEM')), 'the office itself only reads this one file');
    assert.ok(!w.ms.log.some((l) => l.startsWith('person') && !/shares|permissions/.test(l)));
  },
  'microsoft: read again only when the file changed; what we may not read any more no app gets either': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price']); await jobs(w);
    await w.call(APP, 'ask', '1'); await allow(w, ['Item', 'Price']); await jobs(w);
    const reads = () => w.ms.log.filter((l) => l.endsWith('/content')).length, tick = async (minutes = 15) => { w.clock += minutes * 60_000; await jobs(w); }, before = reads(), read = () => w.call(APP, 'read', '1'), copies = () => w.db.rows('SELECT * FROM set_rows').length;
    await tick(); assert.equal(reads(), before, 'the same version');
    w.ms.tag = 'c2'; w.ms.bytes = await excel(w, [['Item', 'Price'], ['Bolt', 3]]);
    await tick(); assert.deepEqual((await read()).rows, [['Bolt', 3]]);
    // Microsoft does not answer: the last data stay for a day and it is not called a bad file
    const answer = w.net['graph.microsoft.com'], sign = w.net['login.microsoftonline.com'], silent = async () => { throw new TypeError('no line'); };
    for (const [host, silence] of [['graph.microsoft.com', async () => new Response('', { status: 503 })], ['graph.microsoft.com', silent], ['login.microsoftonline.com', silent], ['login.microsoftonline.com', async () => new Response('', { status: 502 })]]) {
      w.net[host] = silence; await tick(); assert.deepEqual((await read()).rows, [['Bolt', 3]]); assert.equal(w.db.rows('SELECT state FROM sources')[0].state, 'ok');
      w.net['graph.microsoft.com'] = answer; w.net['login.microsoftonline.com'] = sign; await tick();
    }
    w.net['graph.microsoft.com'] = silent; await tick(23 * 60); assert.equal((await read()).rows.length, 1); await tick(61); assert.deepEqual([await read(), copies()], [{ error: 'lost' }, 0]);
    w.net['graph.microsoft.com'] = answer; await tick(); assert.deepEqual((await read()).rows, [['Bolt', 3]], 'it comes back by itself');
    // the sign-in of the office is refused: an hour, then nothing
    w.ms.refuse = true; await tick(); assert.equal((await read()).rows.length, 1); await tick(60); assert.deepEqual(await read(), { error: 'lost' }); w.ms.refuse = false; await tick(); assert.equal((await read()).rows.length, 1);
    w.db.sqlite.exec('DELETE FROM notices'); w.ms.given = false;
    await tick(); assert.deepEqual([await read(), copies()], [{ error: 'lost' }, 0], 'access taken away = nobody gets the data any more'); await tick();
    assert.equal(w.db.rows("SELECT * FROM notices WHERE kind = 'source-lost'").length, 1, 'said once');
    assert.match((await page(w)).text, /an app lost its source of data[^]*Prices\.xlsx/);
    assert.match((await page(w, '/links')).text, /our access to it has ended/);
    w.ms.given = true; w.ms.tag = 'c3'; w.ms.bytes = enc('PK\u0003\u0004nothing');
    await tick(); assert.match((await page(w, '/links')).text, /it is no table/); assert.deepEqual(await read(), { error: 'broken' });
    await change(w, '/links', { action: 'source-remove', id: 1 });
    assert.deepEqual([await read(), copies()], [{ error: 'not-allowed' }, 0]);
  },
  'microsoft: only the confirmed columns, wherever they move; a new one waits for an administrator, a missing one stops it': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Price', 'Item']); await w.call(APP, 'ask', '1'); await allow(w, ['Price']); await jobs(w);
    const put = async (list) => { w.clock += 15 * 60_000; w.ms.tag = `t${w.clock}`; w.ms.bytes = await excel(w, list); await jobs(w); }, read = () => w.call(APP, 'read', '1');
    await put([['Wage', 'Item', 'Price'], [99_000, 'Bolt', 2]]); assert.deepEqual((await read()).rows, [[2]]);
    assert.deepEqual((await w.call(APP2, 'offers')).find((s) => s.id === 1).columns, ['Price', 'Item'], 'nobody confirmed the wages');
    await put([['Jana', 'Nova', 1], ['x', null, null], ['Price', 'Item', 'Wage'], [4, 'Nut', 88_000]]); assert.deepEqual((await read()).rows, [[4]]);
    await put([['Cost', 'Item'], [5, 'Nut']]); assert.deepEqual(await read(), { error: 'broken' });
    for (const bad of [[[]], [['A'], { top: 'x' }]]) assert.equal((await confirm(w, ...bad)).status, 400);
    assert.equal((await confirm(w, ['Item'], {}, 7)).status, 404);
    for (const id of ['9', 'x']) assert.equal((await page(w, `/source?id=${id}`)).status, 404);
  },
  'microsoft: a file without names: a person never becomes a name of a column; sensitive data are not offered': async (w) => {
    await withMicrosoft(w); w.ms.name = 'People.csv'; w.ms.bytes = enc('Jana Nova;jana@acme.example;astma\nPetr Maly;petr@acme.example;\n');
    await change(w, '/links', { action: 'm365-save', tenant: TENANT, client: CLIENT }); await again(w); await jobs(w);
    assert.deepEqual([await w.call(APP, 'offers'), w.db.rows('SELECT columns FROM sets')], [[], []]);
    assert.match((await page(w, '/source?id=1')).text, /The file has no names of columns/);
    const none = (await page(w, '/source?id=1&top=-1')).text;
    assert.match(none, /name="column" value="A" checked[^]*value="B"[^]*value="C"/); assert.ok(!/name="column" value="Jana/.test(none));
    assert.equal((await confirm(w, ['Jana Nova'], { top: '-1' })).status, 400); assert.equal((await confirm(w, ['A', 'AAA'], { top: '-1' })).status, 400); assert.equal((await confirm(w, ['A', 'BA'], { top: '-1' })).status, 303, 'every letter the page offers can be saved');
    await confirm(w, ['A', 'C'], { top: '-1', sensitive: 'yes' }); assert.deepEqual([await w.call(APP, 'offers'), w.db.rows('SELECT columns FROM sets')], [[], [{ columns: '["A","C"]' }]], 'marked as sensitive = not offered');
    await confirm(w, ['A', 'C'], { top: '-1', was: '1' }); assert.deepEqual((await w.call(APP, 'offers'))[0].columns, ['A', 'C']);
    await w.call(APP, 'ask', '1'); await allow(w, ['C']); await jobs(w); assert.deepEqual((await w.call(APP, 'read', '1')).rows, [['astma'], [null]]);
  },
  'microsoft: the same file again goes on where it stopped, another one of the same name never mixes with it': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price']); await w.call(APP, 'ask', 'Prices.xlsx'); await allow(w, ['Item', 'Price']); await jobs(w);
    const files = () => w.db.rows('SELECT id, name, state FROM sources ORDER BY id'), read = async () => (await w.call(APP, 'read', 'Prices.xlsx')).rows, to = async () => (await again(w)).res.headers.get('Location');
    assert.equal(await to(), '/links', 'the names are confirmed already'); assert.deepEqual(files(), [{ id: 1, name: 'Prices.xlsx', state: 'new' }]); await jobs(w); assert.equal((await read()).length, 2);
    const answer = w.net['graph.microsoft.com']; let item = 'ITEM'; // somebody deletes the file and puts a new one of the same name there
    w.net['graph.microsoft.com'] = async (url, init) => { const path = String(url); if (path.includes('/shares/')) return Response.json({ id: item, name: 'Prices.xlsx', file: {}, parentReference: { driveId: 'b!D' } }); return path.includes(`/items/${item}`) ? answer(url, init) : new Response('', { status: 404 }); };
    item = 'NEW'; assert.equal(await to(), '/source?id=2', 'the old one still counts, so this is another file'); assert.deepEqual(files().map((f) => f.name), ['Prices.xlsx', 'Prices.xlsx (2)']);
    await change(w, '/links', { action: 'source-remove', id: 2 }); w.clock += 15 * 60_000; await jobs(w); assert.equal(files()[0].state, 'lost');
    w.ms.bytes = await excel(w, [['Item', 'Price'], ['Bolt', 777]]); w.ms.tag = 'new'; assert.equal(await to(), '/source?id=1', 'it takes the place of the lost one and is looked at again');
    assert.deepEqual(await w.call(APP, 'read', 'Prices.xlsx'), { error: 'waiting' }); await confirm(w, ['Item', 'Price'], { top: '0' }); await jobs(w); assert.deepEqual(await w.call(APP, 'read', 'Prices.xlsx'), { error: 'waiting' }, 'the permission was for the other file'); assert.match((await page(w, '/')).text, /wants to read: Prices\.xlsx/); await allow(w, ['Item', 'Price']); await jobs(w); assert.deepEqual(await read(), [['Bolt', 777]]); assert.equal(files().length, 1);
  },
  'links: what an app makes of sensitive data is sensitive too, however long the way is': async (w) => {
    await w.seed(); const card = (aud, sensitive) => change(w, `/app?id=${aud}`, { action: 'card', aud, about: '', url: '', owner: '', repo: '', was: '1', ...(sensitive ? { sensitive: 'yes' } : {}) }), { allSets, decide } = await load(w, 'shared.mjs');
    const secret = async () => { let sets; await w.during(async () => { sets = await allSets(w.db); }); return sets.filter((s) => s.sensitive).map((s) => s.title.split(': ')[1]).sort(); };
    await w.call(APP2, 'publish', 'Wages', { columns: ['Name', 'Wage'], rows: [['x', 1]] }); await w.call(APP, 'publish', 'Copy', { columns: ['Name'], rows: [['x']] }); assert.deepEqual([await secret(), (await w.call(APP2, 'offers')).length], [[], 1]);
    await card(APP2, true); assert.deepEqual(await secret(), ['Wages'], 'nobody reads it yet'); await change(w, '/links', { action: 'link-make', aud: APP, set: 1 }); assert.deepEqual(await secret(), ['Wages'], 'asked is not allowed');
    await allow(w, ['Name']); assert.deepEqual([await secret(), await w.call(APP2, 'offers')], [['Copy', 'Wages'], []], 'the copy is not offered to anybody'); await change(w, '/links', { action: 'link-make', aud: APP2, set: 2 }); assert.match((await page(w, '/links')).text, /there are wages, health or reviews[^<]*The app will then be marked/, 'an administrator hears it, what follows from it, and may still allow it');
    await w.during(() => decide(w.db, OWNER, { aud: APP2, set: 2, columns: ['Name'], state: 'allowed' })); assert.deepEqual(await secret(), ['Copy', 'Wages'], 'round in a circle'); await change(w, '/links', { action: 'link-stop', aud: APP, set: 1 }); assert.deepEqual(await secret(), ['Copy', 'Wages'], 'the copy stays in the app, so it stays sensitive');
    await change(w, '/links', { action: 'link-stop', aud: APP2, set: 2 }); assert.deepEqual([await secret(), await w.call(APP2, 'offers')], [['Copy', 'Wages'], []]); assert.match((await page(w, `/app?id=${APP}`)).text, /name="sensitive"[^>]*checked/); await card(APP, false); assert.deepEqual([await secret(), (await w.call(APP2, 'offers')).length], [['Wages'], 1], 'only an administrator takes the mark off');
  },
  'links: an app that has read sensitive data stays marked whatever ends the connection; one allowed before is told apart too': async (w) => {
    await connected(w); const marked = () => w.db.rows('SELECT aud FROM cards WHERE sensitive = 1').map((r) => r.aud), unmark = () => w.db.sqlite.exec('UPDATE cards SET sensitive = 0');
    const link = async (set, column) => { await change(w, '/links', { action: 'link-make', aud: APP, set }); await change(w, '/links', { action: 'link-allow', aud: APP, set, column }); };
    const file = async () => { await again(w); const id = w.db.rows('SELECT MAX(id) AS id FROM sources')[0].id; await confirm(w, ['Item', 'Price'], { sensitive: 'yes' }, id); await link(w.db.rows('SELECT id FROM sets WHERE source IS NOT NULL')[0].id, 'Item'); return id; };
    let id = await file(); assert.deepEqual(marked(), [APP], 'written down when it is allowed'); assert.match((await page(w, '/links')).text, /Only reads: Item There are sensitive data in it\./);
    const stopped = async (fields) => { unmark(); await change(w, '/links', fields); assert.deepEqual(marked(), [APP], fields.action); };
    await change(w, '/links', { action: 'link-make', aud: APP2, set: 1 }); await change(w, '/links', { action: 'link-stop', aud: APP2, set: 1 }); assert.deepEqual(marked(), [APP], 'who only asked has nothing');
    await stopped({ action: 'link-stop', aud: APP, set: 1 }); await link(1, 'Item'); await stopped({ action: 'source-remove', id }); id = await file(); await stopped({ action: 'm365-off' });
    unmark(); await w.call(APP2, 'publish', 'Wages', { columns: ['Name'] }); await link(w.db.rows("SELECT id FROM sets WHERE name = 'Wages'")[0].id, 'Name'); assert.deepEqual(marked(), [], 'nothing sensitive yet'); assert.doesNotMatch((await page(w, '/links')).text, /sensitive data in it/);
    await change(w, `/app?id=${APP2}`, { action: 'card', aud: APP2, about: '', url: '', owner: '', repo: '', sensitive: 'yes' }); assert.match((await page(w, '/links')).text, /Only reads: Name There are sensitive data in it\./, 'allowed before the mark: it is said');
    const { pictureOf } = await load(w, 'parts/ai.mjs'); let seen; await w.during(async () => { seen = (await pictureOf(w.db)).data; }); assert.deepEqual(seen, { apps: [], tables: [] }, 'the AI of the office gets neither its name nor its description'); assert.match((await change(w, '/papers', { action: 'papers' })).text, /<td>Faktury<\/td>(?:<td>[^<]*<\/td>){3}<td>yes<\/td>/, 'the papers say it too');
    await w.admin({ action: 'remove-app', aud: APP2 }); assert.deepEqual(marked(), [APP], 'the app it came from is gone, the copy is not');
    unmark(); await w.call(APP, 'publish', 'Copy', { columns: ['Name'] }); const before = marked(); await change(w, '/links', { action: 'link-stop', aud: APP, set: 99 }, { email: JANA }); assert.deepEqual(marked(), before, 'nobody else changes a mark');
  },
  'links: a mark taken off a source stays with everybody who has read from it': async (w) => {
    await connected(w); const { allSets, keepSecret } = await load(w, 'shared.mjs'), marked = () => w.db.rows('SELECT name FROM apps JOIN cards USING (aud) WHERE sensitive = 1 ORDER BY name').map((r) => r.name), names = () => w.db.rows('SELECT name FROM apps ORDER BY name').map((r) => r.name);
    const card = async (aud, more) => { const was = /name="was" value="(\d)"/.exec((await page(w, `/app?id=${aud}`)).text)[1]; await change(w, `/app?id=${aud}`, { action: 'card', aud, about: 'x', url: '', owner: '', repo: '', was, ...more }); }, setId = (name) => w.db.rows('SELECT id, name FROM sets').find((s) => s.name === name).id;
    const link = async (aud, set, column) => { await change(w, '/links', { action: 'link-make', aud, set }); await change(w, '/links', { action: 'link-allow', aud, set, column }); };
    await w.call(APP2, 'publish', 'Wages', { columns: ['Name'] }); await w.call(APP, 'publish', 'Copy', { columns: ['Name'] }); await link(APP, setId('Wages'), 'Name'); await card(APP2, { sensitive: 'yes' }); assert.equal(marked().length, 1, 'connected before the mark, so the reader has none of its own');
    await card(APP2, {}); assert.deepEqual(w.db.rows('SELECT aud FROM cards WHERE sensitive = 1').map((r) => r.aud), [APP], 'the source is free, the copy is not'); assert.deepEqual(await w.call(APP2, 'offers'), [], 'and nobody is offered it');
    const old = { action: 'card', aud: APP, about: 'new words', url: '', owner: '', repo: '', was: '0' }; await change(w, `/app?id=${APP}`, old); assert.equal(marked().length, 1, 'a page opened before the mark takes nothing off'); assert.equal(w.db.rows('SELECT about FROM cards WHERE aud = ?', APP)[0]?.about ?? 'new words', 'new words'); await card(APP, {}); assert.deepEqual(marked(), [], 'only the page that shows it');
    await again(w); await confirm(w, ['Item', 'Price']); await link(APP2, w.db.rows('SELECT id FROM sets WHERE source IS NOT NULL')[0].id, 'Item'); await change(w, '/links', { action: 'link-stop', aud: APP, set: setId('Wages') }); await confirm(w, ['Item', 'Price'], { sensitive: 'yes' }); assert.deepEqual(marked(), []);
    assert.match((await page(w, `/app?id=${APP2}`)).text, /name="sensitive"[^>]*checked/, 'the page of the app says it although the mark is of the file'); await confirm(w, ['Item'], { was: '0' }); assert.equal(w.db.rows('SELECT sensitive FROM sources')[0].sensitive, 1, 'an old page of the file takes nothing off either');
    await confirm(w, ['Item'], { was: '1' }); assert.deepEqual([w.db.rows('SELECT sensitive FROM sources')[0].sensitive, w.db.rows('SELECT aud FROM cards WHERE sensitive = 1').map((r) => r.aud)], [0, [APP2]], 'the file is free, who read it is not');
    w.db.sqlite.exec('UPDATE cards SET sensitive = 0; UPDATE sources SET sensitive = 1'); await w.during(() => keepSecret(w.db, JANA).run()); assert.deepEqual(marked(), [], 'and nobody but an administrator writes a mark'); await w.during(() => keepSecret(w.db, OWNER).run()); assert.equal(marked().length, 1); assert.ok(names().length > 1 && allSets);
  },
  'microsoft: OFFICE_SEAL was changed: a new key takes the place of the one nobody can open; without any the apps hear it': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price'], { sensitive: 'yes' }); await jobs(w); await w.call(APP, 'ask', '1'); await allow(w, ['Item', 'Price']); await jobs(w); await w.call(APP, 'publish', 'Copy', { columns: ['Item'] }); assert.deepEqual(await w.call(APP2, 'offers'), [], 'made of a sensitive file');
    const key = async () => (await (await w.gate('/m365/keys')).json()).keys[0].kid, before = await key(), read = async () => { const r = await w.call(APP, 'read', '1'); return r.error ?? r.rows.length; }, tick = async (minutes) => { w.clock += minutes * 60_000; await jobs(w); };
    w.adminEnv.OFFICE_SEAL = w.coreEnv.OFFICE_SEAL = 'y'.repeat(40); w.ms.tag = 'c2'; w.ms.bytes = await excel(w, [['Item', 'Price'], ['Bolt', 3]]); await tick(15); assert.notEqual(await key(), before); assert.equal(await read(), 1, 'read with the new key'); const now = await key(); await tick(15); assert.deepEqual([await key(), await read()], [now, 1], 'made once');
    w.adminEnv.OFFICE_SEAL = w.coreEnv.OFFICE_SEAL = ''; await tick(15); assert.equal(await read(), 'broken', 'without any the apps hear it at once');
    w.adminEnv.OFFICE_SEAL = w.coreEnv.OFFICE_SEAL = 'y'.repeat(40); const { signOffice } = await load(w, 'office-key.mjs'), round = {}; round.round = round; await w.during(() => assert.rejects(signOffice({ db: w.db, env: w.coreEnv }, round), TypeError)); assert.equal(await key(), now, 'another fault never replaces a good key');
  },
  'links: a reader never sees the names of one table with the rows of another': async (w) => {
    const wages = { columns: ['Name', 'Wage'], rows: [['Jana', 99_000]] }, turned = { columns: ['Wage', 'Name'], rows: [[99_000, 'Jana']] };
    await w.seed(); await w.call(APP2, 'publish', 'Wages', wages); await w.call(APP, 'ask', '1'); await allow(w, ['Name']); await w.call(APP2, 'publish', 'Wages', wages);
    const read = async () => (await w.call(APP, 'read', '1')).rows; assert.deepEqual(await read(), [['Jana']]);
    // the write of the rows fails half-way: the old table stays whole
    w.db.sqlite.exec("CREATE TRIGGER no BEFORE INSERT ON set_rows BEGIN SELECT RAISE(ABORT, 'full'); END"); assert.deepEqual(await w.call(APP2, 'publish', 'Wages', turned), { error: 'failed' });
    assert.deepEqual([await read(), JSON.parse(w.db.rows('SELECT columns FROM sets')[0].columns)], [[['Jana']], ['Name', 'Wage']]); w.db.sqlite.exec('DROP TRIGGER no');
    // the app writes the other order between two questions of one reader
    const { readSet, putSet } = await load(w, 'shared.mjs'); let turn = false;
    const db = { prepare: (sql) => w.db.prepare(sql), batch: async (list) => { if (!turn) { turn = true; await putSet(w.db, { aud: APP2, name: 'Wages', ...turned }); } return w.db.batch(list); } };
    await w.during(async () => { assert.deepEqual((await readSet(db, APP, '1')).rows, [['Jana']]); }); assert.deepEqual(await read(), [['Jana']]);
  },
  'microsoft: wrong numbers, a foreign link, another kind of file and a refusal stay outside': async (w) => {
    await withMicrosoft(w);
    assert.match((await page(w, '/links')).text, /az ad app create[^]*https:\/\/admin\.example\/microsoft[^]*https:\/\/gate\.example\/m365/);
    assert.equal((await change(w, '/links', { action: 'm365-save', tenant: 'x', client: CLIENT })).status, 400);
    const other = await change(w, '/links', { action: 'm365-save', tenant: TENANT, client: TENANT });
    assert.match(other.text, /did not let us in/);
    assert.ok(!w.logs.some((l) => l.includes('jana@')), 'the answer of Microsoft with a name is not in the log');
    assert.equal(w.db.rows("SELECT * FROM settings WHERE key = 'm365'").length, 0);
    await change(w, '/links', { action: 'm365-save', tenant: TENANT, client: CLIENT });
    for (const link of ['https://evil.example/x.xlsx', 'https://sharepoint.com.evil.example/x', 'http://acme.sharepoint.com/x', 'x', '']) assert.equal((await change(w, '/links', { action: 'm365-add', link, sheet: '' })).status, 400, link);
    w.ms.name = 'Notes'; w.ms.facet = { package: { type: 'oneNote' } };
    const state = async () => new URL((await change(w, '/links', { action: 'm365-add', link: LINK, sheet: '' })).to).searchParams.get('state');
    assert.match((await page(w, `/microsoft?state=${await state()}&code=the-code`)).text, /cannot be connected/);
    const late = await state(); w.clock += 11 * 60_000;
    assert.match((await page(w, `/microsoft?state=${late}&code=the-code`)).text, /ran out/);
    assert.ok(!w.ms.given && w.db.rows('SELECT * FROM sources').length === 0);
    await change(w, '/links', { action: 'm365-off' });
    assert.match((await page(w, '/links')).text, /First switch on Microsoft 365 once/);
    const [a, b] = [await (await w.gate('/m365/keys')).json(), await (await w.gate('/keys')).json()], [stored] = w.db.rows('SELECT * FROM office_key');
    assert.ok(!stored.private_jwk.includes('"d"') && !stored.private_jwk.includes(a.keys[0].n) && !stored.public_jwk.includes('"d"'), 'the private part is sealed');
    assert.notEqual(a.keys[0].n, b.keys[0].n, 'not the key that lets people in');
    assert.deepEqual(Object.keys(a.keys[0]).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
  },
  'links: the mark of sensitive data comes back with an app or a file that was removed': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price'], { sensitive: 'yes' }); await change(w, '/links', { action: 'link-make', aud: APP, set: 1 }); await allow(w, ['Item']); const marked = () => w.db.rows('SELECT aud FROM cards WHERE sensitive = 1').map((r) => r.aud); assert.deepEqual(marked(), [APP]);
    const post = (fields, email) => w.admin(fields, email ? { email } : {}); await post({ action: 'remove-app', aud: APP }); assert.deepEqual(marked(), []); await post({ action: 'add-app', aud: APP, name: 'Faktury' }); assert.deepEqual(marked(), [APP], 'whoever read it has a copy'); assert.deepEqual(w.db.rows('SELECT * FROM marked'), [], 'the card holds it again'); await post({ action: 'remove-app', aud: APP2 }); await post({ action: 'add-app', aud: APP2, name: 'Sklad' }); assert.deepEqual(marked(), [APP], 'one that had none gets none');
    await change(w, '/links', { action: 'source-remove', id: 1 }); await again(w); assert.deepEqual(w.db.rows('SELECT sensitive FROM sources'), [{ sensitive: 1 }]); await change(w, '/links', { action: 'm365-off' }); assert.equal(w.db.rows('SELECT * FROM sources').length, 0); assert.equal(w.db.rows('SELECT * FROM marked').length, 1);
    // the end of the whole suite keeps it too; an administrator who takes the mark off takes it off for good
    const files = () => w.db.rows('SELECT sensitive FROM sources ORDER BY id').map((r) => r.sensitive), kept = () => w.db.rows('SELECT * FROM marked').length, save = async () => change(w, '/links', { action: 'm365-save', tenant: TENANT, client: CLIENT }); w.db.sqlite.exec('DELETE FROM marked'); const last = () => w.db.rows('SELECT MAX(id) AS id FROM sources')[0].id; await save(); await again(w); await confirm(w, ['Item', 'Price'], { sensitive: 'yes' }, last()); assert.equal(kept(), 0); await change(w, '/links', { action: 'm365-off' }); assert.equal(kept(), 1, 'switched off as a whole'); await save(); await again(w); assert.deepEqual(files(), [1]);
    await confirm(w, ['Item', 'Price'], { was: '1' }, last()); assert.deepEqual(files(), [0]); assert.equal(kept(), 0); await change(w, '/links', { action: 'source-remove', id: last() }); await again(w); assert.deepEqual(files(), [0], 'taken off means off');
  },
  'links: the mark belongs to one sheet, and comes back also in the place of a lost file of the same name': async (w) => {
    const { back } = await connected(w); await back(); const { remember } = await load(w, 'sources.mjs'), [one] = w.db.rows('SELECT name, place, sheet FROM sources'), place = JSON.parse(one.place), again = (sheet, at = place, name = one.name) => w.during(() => remember({ db: w.db, me: OWNER, now: w.clock }, 'm365', { name, what: 'table', sheet, place: at })), all = () => w.db.rows('SELECT id, sheet, sensitive FROM sources ORDER BY id').map((r) => [r.sheet, r.sensitive]), id = (sheet) => w.db.rows('SELECT id FROM sources WHERE sheet = ? ORDER BY id DESC', sheet)[0].id;
    w.db.sqlite.exec('DELETE FROM sources'); await again('Prices'); await again('Wages'); w.db.sqlite.exec("UPDATE sources SET sensitive = 1, names = '[\"Item\",\"Price\"]'"); await change(w, '/links', { action: 'source-remove', id: id('Prices') }); await change(w, '/links', { action: 'source-remove', id: id('Wages') }); assert.equal(w.db.rows('SELECT * FROM marked').length, 2);
    await again('prices'); await again('Wages'); await again('Stock'); assert.deepEqual(all(), [['prices', 1], ['Wages', 1], ['Stock', 0]], 'a sheet nobody marked has no mark'); await change(w, `/source?id=${id('Wages')}`, [['action', 'source-names'], ['id', String(id('Wages'))], ['top', '0'], ['was', '1'], ['column', 'Item']]); assert.deepEqual(w.db.rows('SELECT sheet FROM marked').map((r) => r.sheet), ['Prices'], 'taken off one sheet, the other one keeps it');
    await again(''); assert.equal(all().at(-1)[1], 1, 'the first sheet may be any of them');
    // a lost file of the same name: the thing that takes its place brings its own mark, and the numbers of the old columns go
    w.db.sqlite.exec('DELETE FROM sources'); await again('', { drive: 'b!D', item: 'LOST' }); w.db.sqlite.exec("UPDATE sources SET state = 'lost', keys = '{\"A\":\"1\"}', sensitive = 0"); await again(''); assert.deepEqual(w.db.rows('SELECT place, keys, sensitive FROM sources').map((r) => [r.place, r.keys, r.sensitive]), [[one.place, '', 1]]);
    // connected a second time while the first one is there, also under another number, and a CSV file that became an Excel one
    for (const [kind, what, name, first, second, drop, later = name] of [['m365', 'table', 'Prices.csv', '', 'Wages', false], ['notion', 'list', 'Stock', 'Old', 'New', false], ['m365', 'table', 'Prices.xlsx', '', 'Prices', false], ['m365', 'table', 'P.CSV', 'x', 'Prices', true, 'P.xlsx'], ['m365', 'table', 'P.csv (2)', 'x', 'Prices', true, 'P.xlsx']]) {
      const put = (called, sheet) => w.during(() => remember({ db: w.db, me: OWNER, now: w.clock }, kind, { name: called, what, sheet, place: { item: name } })); w.db.sqlite.exec('DELETE FROM sources; DELETE FROM marked');
      await put(name, first); w.db.sqlite.exec('UPDATE sources SET sensitive = 1'); if (drop) await change(w, '/links', { action: 'source-remove', id: w.db.rows('SELECT id FROM sources')[0].id }); await put(later, second); assert.equal(w.db.rows('SELECT sensitive FROM sources ORDER BY id DESC')[0].sensitive, 1, `${name} ${second}`);
    }
    w.db.sqlite.exec('DELETE FROM sources; DELETE FROM marked'); await again('Prices'); w.db.sqlite.exec('UPDATE sources SET sensitive = 1'); await again('Stock'); assert.equal(all().at(-1)[1], 0, 'another sheet of an Excel file still has none');
    // no sheets in it: a list, a folder and a CSV file have one mark, whatever somebody wrote into the field; taken off once, it is off
    for (const [kind, what, name] of [['notion', 'list', 'Stock'], ['google', 'files', 'Papers'], ['m365', 'table', 'Prices.csv']]) {
      const at = { item: name }, put = (sheet) => w.during(() => remember({ db: w.db, me: OWNER, now: w.clock }, kind, { name, what, sheet, place: at })), last = () => w.db.rows('SELECT id, sensitive FROM sources')[0], drop = () => change(w, '/links', { action: 'source-remove', id: last().id }); w.db.sqlite.exec('DELETE FROM sources; DELETE FROM marked');
      await put('old name'); w.db.sqlite.exec('UPDATE sources SET sensitive = 1'); await drop(); await put('new name'); assert.equal(last().sensitive, 1, name); await change(w, `/source?id=${last().id}`, [['action', 'source-names'], ['id', String(last().id)], ['top', '0'], ['was', '1'], ['column', 'Item'], ['key', '["Item","x"]']]); assert.deepEqual([last().sensitive, w.db.rows('SELECT * FROM marked')], [0, []], name); await drop(); await put('old name'); assert.equal(last().sensitive, 0, name);
    }
  },
  'links: the big button allows what the card shows also when a name has another size of letters now': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price']); await w.call(APP, 'ask', '1', { columns: ['Item'] }); w.db.sqlite.exec("UPDATE sets SET columns = '[\"ITEM\",\"Price\"]'"); const { text } = await page(w, '/links'), sent = [...text.matchAll(/<form method="post" class="buttons">[^]*?<\/form>/g)][0][0]; assert.match(sent, /name="column" value="Item"/);
    assert.equal((await change(w, '/links', { action: 'link-allow', aud: APP, set: 1, column: 'Item' })).status, 303); assert.deepEqual(w.db.rows('SELECT state, columns FROM links'), [{ state: 'allowed', columns: '["ITEM"]' }]); assert.equal((await change(w, '/links', { action: 'link-allow', aud: APP, set: 1, column: 'Wage' })).status, 400);
  },
  'links: another file in the place of a lost one, or an administrator who is none any more, loses no mark': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price'], { sensitive: 'yes' }); const { remember } = await load(w, 'sources.mjs'), S = await load(w, 'shared.mjs'), [{ place }] = w.db.rows('SELECT place FROM sources'), things = () => w.db.rows('SELECT thing FROM marked').map((r) => r.thing);
    w.db.sqlite.exec("UPDATE sources SET state = 'lost'"); await w.during(() => remember({ db: w.db, me: OWNER, now: w.clock }, 'm365', { name: w.db.rows('SELECT name FROM sources')[0].name, what: 'table', sheet: '', place: { drive: 'b!D', item: 'OTHER' } })); assert.deepEqual(things(), [`m365 ${place}`]); w.db.sqlite.exec('DELETE FROM marked');
    await w.during(async () => { await w.db.batch([S.keepMarks(w.db, 'nobody@acme.example', 'id = ?', 1)]); assert.deepEqual(things(), []); await w.db.batch([S.keepSecret(w.db, OWNER)]); w.db.sqlite.exec(`INSERT INTO cards (aud, sensitive, updated_at) VALUES ('${APP2}', 1, 'x') ON CONFLICT (aud) DO UPDATE SET sensitive = 1`); await w.db.batch([S.markLeaves(w.db, 'nobody@acme.example', APP2)]); assert.deepEqual(things(), []); await w.db.batch([S.markLeaves(w.db, OWNER, APP2)]); assert.deepEqual(things(), [APP2]);
      w.db.sqlite.exec('UPDATE cards SET sensitive = 0'); await w.db.batch(S.markReturns(w.db, 'nobody@acme.example', APP2)); assert.deepEqual([things(), w.db.rows(`SELECT sensitive FROM cards WHERE aud = '${APP2}'`)[0].sensitive], [[APP2], 0]); await w.db.batch(S.markReturns(w.db, OWNER, APP2)); assert.deepEqual([things(), w.db.rows(`SELECT sensitive FROM cards WHERE aud = '${APP2}'`)[0].sensitive], [[], 1]); });
  },
  'links: what was read by the old choice of columns or names never touches what holds now': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price']); await jobs(w); await w.call(APP, 'ask', '1'); await allow(w, ['Item', 'Price']); await jobs(w);
    const { putSet } = await load(w, 'shared.mjs'), [now] = w.db.rows('SELECT place, names, keys, top FROM sources'), stored = () => JSON.stringify([w.db.rows('SELECT name, columns, rows FROM sets'), w.db.rows('SELECT * FROM set_rows')]), before = stored(); assert.match(before, /2\.5/);
    for (const still of [{ ...now, names: '["Item"]' }, { ...now, top: now.top + 1 }, { ...now, keys: '{"Item":"field_2"}' }, { ...now, place: '{"drive":"b!D","item":"ELSE"}' }]) { await w.during(() => putSet(w.db, { source: 1, name: 'x', columns: ['Item'], rows: [['old']], still })); assert.equal(stored(), before, JSON.stringify(still)); }
    await w.during(() => putSet(w.db, { source: 1, name: 'x', columns: ['Item'], rows: [['new']], still: now })); assert.match(stored(), /new/);
  },
  'microsoft: a column taken away while the file is being read stays away': async (w) => {
    const { back } = await connected(w); await back(); await confirm(w, ['Item', 'Price']); await jobs(w); await w.call(APP, 'ask', '1'); await allow(w, ['Item', 'Price']); await jobs(w);
    const answer = w.net['graph.microsoft.com'], read = () => w.call(APP, 'read', '1'); let taken = false;
    w.ms.tag = 'c2'; w.net['graph.microsoft.com'] = async (url, init) => { const r = await answer(url, init); if (String(url).endsWith('/content') && !taken) { taken = true; await confirm(w, ['Item']); } return r; };
    w.clock += 15 * 60_000; await jobs(w); assert.ok(taken);
    assert.ok(!w.db.rows('SELECT json FROM set_rows').some((r) => r.json.includes('2.5')), 'no price is stored any more'); assert.equal(w.db.rows('SELECT columns FROM sets')[0].columns, '["Item"]'); assert.equal(w.db.rows('SELECT state FROM sources')[0].state, 'new', 'it waits for the next round');
    w.clock += 5 * 60_000; await jobs(w); assert.deepEqual(await read(), { ...(await read()), columns: ['Item'], rows: [['Bolt'], ['Nut']] });
  },
  'tables: Excel and CSV as people write them': async (w) => {
    const { guessNames, namesAt, readGrid, tableOf } = await load(w, 'tabular.mjs'), csv = async (s) => (await readGrid(enc(s), { csv: true })).rows, whole = (list, top = guessNames(list)) => tableOf(list, namesAt(list, top), top);
    assert.deepEqual((await readGrid(await excel(w, PRICES))).sheets, ['Prices']);
    assert.deepEqual((await readGrid(await excel(w, [['a'], ['x']]), { sheet: 'Secret' })).rows, [['hidden']]);
    assert.equal(await readGrid(await excel(w, PRICES), { sheet: 'Nothing' }).catch((e) => e.why), 'sheet');
    assert.deepEqual(whole(await csv('Kód;Název;Cena\r\n007;"Šroub; ""M8""";1,50\r\n\r\n12;Matka;\r\n')), { columns: ['Kód', 'Název', 'Cena'], rows: [['007', 'Šroub; "M8"', 1.5], [12, 'Matka', null]] });
    assert.deepEqual([guessNames(await csv('1;2\n3;4\n')), guessNames(await csv(''))], [-1, -1]); assert.deepEqual(whole(await csv('1;2\n3;4\n')), { columns: ['A', 'B'], rows: [[1, 2], [3, 4]] });
    assert.deepEqual(whole(await csv('Name;2025;2026\nJana;1;2\n')), { columns: ['Name', '2025', '2026'], rows: [['Jana', 1, 2]] }, 'years are names too');
    assert.throws(() => tableOf([['a', 'b'], [1, 2]], ['a', 'c'], 0), { why: 'names' });
    const [de] = await csv('1.234;1.234,50;1,234;-2,5;1.5;007;1.2.2026;192.168.100;-1.234.567,8;12.345.678\n'), [en] = await csv('"1,234","1,234.50",1.234,-2.5,"1,5",x\n'), [tab] = await csv('1.234\t1,234\t1,5\n');
    assert.deepEqual([de, en, tab], [['1.234', 1234.5, 1.234, -2.5, 1.5, '007', '1.2.2026', '192.168.100', -1_234_567.8, '12.345.678'], ['1,234', 1234.5, 1.234, -2.5, 1.5, 'x'], ['1.234', '1,234', 1.5]], 'what cannot be told stays a text');
    const old = await excel(w, PRICES, '<workbookPr date1904="1"/>'); assert.equal((await readGrid(old)).rows[2][2], '2031-01-02', 'Excel that counts from 1904');
  },
};
