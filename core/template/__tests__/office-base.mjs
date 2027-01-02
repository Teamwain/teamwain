// T103a (#1203): the office - all apps on one page for the administrator, the desk of a colleague, the core that apps may ask.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, DESK_APP, JANA, OWNER, SIGNERS, connection, createDb } from './internal-helpers.mjs';

export const PETR = 'petr@acme.example';
export const EN = { 'Accept-Language': 'en' };
export const page = async (w, path = '/', options = {}) => { const res = await w.admin(null, { path, headers: EN, ...options }); return { status: res.status, text: await res.text(), res }; };
/** A change on a page of the office; `ok` = the page it goes back to. */
export const change = async (w, path, fields, options = {}) => { const res = await w.admin(fields, { path, headers: EN, ...options }); return { status: res.status, to: res.headers.get('Location'), text: await res.text() }; };
/** What the page of a source sends along: what was confirmed when it was opened. From the page itself, or from the database where a test does not open it. */
export const shownOn = (text) => /name="shown" value="([^"]*)"/.exec(text)?.[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&') ?? '';
export const shownNow = (w, id = 1) => { const s = w.db.rows('SELECT place, names, keys, top, sensitive FROM sources WHERE id = ?', Number(id))[0]; return s ? JSON.stringify(Object.values(s)) : ''; };
export const withDesk = async (w) => { await w.seed(); w.db.sqlite.prepare("INSERT INTO settings VALUES ('desk_aud', ?, '2026-12-27', 'setup')").run(JSON.stringify(DESK_APP)); await w.admin({ action: 'add-app', aud: DESK_APP, name: 'Desk' }); return w; };
/** Every app has somebody who is responsible, so nothing waits because of that (T139, #1295). */
const allOwned = (w) => w.db.sqlite.prepare('INSERT INTO owners (aud, owner) SELECT aud, ? FROM apps').run(OWNER);
const app = `/app?id=${APP}`;

