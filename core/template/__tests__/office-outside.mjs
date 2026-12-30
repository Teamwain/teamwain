// T169 (#1371): apps made elsewhere are only written down. Nothing here may make one look like an app behind our lock. OFFLINE, invented people and addresses.
import assert from 'node:assert/strict';
import { APP, APP2, JANA, OWNER, createDb } from './internal-helpers.mjs';
import { EN, PETR, change, page, withDesk } from './office-base.mjs';

const sql = (w, text, ...v) => w.db.sqlite.prepare(text).run(...v);
const FORM = { name: 'Holidays', about: 'Who is away', url: 'https://holidays.elsewhere.example/x', owner: '', sensitive: 'unknown', built: 'Lovable', note: '' };
const add = (w, fields = {}, options) => change(w, '/outside', { action: 'outside-add', ...FORM, ...fields }, options);
const all = (w) => w.db.rows('SELECT * FROM outside_apps ORDER BY id');
const edit = (w, fields = {}, at = all(w)[0]) => change(w, `/outside?id=${at.id}`, { action: 'outside-edit', id: at.id, was: at.at, ...FORM, ...fields });
const take = (w, at = all(w)[0]) => change(w, `/outside?id=${at.id}`, { action: 'outside-remove', id: at.id, was: at.at });
const past = (w) => w.db.rows("SELECT actor, action, app FROM history WHERE action LIKE 'outside-%' ORDER BY id");
const MARK = '<h2>Apps from elsewhere: we do not watch or protect them</h2>';
/** The overview cut where the apps from elsewhere begin: [ours, elsewhere]. */
const halves = async (w, path = '/') => { const { text } = await page(w, path), at = text.indexOf(MARK); assert.ok(at > 0, path); return [text.slice(0, at), text.slice(at)]; };
const names = (html) => [...html.matchAll(/<a href="\/outside\?id=\d+">([^<]*)/g)].map((m) => m[1]);
const csv = async (w) => (await (await w.admin({ action: 'apps-file' }, { path: '/', headers: EN })).text()).trim().split('\r\n');
const papers = async (w, lang = 'en') => (await w.admin({ action: 'papers' }, { path: '/papers', headers: { 'Accept-Language': lang } })).text();
const older = async (w) => { const db = createDb(w.starters, { until: '0017' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = db; w.db = db; await w.seed(); };

export const OUTSIDE_SCENARIOS = {
  'outside: only an administrator writes one down, changes it and removes it, and the history says so': async (w) => {
    await w.seed(); await w.admin({ action: 'add', email: PETR, role: 'user' });
    for (const options of [{ email: JANA }, { token: '' }, { origin: 'https://evil.example' }]) assert.equal((await add(w, {}, options)).status, 403); assert.equal((await page(w, '/outside', { email: JANA })).status, 403); assert.deepEqual(all(w), []);
    assert.deepEqual([(await add(w, { owner: JANA, sensitive: 'yes', note: 'Ask\nsales' })).to, all(w).map(({ at, ...r }) => r)], ['/', [{ id: 1, ...FORM, owner: JANA, sensitive: 'yes', note: 'Ask\nsales', saved_by: OWNER }]]);
    assert.equal((await edit(w, { name: 'Days off' })).to, '/'); assert.deepEqual([all(w)[0].name, all(w)[0].owner], ['Days off', null]);
    const { outside } = await import(`file://${w.starters}/web-internal-people/src/office/parts/outside.mjs`), row = all(w)[0]; // asked again inside the change: somebody took the role away a moment ago
    for (const [name, more] of [['outside-add', { name: 'Other' }], ['outside-edit', { id: row.id, was: row.at }], ['outside-remove', { id: row.id, was: row.at }]]) await w.during(() => outside.actions[name].run({ db: w.db, me: PETR, now: w.clock, lang: 'en', url: new URL('https://admin.example/outside') }, new Map(Object.entries({ ...FORM, ...more }))));
    assert.deepEqual(all(w), [row]); assert.equal((await take(w)).to, '/'); assert.deepEqual(all(w), []);
    assert.deepEqual(past(w), [['add', 'Holidays'], ['edit', 'Days off'], ['remove', 'Days off']].map(([a, app]) => ({ actor: OWNER, action: `outside-${a}`, app })));
    assert.match((await page(w, '/record')).text, /entry of an app from elsewhere removed · Days off/); assert.ok(!w.logs.some((l) => l.includes('@')));
  },
  'outside: what could pass for an app of ours, or is no address, does not come in': async (w) => {
    await w.seed(); await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: '', url: 'https://faktury.acme.example/', repo: '' });
    for (const [url, says] of [['https://faktury.acme.example/', /belongs to the app Faktury/], ['https://FAKTURY.acme.example.:443/other?x=1', /belongs to the app Faktury/], ['https://admin.example/x', /address of this desk/], ['javascript:alert(1)', /cannot be saved/], ['http://x.example', /cannot be saved/], ['https://a:b@x.example', /cannot be saved/], [`https://x.example/${'a'.repeat(10_000)}`, /cannot be saved/]]) { const no = await add(w, { url }); assert.equal(no.status, 400, url.slice(0, 60)); assert.match(no.text, says); }
    for (const bad of [{ name: 'faktury' }, { name: 'Fak\u200btury' }, { name: '' }, { name: 'x'.repeat(10_000) }, { about: 'x'.repeat(121) }, { built: 'x'.repeat(61) }, { note: 'x'.repeat(501) }, { sensitive: 'maybe' }, { owner: 'nobody@acme.example' }, { owner: 'not an e-mail' }]) assert.equal((await add(w, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    assert.deepEqual([all(w), past(w)], [[], []]); await add(w); const twice = await add(w, { name: 'HOLIDAYS' }); assert.equal(twice.status, 400); assert.match(twice.text, /among the apps from elsewhere already/); assert.equal((await edit(w, { url: 'https://faktury.acme.example' })).status, 400); assert.equal(all(w).length, 1); assert.equal(past(w).length, 1);
    await add(w, { name: 'Číselník' }); assert.match((await add(w, { name: 'číselník' })).text, /among the apps from elsewhere already/); assert.equal((await edit(w, { name: 'ČÍSELNÍK' })).status, 400); assert.equal((await edit(w, { name: 'číselník' }, all(w)[1])).status, 303, 'its own name may be written another way'); assert.equal(all(w).length, 2);
  },
  'outside: what somebody wrote is plain text everywhere': async (w) => {
    await w.seed(); const evil = '<img src=x onerror=alert(1)>"\''; await add(w, { name: evil, about: evil, built: evil, note: evil });
    for (const text of [(await page(w)).text, (await page(w, '/outside?id=1')).text, (await page(w, '/record')).text, await papers(w)]) { assert.doesNotMatch(text, /<img src=x/); assert.match(text, /&lt;img src=x/); }
    sql(w, "UPDATE outside_apps SET url = 'javascript:alert(1)', name = '=1+1'"); assert.doesNotMatch((await page(w, '/outside?id=1')).text, /href="javascript/); assert.match((await csv(w)).at(-1), /^"'=1\+1"/);
  },
  'outside: it stands under our table, says "not protected" at every line and counts nowhere': async (w) => {
    await w.seed(); await change(w, `/app?id=${APP}`, { action: 'level', aud: APP, level: 'normal' }); sql(w, "INSERT INTO owners (aud, owner) SELECT aud, ? FROM apps", OWNER); for (const aud of [APP, APP2]) sql(w, "INSERT INTO health (aud, state, since, checked_at) VALUES (?, 'ok', '2026-12-28T08:00:00.000Z', '2026-12-28T08:00:00.000Z')", aud);
    sql(w, "INSERT INTO sets (id, aud, name, columns, at) VALUES (7, ?, 'Stock', '[\"Item\"]', 'x')", APP2); // so the page Connections offers whom it can connect
    const paths = ['/people', '/links', '/ai', '/usage', '/settings', `/app?id=${APP}`], look = async () => { const out = [(await halves(w))[0], await (await w.desk('/')).text()]; for (const p of paths) { const { status, text } = await page(w, p); assert.equal(status, 200, p); out.push(text.replaceAll(/<table class="history">[^]*?<\/table>/g, '')); } return out; };
    const before = await look(); assert.match(before[0], /<h1>Everything runs<[^]*Nothing waits[^]*>All 2</); await add(w, { sensitive: 'yes' }); await add(w, { name: 'Wages', url: 'https://wages.elsewhere.example' }); assert.deepEqual(await look(), before, 'nothing else on any page changes');
    const [, below] = await halves(w); assert.deepEqual(names(below), ['Holidays', 'Wages']); assert.equal([...below.matchAll(/data-label="Protection"><span>Not watched, not protected</g)].length, 2); assert.doesNotMatch(below, /class="dot|<details|Works|Runs</);
    for (const s of ['<span>Who is away</span>', 'responsible"><span>nobody', 'data"><span>yes', 'data"><span>not known', '<span>Lovable</span>', '<span>holidays.elsewhere.example</span>']) assert.ok(below.includes(s), s); assert.ok(!w.fetched.some((u) => u.includes('elsewhere')), 'nobody opens it');
  },
  'outside: the search goes through them, a filter we cannot answer says so': async (w) => {
    await w.seed(); await add(w, { owner: JANA, sensitive: 'yes' }); await add(w, { name: 'Wages', url: '', sensitive: 'no' }); await add(w, { name: 'Zoo', url: '', about: 'Žluťoučký' }); const see = async (q) => { const [, below] = await halves(w, `/?${q}`); return [names(below).join(), /The filter "([^"]*)&quot;|The filter &quot;(.*?)&quot;/.exec(below)?.[2] ?? null, /some of them: (\d)/.exec(below)?.[1] ?? null]; };
    assert.deepEqual([await see('q=zlut'), await see('q=nothing'), await see('show=alone'), await see('show=sensitive')], [['Zoo', null, null], ['', null, null], ['Wages,Zoo', null, null], ['Holidays', null, '1']]);
    assert.deepEqual([await see('show=bad'), await see('show=idle&q=hol')], [['Holidays,Wages,Zoo', 'Does not work', null], ['Holidays', 'Not used for long', null]]); assert.match((await halves(w, '/?q=nothing'))[1], /No app from elsewhere matches/);
  },
  'outside: a removed person is no longer responsible, nor named as the one who wrote it': async (w) => {
    await w.seed(); await w.admin({ action: 'add', email: PETR, role: 'admin' }); await add(w, { owner: JANA }, { email: PETR }); assert.match((await halves(w))[1], /jana@/); assert.match((await page(w, '/outside?id=1')).text, /Written down [^<]*petr@/);
    for (const email of [JANA, PETR]) await w.admin({ action: 'remove', email }); assert.match((await halves(w))[1], /responsible"><span>nobody</); const { text } = await page(w, '/outside?id=1'); assert.match(text, /by somebody who is no longer here/); assert.doesNotMatch(text, /petr@|jana@/); assert.match((await csv(w)).at(-1), /^"Holidays","Who is away","nobody"/);
  },
  'outside: a database without the new table looks as before, a list that cannot be read is said': async (w) => {
    await older(w); let { status, text } = await page(w); assert.equal(status, 200); assert.doesNotMatch(text, /elsewhere|\/outside/); assert.match(text, /It shows only the apps written down in this desk\./); assert.equal((await csv(w)).length, 3); assert.doesNotMatch(await papers(w), /elsewhere/); assert.match((await page(w, '/outside')).text, /needs an update first/); assert.ok(!w.logs.some((l) => l.includes('part-failed')), 'quietly');
    w.db.migrate('0017_outside.sql'); assert.match((await halves(w))[1], /None yet/); w.db.sqlite.exec('ALTER TABLE outside_apps RENAME COLUMN name TO other');
    ({ status, text } = await page(w)); assert.equal(status, 200); assert.match(text, /The list could not be read now/); assert.doesNotMatch(text, /None yet/); assert.match(text, />Faktury</); assert.equal((await w.admin({ action: 'apps-file' }, { path: '/', headers: EN })).status, 400, 'no file that leaves them out silently');
  },
  'outside: the file and the papers for IT have them apart, with the same sentence': async (w) => {
    await w.seed(); assert.match(await papers(w), /not watch or protect them<\/h2><p>None is written down\. That does not mean/); await add(w, { sensitive: 'yes', note: 'Ask sales' }); const [heads, one, , three] = await csv(w);
    assert.match(heads, /"Who builds it","Where it runs"$/); assert.match(one, /^"Faktury",.*"in this desk"$/); assert.match(three, /^"Holidays","Who is away","nobody","not known","yes",.*"Not watched, not protected",.*"Lovable","elsewhere, not watched, not protected: https:\/\/holidays\.elsewhere\.example\/x"$/); assert.equal(three.split('","').length, heads.split('","').length);
    const text = await papers(w), [ours, rest] = text.split(MARK); assert.doesNotMatch(ours, /Holidays/); assert.match(rest, /^<p>These apps were made elsewhere[^<]*Nothing this file says about the apps holds for them[^]*Holidays<\/td><td>Who is away<\/td><td>nobody<\/td><td>yes<\/td><td>Lovable<\/td><td>elsewhere, not watched, not protected: https:[^<]*<\/td><td>Ask sales</);
    for (const lang of ['cs', 'de']) for (const path of ['/', '/?show=bad', '/outside', '/outside?id=1']) assert.doesNotMatch((await page(w, path, { headers: { 'Accept-Language': lang } })).text, /undefined|\[object|>null<|\{\w+\}/); assert.match((await page(w, '/', { headers: { 'Accept-Language': 'cs' } })).text, /<h2>Appky odjinud: nehlídáme je a nechráníme<\/h2>/); assert.match(await papers(w, 'cs'), /<h2>Appky odjinud: nehlídáme je a nechráníme<\/h2>/);
  },
  'outside: of two administrators who change it at once one is told': async (w) => {
    await w.seed(); await add(w); const seen = all(w)[0]; assert.equal((await edit(w, { note: 'first' }, seen)).status, 303); const late = await edit(w, { note: 'second' }, seen); assert.equal(late.status, 400); assert.match(late.text, /somebody else changed it in the meantime[^]*>first</); assert.equal(all(w)[0].note, 'first'); assert.equal(past(w).length, 2);
    await take(w); await add(w); assert.equal(all(w)[0].id, 2, 'a number is never used again'); assert.equal((await page(w, '/outside?id=1')).status, 404);
  },
  'outside: what somebody wrote is never lost over what somebody else did': async (w) => {
    await w.seed(); await add(w); const seen = all(w)[0]; await edit(w, { name: 'Days off' }); const late = await take(w, seen); assert.equal(late.status, 400); assert.match(late.text, /somebody else changed it in the meantime/); assert.equal(all(w).length, 1, 'removed only as this person saw it');
    const now = all(w)[0]; await take(w); assert.equal((await take(w, now)).to, '/', 'removed twice = removed'); const gone = await edit(w, { note: 'A long note' }, now); assert.equal(gone.status, 400); assert.match(gone.text, /Somebody removed this entry[^]*name="action" value="outside-add"[^]*>A long note</); assert.deepEqual(all(w), []);
    const note = `${'x'.repeat(490)}${'\r\n'.repeat(10)}`; await add(w, { note: `a \r\nb${note.slice(0, 490)}\r\nc` }); assert.equal(all(w)[0]?.note, `a \nb${'x'.repeat(490)}\nc`, 'the end of a line counts once, as in the browser');
    w.adminEnv.APPS_URL = 'https://apps.acme.example/'; assert.match((await add(w, { name: 'Desk', url: 'https://apps.acme.example/x' })).text, /address of this desk/);
  },
  'outside: an app of ours that gets the same name or address later stays apart': async (w) => {
    await w.seed(); await add(w, { name: 'Offers', url: 'https://offers.acme.example' }); const last = async () => /<a href="\/app\?id=\w+">Faktury.*?data-label="Last change"><span>([^<]*)/.exec((await halves(w))[0])[1], before = await last();
    sql(w, "UPDATE outside_apps SET name = 'Faktury'"); await edit(w, { name: 'Offers' }); sql(w, "UPDATE history SET app = 'Faktury', at = '2098-01-01T00:00:00Z' WHERE action LIKE 'outside-%'"); assert.equal(await last(), before, 'its history is not the one of our app');
    await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: '', url: 'https://offers.acme.example/a', repo: '' }); sql(w, "UPDATE outside_apps SET url = 'https://offers.acme.example'"); const [, below] = await halves(w); assert.match(below, /Not watched, not protected<\/span><span>Careful, the app Faktury in this desk has the same address/);
  },
  'outside: a company without any app of ours can already write them down, search and download': async (w) => {
    await withDesk(w); for (const aud of [APP, APP2]) await w.admin({ action: 'remove-app', aud }); assert.match((await halves(w))[0], /There is no app yet/); await add(w); const [above, below] = await halves(w); assert.doesNotMatch(above, /Everything runs|class="find"/); assert.match(below, /class="find"[^]*value="apps-file"[^]*Holidays/); assert.equal((await csv(w)).length, 2);
  },
  'outside: the same address or name is said in the same words wherever the entry stands': async (w) => {
    await w.seed(); await add(w, { note: 'Ask sales' }); const SAYS = { cs: 'Pozor, stejnou adresu nebo název má i appka Faktury v téhle nástěnce. Tenhle zápis opravte nebo odeberte.', en: 'Careful, the app Faktury in this desk has the same address or name. Correct or remove this entry.', de: 'Achtung, die App Faktury in dieser Übersicht hat dieselbe Adresse oder denselben Namen. Korrigieren oder entfernen Sie diesen Eintrag.' };
    const places = async (lang) => { const headers = { 'Accept-Language': lang }; return { overview: (await page(w, '/', { headers })).text, entry: (await page(w, '/outside?id=1', { headers })).text, file: await (await w.admin({ action: 'apps-file' }, { path: '/', headers })).text(), papers: await papers(w, lang) }; };
    const check = async (times) => { for (const [lang, says] of Object.entries(SAYS)) for (const [place, text] of Object.entries(await places(lang))) assert.equal(text.split(says).length - 1, times, `${place} ${lang}`); };
    await check(0); assert.match((await places('en')).papers, /<td>Ask sales<\/td>/);
    await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: '', url: 'https://holidays.elsewhere.example/', repo: '' }); await check(1); const { file, papers: it } = await places('en'); assert.match(file, /"Not watched, not protected\. Careful, the app Faktury/); assert.match(it, /Correct or remove this entry\. · Ask sales<\/td>/);
    await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: '', url: '', repo: '' }); await check(0); sql(w, "UPDATE outside_apps SET name = 'FAKTURY'"); await check(1);
  },
  'outside: an entry that was not written is not said to be, the words stay': async (w) => {
    await w.seed(); await w.admin({ action: 'add', email: PETR, role: 'admin' }); const real = w.db.batch.bind(w.db); let take1 = true; // the role goes between the check of the page and the change itself
    w.db.batch = (list) => { if (take1) { take1 = false; sql(w, "UPDATE people SET role = 'user' WHERE email = ?", PETR); } return real(list); };
    const no = await add(w, { note: 'A long note' }, { email: PETR }); w.db.batch = real; assert.equal(take1, false); assert.deepEqual([no.status, no.to, all(w), past(w)], [400, null, [], []]); assert.match(no.text, /Nothing was saved, because you are no longer an administrator\.[^]*>A long note</);
    assert.equal((await add(w)).to, '/');
  },
  'outside: the address of this desk is known also with a full stop at the end of the host': async (w) => {
    await w.seed(); const { outside } = await import(`file://${w.starters}/web-internal-people/src/office/parts/outside.mjs`), tell = (at, url) => w.during(() => outside.actions['outside-add'].run({ db: w.db, env: { APPS_URL: 'https://apps.acme.example./' }, me: OWNER, now: w.clock, lang: 'en', url: new URL(at) }, new Map(Object.entries({ ...FORM, url }))));
    for (const at of ['https://admin.example/outside', 'https://admin.example./outside']) for (const url of ['https://admin.example/x', 'https://admin.example./x', 'https://ADMIN.example.:443/', 'https://apps.acme.example/']) assert.equal(await tell(at, url), 'This is the address of this desk.', `${at} ${url}`);
    assert.deepEqual(all(w), []); assert.deepEqual(await tell('https://admin.example./outside', FORM.url), { go: '/' });
  },
};