export const OFFICE_SCENARIOS = {
  'office: all apps on one page, "everything runs" only when it is known': async (w) => {
    await w.seed(); allOwned(w);
    const { text } = await page(w);
    assert.match(text, /Faktury[^]*Sklad/);
    assert.match(text, /<h1>Apps of the company<\/h1>/);
    assert.ok(!text.includes('Everything runs'), 'nobody has checked anything yet');
    assert.match(text, /Nothing waits for you/);
    assert.equal((await page(w, '/', { email: JANA })).status, 403);
    assert.equal((await page(w, app, { email: JANA })).status, 403);
  },
  'office: importance and the card of an app': async (w) => {
    await w.seed();
    assert.deepEqual(await change(w, app, { action: 'level', aud: APP, level: 'critical' }), { status: 303, to: app, text: '' });
    assert.match((await page(w, app)).text, /value="critical" aria-pressed="true"[^]*every 5 minutes/);
    const card = { action: 'card', aud: APP, about: 'Prices <b>and</b> offers', url: 'https://faktury.example/', owner: OWNER, repo: 'acme/faktury', sensitive: 'yes' };
    assert.equal((await change(w, app, card)).status, 303);
    const { text } = await page(w, app);
    assert.match(text, /Prices &lt;b&gt;and&lt;\/b&gt; offers/);
    assert.match(text, /href="https:\/\/faktury\.example\/">Open the app/);
    assert.equal(w.db.rows('SELECT level FROM cards WHERE aud = ?', APP)[0].level, 'critical', 'the rest of the card stays');
    for (const bad of [{ url: 'javascript:alert(1)' }, { url: 'http://x.example' }, { repo: '../x' }, { about: 'x'.repeat(121) }, { aud: 'x' }]) assert.equal((await change(w, app, { ...card, ...bad })).status, 400, JSON.stringify(bad));
    for (const bad of [{ action: 'level', aud: APP, level: 'top' }, { action: 'state', aud: APP, state: 'waiting' }, { action: 'nothing' }, { action: 'constructor' }, { action: 'seen', id: '1 OR 1' }, { action: 'message', id: '1', state: 'new' }]) assert.equal((await change(w, app, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await page(w, '/app?id=x')).status, 404);
    assert.equal((await page(w, `/app?id=${'9'.repeat(64)}`)).status, 404);
  },
  'office: a stopped app lets nobody in, the other one works, nothing is lost': async (w) => {
    await w.seed();
    const { ours } = SIGNERS, open = async () => (await w.openApp(await ours.sign(w.appClaims()))).status;
    assert.equal(await open(), 200);
    assert.equal((await change(w, app, { action: 'state', aud: APP, state: 'stopped' })).status, 303);
    assert.equal(await open(), 403);
    await w.admin({ action: 'allow', email: JANA, aud: APP2 });
    assert.equal(await w.askList(await ours.sign(w.appClaims({ aud: [APP2] }))), true);
    assert.equal((await change(w, app, { action: 'state', aud: APP, state: 'running' })).status, 303);
    assert.equal(await open(), 200);
    assert.deepEqual(w.db.rows("SELECT action FROM history WHERE action LIKE '%-app' AND app = 'Faktury'").map((r) => r.action), ['add-app', 'stop-app', 'start-app']);
    w.db.sqlite.exec('DROP TABLE cards');
    assert.equal(await open(), 403, 'a card that disappeared keeps the app closed');
  },
  'office: who may enter reads that the app is stopped, a stranger does not; an older gate says the usual': async (w) => {
    await w.seed();
    const { ours, theirs } = SIGNERS, NOBODY = 'nobody@else.example';
    const TITLES = { cs: 'Appka je teď zastavená', en: 'The app is stopped now', de: 'Die App ist jetzt angehalten' }, ALL = { cs: 'Appky firmy jsou teď zavřené', en: 'The apps of the company are closed now', de: 'Die Apps der Firma sind jetzt geschlossen' };
    const text = async (email, lang) => { const res = await w.openApp(await ours.sign(w.appClaims({ email })), '/', { 'Accept-Language': lang }); assert.equal(res.status, 403); return res.text(); };
    const usual = {};
    for (const lang of Object.keys(TITLES)) usual[lang] = await text(NOBODY, lang);
    await change(w, app, { action: 'state', aud: APP, state: 'stopped' });
    for (const [lang, title] of Object.entries(TITLES)) {
      const html = await text(JANA, lang);
      assert.ok(html.includes(`<h1>${title}</h1>`), lang);
      assert.doesNotMatch(html, /Požádej|Ask the|Bitte den|@/, 'no advice to ask for an access');
      for (const email of [NOBODY, OWNER]) assert.equal(await text(email, lang), usual[lang], 'without access to this app: byte for byte the usual page');
      assert.equal(await (await w.openApp(null, '/', { 'Accept-Language': lang })).text(), usual[lang], 'not signed in');
    }
    const stopped = (...args) => w.during(() => w.people.appStopped(...args));
    assert.equal(await stopped(await ours.sign(w.appClaims())), true);
    for (const args of [[null, APP, JANA], ['a.b.c', APP, JANA], [await theirs.sign(w.appClaims()), APP, JANA], [await ours.sign(w.appClaims({ email: NOBODY })), APP, JANA]]) assert.equal(await stopped(...args), false, 'the list trusts only a signed token');
    const known = w.appEnv.PEOPLE;
    w.appEnv.PEOPLE = connection({ mayEnter: (token) => w.people.mayEnter(token), appsClosed: (token) => w.people.appsClosed(token) });
    assert.equal(await text(JANA, 'en'), usual.en, 'an older gate does not know the question');
    const says = (answer) => { w.appEnv.PEOPLE = connection({ mayEnter: async () => false, appsClosed: async () => false, appStopped: answer }); };
    for (const odd of ['yes', 1, {}]) { says(async () => odd); assert.equal(await text(JANA, 'en'), usual.en, 'only a plain true'); }
    w.hurry = true; says(() => new Promise(() => {})); assert.equal(await text(JANA, 'en'), usual.en, 'a gate that hangs'); w.hurry = false;
    w.appEnv.PEOPLE = known;
    await w.admin({ action: 'close-apps' });
    assert.ok((await text(JANA, 'cs')).includes(`<h1>${ALL.cs}</h1>`), 'all apps closed is said first');
    await w.admin({ action: 'open-apps' });
    w.db.sqlite.exec(`UPDATE cards SET state = 'waiting' WHERE aud = '${APP}'`);
    assert.equal(await text(JANA, 'en'), usual.en, 'an app that has never been open is not a stopped one');
    await change(w, app, { action: 'state', aud: APP, state: 'running' });
    assert.equal(await stopped(await ours.sign(w.appClaims())), false);
    w.db.sqlite.exec("DROP TABLE cards; DELETE FROM d1_migrations WHERE name = '0006_office.sql'");
    assert.equal(await stopped(await ours.sign(w.appClaims())), false, 'an older database has no stopped apps');
  },
  'office: changes only by an administrator, from this very page, and read whole first': async (w) => {
    await w.seed();
    const stop = { action: 'state', aud: APP, state: 'stopped' }, state = () => w.db.rows('SELECT state FROM cards WHERE aud = ?', APP)[0]?.state;
    assert.equal((await change(w, app, stop, { email: JANA })).status, 403);
    assert.equal((await change(w, app, stop, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await change(w, app, stop, { origin: null })).status, 403);
    assert.equal((await change(w, app, { ...stop, more: 'x'.repeat(70_000) })).status, 413);
    assert.equal(state(), undefined);
    await w.admin({ action: 'add', email: PETR, role: 'admin' });
    const { saveCard, saveSetting, setMessage, markSeen } = await import(join(w.starters, 'web-internal-people/src/office/data.mjs'));
    await w.during(async () => { await saveCard(w.db, JANA, APP, { state: 'stopped' }); await saveSetting(w.db, JANA, 'look', { name: 'x' }); await setMessage(w.db, JANA, 1, 'done'); await markSeen(w.db, JANA, 9); });
    assert.deepEqual([state(), w.db.rows('SELECT * FROM settings').length], [undefined, 0], 'asked again inside the change');
  },
  'office: an older database shows the list of people as before': async (w) => {
    const old = createDb(w.starters, { until: '0006' });
    for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old;
    await w.seed();
    const home = await w.admin(null, { path: '/' });
    assert.deepEqual([home.status, home.headers.get('Location')], [303, '/people']);
    assert.equal((await page(w, '/settings')).status, 404);
    assert.match((await page(w, '/people')).text, /People in the company/);
    const { ours } = SIGNERS;
    assert.equal((await w.openApp(await ours.sign(w.appClaims()))).status, 200);
    assert.equal(await w.askClosed(await ours.sign(w.appClaims())), false);
    assert.equal((await w.admin({ action: 'remove-app', aud: APP2 })).status, 303, 'an app goes away also there');
  },
  'desk: a colleague sees only their running apps, an administrator also the way to the administration': async (w) => {
    await withDesk(w);
    await w.admin({ action: 'allow', email: JANA, aud: APP2 });
    await change(w, app, { action: 'card', aud: APP, about: 'Offers', url: 'https://faktury.example/', owner: '', repo: '' });
    let text = await (await w.desk()).text();
    assert.match(text, /href="https:\/\/faktury\.example\/"[^]*Faktury[^]*Offers[^]*Sklad/);
    assert.ok(!text.includes('Administration') && !text.includes('Desk<'), text);
    await change(w, `/app?id=${APP2}`, { action: 'state', aud: APP2, state: 'stopped' });
    text = await (await w.desk()).text();
    assert.ok(!text.includes('Sklad'));
    const mine = await (await w.desk('/', undefined, { email: OWNER })).text();
    assert.ok(mine.includes('https://admin.example/') && !mine.includes('Faktury'), 'an administrator is let into apps like anybody else');
    assert.equal((await w.desk('/x')).status, 404);
    for (const file of ['/theme.css', '/components.css']) assert.equal(await (await w.desk(file)).text(), `BRAND ${file}`);
    for (const path of ['/components.css.map', '/x.css', '/x/components.css', '/..%2ftheme.css']) assert.equal((await w.desk(path)).status, 404, path);
    assert.match(await (await w.desk('/', undefined, { lang: 'cs' })).text(), /Vaše appky/);
  },
  'desk: only people on the list, only with a sign-in for the desk, never while the apps are closed': async (w) => {
    await withDesk(w);
    assert.equal((await w.desk()).status, 200);
    assert.equal((await w.desk('/', undefined, { email: 'stranger@acme.example' })).status, 403);
    assert.equal((await w.desk('/', undefined, { claims: { aud: [APP] } })).status, 403);
    assert.equal((await w.desk('/', undefined, { token: '' })).status, 403);
    for (const file of ['/theme.css', '/components.css']) assert.equal((await w.desk(file, undefined, { token: '' })).status, 403, 'not even a file');
    for (const file of ['/theme.css', '/components.css']) assert.equal((await w.admin(null, { path: file, token: '' })).status, 403, 'nor in the administration');
    await w.admin({ action: 'close-apps' });
    const closed = await w.desk();
    assert.equal(closed.status, 403);
    assert.match(await closed.text(), /The apps of the company are closed now/);
    await w.admin({ action: 'open-apps' });
    await w.admin({ action: 'remove', email: JANA });
    assert.equal((await w.desk()).status, 403, 'removed = out at once');
    w.db.sqlite.exec("DELETE FROM settings WHERE key = 'desk_aud'");
    assert.equal((await w.desk('/', undefined, { email: OWNER })).status, 403, 'a desk nobody set up is closed');
  },
  'desk: one sentence goes to the administrator, who decides': async (w) => {
    await withDesk(w); allOwned(w);
    const res = await w.desk('/problem', { action: 'problem', aud: APP, text: 'The price is <missing> transport' });
    assert.deepEqual([res.status, res.headers.get('Location')], [303, '/?sent']);
    assert.match(await (await w.desk('/?sent')).text(), /the administrator has it[^]*Waits for the administrator/);
    await w.desk('/missing', { action: 'wish', text: 'An app for holidays' });
    let { text } = await page(w);
    assert.match(text, /Something waits for you/);
    assert.match(text, /jana@ucetni\.example reports: The price is &lt;missing&gt; transport[^]*Faktury/);
    assert.match(text, /jana@ucetni\.example wishes: An app for holidays/);
    assert.equal((await change(w, '/', { action: 'message', id: 1, state: 'work' })).status, 303);
    ({ text } = await page(w));
    assert.match(text, /Being repaired[^]*Copy the text into its project/);
    assert.ok(!/<pre>[^<]*jana@/.test(text), 'the AI does not get the name of the colleague');
    await change(w, '/', { action: 'message', id: 1, state: 'done' });
    await change(w, '/', { action: 'message', id: 2, state: 'closed' });
    assert.match((await page(w)).text, /Nothing waits for you/);
    assert.match(await (await w.desk()).text(), /transport[^]*Done/);
  },
  'desk: nothing about a foreign app, nothing from another page, not without an end': async (w) => {
    await withDesk(w);
    const count = () => w.db.rows('SELECT COUNT(*) AS n FROM messages')[0].n, send = (fields, options) => w.desk('/problem', { action: 'problem', aud: APP, text: 'It does not work', ...fields }, options);
    assert.equal((await send({ aud: APP2 })).status, 400, 'an app they may not enter');
    const short = await send({ text: ' a ' }); assert.equal(short.status, 400); assert.match(await short.text(), /<textarea name="text"[^>]*> a <\/textarea>/, 'what was written stays');
    assert.equal((await send({ text: 'x'.repeat(2001) })).status, 400);
    assert.equal((await send({ text: 'x'.repeat(40_000) })).status, 413);
    assert.equal((await send({}, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await send({}, { origin: null })).status, 403);
    assert.equal(count(), 0);
    assert.equal((await send({ aud: '' })).status, 303, 'somewhere else');
    for (let i = 0; i < 25; i += 1) await send();
    assert.equal(count(), 20, 'at most twenty a day from one person');
  },
  'core: who asks is known from the connection, not from the app': async (w) => {
    await w.seed();
    for (const aud of [undefined, 'x', '9'.repeat(64), APP]) assert.deepEqual(await w.call(aud, 'constructor'), { error: 'refused' }, String(aud));
    assert.equal((await w.core.default.fetch()).status, 404, 'nothing for the internet');
  },
  'core: a job that fails does not stop the others, and each has its own pace': async (w) => {
    await w.seed();
    const ran = [], job = (id, every, run = async () => { ran.push(id); }) => ({ jobs: [{ id, every, run }] });
    const parts = [job('a', 5), job('broken', 5, async () => { throw new TypeError('secret'); }), job('b', 60)];
    await w.during(async () => { await w.core.runJobs(w.coreEnv, 3_600_000 * 24, parts); await w.core.runJobs(w.coreEnv, 3_600_000 * 24 + 300_000, parts); });
    assert.deepEqual(ran, ['a', 'b', 'a']);
    assert.ok(w.logs.some((l) => l.includes('job-failed') && l.includes('broken')) && !w.logs.some((l) => l.includes('secret')));
  },
};
