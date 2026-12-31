// T150 (#1336): all apps of the company on one page. It only joins what the parts know: administrators only, "not known" instead of a guess, a fixed number of questions. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, createDb } from './internal-helpers.mjs';
import { PETR, change, page, withDesk } from './office-base.mjs';
import { withApps } from './office-watch.mjs';

const app = (aud) => `/app?id=${aud}`, load = (w, file) => import(`file://${join(w.starters, 'web-internal-people/src/office', file)}`);
const sql = (w, text, ...v) => w.db.sqlite.prepare(text).run(...v);
const own = (w, aud = APP, email = OWNER) => sql(w, 'INSERT INTO owners (aud, owner) VALUES (?, ?)', aud, email);
const health = (w, aud, state, version = '', deployed = '') => sql(w, "INSERT INTO health (aud, state, since, checked_at, version, deployed_at) VALUES (?, ?, '2026-12-28T08:00:00.000Z', '2026-12-28T08:00:00.000Z', ?, ?)", aud, state, version, deployed);
const told = (w, aud, kind) => sql(w, "INSERT INTO notices (at, aud, kind) VALUES ('2026-12-28T08:00:00.000Z', ?, ?)", aud, kind);
/** The row of one app in the table, null = it is not shown. */
const line = async (w, name = 'Faktury', path = '/') => new RegExp(`<tr><th scope="row"><a href="/app\\?id=\\w+">${name}</a>.*?</tr>`).exec((await page(w, path)).text)?.[0] ?? null;
const names = async (w, query) => [...(await page(w, `/?${query}`)).text.matchAll(/<th scope="row"><a [^>]*>([^<]*)/g)].map((m) => m[1]);
const cards = async (w) => ((await page(w)).text.match(/<div class="wait">.*?<\/div><\/div>/g) ?? []);
const file = async (w, options = {}) => w.admin({ action: 'apps-file' }, { path: '/', headers: { 'Accept-Language': 'en' }, ...options });
/** Sklad lends a table to Faktury. */
const lend = (w, state = 'allowed') => { sql(w, "INSERT INTO sets (id, aud, name, columns, at) VALUES (7, ?, 'Stock', '[\"Item\"]', 'x')", APP2); sql(w, "INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES (?, 7, '[\"Item\"]', ?, 'x', 'x')", APP, state); };

export const OVERVIEW_SCENARIOS = {
  'overview: the page, the file and the page of an app are for administrators only': async (w) => {
    await w.seed();
    for (const path of ['/', '/?show=alone', app(APP)]) { assert.equal((await page(w, path)).status, 200); for (const options of [{ email: JANA }, { token: '' }, { email: 'nobody@else.example' }]) { const no = await page(w, path, options); assert.equal(no.status, 403, path); assert.doesNotMatch(no.text, /Faktury/); } }
    assert.equal((await file(w)).status, 200);
    for (const options of [{ email: JANA }, { token: '' }, { origin: 'https://evil.example' }, { origin: null }]) { const no = await file(w, options); assert.equal(no.status, 403); assert.doesNotMatch(await no.text(), /Faktury/); }
    assert.ok(!w.logs.some((l) => l.includes('@')), 'no e-mail in the log');
  },
  'overview: an app without an owner waits, one with sensitive data is said first and only once': async (w) => {
    await w.seed(); let all = await cards(w); assert.equal(all.length, 1); assert.match(all[0], /need an owner: 2/);
    sql(w, "INSERT INTO cards (aud, sensitive, updated_at) VALUES (?, 1, 'x')", APP2); lend(w); all = await cards(w); // Faktury reads it, so it holds sensitive data too
    assert.equal(all.length, 1); assert.match(all[0], /sensitive data and no owner: 2/); assert.match(all[0], new RegExp(`href="/app\\?id=${APP}">Faktury`));
    own(w, APP); all = await cards(w); assert.match(all[0], /sensitive data and no owner: 1/); assert.doesNotMatch(all[0], /Faktury/);
    own(w, APP2); assert.deepEqual(await cards(w), []); assert.match((await page(w)).text, /Nothing waits for you\./);
  },
  'overview: an app that does not work waits, a stopped one does not': async (w) => {
    await w.seed(); own(w, APP); own(w, APP2); health(w, APP, 'bad'); health(w, APP2, 'ok');
    const all = await cards(w); assert.equal(all.length, 1); assert.match(all[0], new RegExp(`do not work: 1.*href="/app\\?id=${APP}">Faktury`)); assert.deepEqual(await names(w, 'show=bad'), ['Faktury']);
    sql(w, "INSERT INTO cards (aud, state, updated_at) VALUES (?, 'stopped', 'x')", APP); assert.deepEqual([await cards(w), await names(w, 'show=bad')], [[], []]);
  },
  'overview: an app that went back to an older version waits until a newer one works or somebody has read it': async (w) => {
    await w.seed(); own(w, APP); own(w, APP2); told(w, APP, 'changed'); assert.deepEqual(await cards(w), []);
    told(w, APP, 'reverted'); told(w, APP, 'outage'); told(w, APP2, 'changed'); let all = await cards(w); assert.equal(all.length, 1); assert.match(all[0], new RegExp(`older version: 1.*href="/app\\?id=${APP}">Faktury`));
    told(w, APP, 'repaired'); assert.deepEqual(await cards(w), []);
    told(w, APP, 'reverted'); assert.equal((await cards(w)).length, 1); await change(w, '/', { action: 'seen', id: 99 }); assert.deepEqual(await cards(w), []);
  },
  'overview: a part that cannot answer is never "nothing waits"': async (w) => {
    await w.seed(); own(w, APP); own(w, APP2); assert.match((await page(w)).text, /Nothing waits/); w.db.sqlite.exec('ALTER TABLE sources RENAME COLUMN names TO other');
    const { status, text } = await page(w); assert.equal(status, 200); assert.doesNotMatch(text, /Nothing waits/); assert.match(text, /could not find out everything that waits/);
  },
  'overview: the table says what the parts know': async (w) => {
    await withDesk(w); assert.equal((await names(w, '')).join(), 'Faktury,Sklad', 'the desk is no app'); lend(w); own(w, APP, JANA); sql(w, "INSERT INTO cards (aud, about, sensitive, updated_at) VALUES (?, 'What is where', 1, 'x')", APP2);
    health(w, APP, 'ok', 'v7', '2099-01-02T03:04:05Z'); sql(w, "INSERT INTO builders VALUES (?, 'copilot')", APP);
    let row = await line(w); for (const s of ['<span>jana@ucetni.example</span>', '<span>Sensitive data</span>', '<span>Reads from: Sklad: Stock</span>', 'May enter: 1<', 'Works<', '<span>Version v7</span>', '2099', 'new version', '<span>Copilot</span>']) assert.ok(row.includes(s), `${s}: ${row}`);
    row = await line(w, 'Sklad'); for (const s of ['<span>What is where</span>', '<span>nobody</span>', 'Gives to: Faktury', 'May enter: 0<', 'Version: not known', '<span>not known</span></td></tr>', 'Use: not known']) assert.ok(row.includes(s), `${s}: ${row}`);
    await change(w, app(APP), { action: 'state', aud: APP2, state: 'stopped' }); row = await line(w, 'Sklad'); assert.match(row, /stopped the app<.*/); assert.match(row, /Stopped</);
    sql(w, "INSERT INTO history (at, actor, action, app) VALUES ('2098-01-01T00:00:00Z', ?, 'ask-access', 'Sklad')", JANA); assert.doesNotMatch(await line(w, 'Sklad'), /2098/, 'a question changes nothing');
    w.db.sqlite.exec("UPDATE links SET state = 'asked'"); assert.doesNotMatch(await line(w), /Reads from/, 'only what is allowed'); assert.match((await page(w)).text, /This table shows only the apps written down in this desk\./);
  },
  'overview: what an author wrote is plain text': async (w) => {
    await w.seed(); const evil = '<img src=x onerror=alert(1)>"\'';
    sql(w, "INSERT INTO cards (aud, about, updated_at) VALUES (?, ?, 'x')", APP, evil); sql(w, 'UPDATE apps SET name = ? WHERE aud = ?', `${evil}2`, APP2); lend(w); health(w, APP, 'ok', evil); sql(w, 'INSERT INTO builders VALUES (?, ?)', APP, evil);
    for (const path of ['/', app(APP), app(APP2), `/?q=${encodeURIComponent(evil)}`]) { const { text } = await page(w, path); assert.doesNotMatch(text, /<img src=x/, path); assert.match(text, /&lt;img src=x/, path); }
    assert.match(await line(w), /data-label="Who builds it"><span>not known</, 'a word we do not know is no builder');
  },
  'overview: search and filters stand in the address and need no script': async (w) => {
    await w.seed(); own(w, APP); sql(w, "INSERT INTO cards (aud, about, updated_at) VALUES (?, 'Žluťoučký přehled', 'x')", APP2);
    assert.deepEqual([await names(w, 'q=FAKT'), await names(w, 'q=zlutoucky'), await names(w, 'show=alone'), await names(w, 'show=alone&q=fakt'), await names(w, 'show=sensitive'), await names(w, 'show=constructor')], [['Faktury'], ['Sklad'], ['Sklad'], [], [], ['Faktury', 'Sklad']]);
    assert.match((await page(w, '/?show=constructor')).text, /aria-current="true">All 2</);
    assert.deepEqual(await names(w, `q=${OWNER}`), [], 'people are not searched for'); const { text } = await page(w, '/?show=alone&q=skl');
    assert.match(text, /<form class="find" method="get" action="\/"><input type="hidden" name="show" value="alone">.*?name="q" value="skl"/); assert.match(text, /href="\/\?show=alone&amp;q=skl" aria-current="true">Without an owner 1</); assert.match((await page(w, '/?q=nothing')).text, /No app matches this/);
  },
  'overview: "not used for long" is said only when it is known': async (w) => {
    await w.seed(); assert.match((await page(w, '/?show=idle')).text, />Not used for long \?<[^]*do not know it about some apps: 2\..*30 days/); assert.deepEqual(await names(w, 'show=idle'), []);
    const { dayOf } = await import(`file://${join(w.starters, 'web-internal-people/src/usage.mjs')}`), day = (n) => dayOf(w.clock - n * 86_400_000), on = (n) => sql(w, "INSERT INTO settings VALUES ('usage', ?, 'x', 'x') ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify({ on: true, since: day(n) }));
    on(10); w.db.sqlite.exec("UPDATE app_since SET at = '2020-01-01T00:00:00Z'; DELETE FROM history WHERE action = 'start-app'"); for (let n = 0; n < 40; n += 1) sql(w, 'INSERT INTO usage_alive VALUES (?)', day(n)); sql(w, 'INSERT INTO usage VALUES (?, ?, 1)', day(40), APP); sql(w, 'INSERT INTO usage VALUES (?, ?, 1)', day(1), APP2);
    assert.deepEqual(await names(w, 'show=idle'), []); assert.match((await page(w, '/?show=idle')).text, /some apps: 1\./, 'not counted long enough');
    on(60); assert.deepEqual(await names(w, 'show=idle'), ['Faktury']); assert.doesNotMatch((await page(w, '/?show=idle')).text, /do not know it about/);
  },
  'overview: 50 apps and 300 people are the same number of questions as two apps': async (w) => {
    await w.seed(); sql(w, "INSERT INTO settings VALUES ('ai', '{\"model\":\"m\"}', 'x', 'x')"); const count = async () => { const out = []; for (const path of ['/', '/?show=idle', app(APP)]) { w.db.queries = 0; assert.equal((await page(w, path)).status, 200); out.push(w.db.queries); } w.db.queries = 0; await file(w); return [...out, w.db.queries]; }, few = await count();
    for (let i = 0; i < 300; i += 1) sql(w, "INSERT INTO people VALUES (?, 'user', 'x')", `p${i}@acme.example`);
    for (let i = 10; i < 58; i += 1) { const aud = `${i}`.repeat(32); sql(w, 'INSERT INTO apps VALUES (?, ?)', aud, `App ${i}`); sql(w, 'INSERT INTO grants SELECT ?, email FROM people', aud); health(w, aud, i % 2 ? 'ok' : 'bad'); told(w, aud, 'reverted'); own(w, aud); sql(w, 'INSERT INTO ai_apps (aud, allowed) VALUES (?, 1)', aud); }
    assert.deepEqual(await count(), few); assert.equal((await names(w, '')).length, 50); assert.match(await line(w, 'App 20'), /May enter: 302<.*AI this month: 0 of 1000 questions/); assert.ok((await cards(w)).length <= 4, 'many are one card');
  },
  'overview: a database without the newer tables says "not known"': async (w) => {
    const old = createDb(w.starters, { until: '0007' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await w.seed();
    const { status } = await page(w); assert.equal(status, 200); const row = await line(w); for (const s of ['responsible"><span>not known', 'Sensitive data: not known', 'Connections: not known', 'Use: not known', 'AI this month: not known', 'Version: not known', 'builds it"><span>not known']) assert.ok(row.includes(s), `${s}: ${row}`);
    assert.equal((await page(w, app(APP))).status, 200); assert.equal((await file(w)).status, 200); assert.doesNotMatch((await page(w, app(APP))).text, /name="builder"/, 'nowhere to write it');
    const before = old.rows('SELECT * FROM cards'); assert.equal((await change(w, app(APP), { action: 'level', aud: APP, level: 'tool' })).status, 303); assert.equal(before.length, 0);
    assert.ok(!w.logs.some((l) => /@|SELECT/.test(l)));
  },
  'overview: the change of the database only adds': async (w) => {
    const old = createDb(w.starters, { until: '0016' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await w.seed(); await change(w, app(APP), { action: 'card', aud: APP, about: 'Offers', url: '', repo: '' });
    const all = () => old.rows("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '%builders%' ORDER BY name").map(({ name, sql: s }) => [name, s, /^CREATE TABLE/.test(s ?? '') && name !== 'd1_migrations' ? old.rows(`SELECT * FROM "${name}"`) : null]), before = all();
    assert.equal((await page(w)).status, 200); assert.ok(!w.logs.some((l) => l.includes('part-failed')), 'quietly'); old.migrate('0016_builders.sql'); assert.deepEqual(all(), before); assert.equal((await page(w)).status, 200);
  },
  'overview: who builds the app is chosen from a list by an administrator, never guessed': async (w) => {
    await w.seed(); await w.admin({ action: 'add', email: PETR, role: 'user' }); const card = { action: 'card', aud: APP, about: '', url: '', repo: '' }, rows = () => w.db.rows('SELECT aud, builder FROM builders');
    await change(w, app(APP), card); assert.deepEqual(rows(), []); assert.equal((await change(w, app(APP), { ...card, builder: 'own', 'builder-was': '' })).status, 303); assert.deepEqual(rows(), [{ aud: APP, builder: 'own' }]); assert.match(await line(w), /own model/); assert.match((await page(w, app(APP))).text, /<option value="own" selected>/);
    for (const bad of ['Claude', 'constructor', 'x']) assert.equal((await change(w, app(APP), { ...card, builder: bad, 'builder-was': 'own' })).status, 400, bad); await change(w, app(APP), card); assert.equal(rows().length, 1, 'an older form says nothing about it');
    const { saveBuilder } = await load(w, 'overview.mjs'); for (const v of ['claude', '']) await w.during(() => w.db.batch(saveBuilder(w.db, PETR, APP, v, 'own'))); assert.deepEqual(rows(), [{ aud: APP, builder: 'own' }], 'asked again inside the change');
    await change(w, app(APP), { ...card, builder: '', 'builder-was': 'own' }); assert.deepEqual(rows(), [{ aud: APP, builder: '' }], 'a choice too, `office app` keeps it'); assert.match(await line(w), /builds it"><span>not known</);
  },
  'overview: the page of an app says the same in one place, with today\'s two buttons': async (w) => {
    await w.seed(); own(w); lend(w); health(w, APP, 'ok', 'v7'); const { text } = await page(w, app(APP));
    assert.match(text, /href="\/people">Change access<[^]*name="state" value="stopped"><button class="btn">Close the app<[^]*<h2>In short<\/h2>[^]*owner@acme\.example[^]*Reads from: Sklad: Stock[^]*Running version<\/strong><span>v7[^]*Who builds it/);
    assert.equal((await change(w, app(APP), { action: 'state', aud: APP, state: 'stopped' })).status, 303); assert.match((await page(w, app(APP))).text, /name="state" value="running"/);
  },
  'overview: the file has every app and nothing in it runs': async (w) => {
    await w.seed(); own(w); lend(w); sql(w, "INSERT INTO cards (aud, about, updated_at) VALUES (?, '=HYPERLINK(\"x\")', 'x')", APP2); const res = await file(w), text = await res.text(), lines = text.trim().split('\r\n');
    assert.deepEqual([res.headers.get('Content-Type'), res.headers.get('Content-Disposition'), res.headers.get('Cache-Control')], ['text/csv; charset=utf-8', 'attachment; filename="teamwain-apps.csv"', 'no-store']);
    assert.equal(lines.length, 3); assert.match(lines[0], /^\uFEFF?"App","What it is for","Who is responsible"/); assert.match(lines[1], /^"Faktury","","owner@acme\.example","","no","Sklad: Stock",/); assert.match(lines[2], /^"Sklad","'=HYPERLINK\(""x""\)",/);
    assert.match(await (await file(w, { headers: { 'Accept-Language': 'cs' } })).text(), /"Appka";"K čemu je";/); for (const lang of ['cs', 'de']) for (const path of ['/', app(APP)]) assert.doesNotMatch((await page(w, path, { headers: { 'Accept-Language': lang } })).text, /undefined|\[object|>null<|\{\w+\}/);
  },
  'overview: "does not work 0" is said only when it is known about every running app': async (w) => {
    await w.seed(); const bad = async () => />Does not work ([^<]*)</.exec((await page(w)).text)[1]; assert.equal(await bad(), '?', 'nobody has looked yet');
    health(w, APP, 'ok'); health(w, APP2, 'unknown'); assert.equal(await bad(), '?', 'the check could not get in'); assert.match((await page(w, '/?show=bad')).text, /do not know it about some apps: 1\./);
    sql(w, "INSERT INTO cards (aud, state, updated_at) VALUES (?, 'stopped', 'x')", APP2); assert.equal(await bad(), '0', 'a stopped app is no trouble'); sql(w, "UPDATE cards SET state = 'running'");
    sql(w, "UPDATE health SET state = 'ok'"); assert.equal(await bad(), '0'); sql(w, "UPDATE health SET state = 'bad' WHERE aud = ?", APP); assert.equal(await bad(), '1');
    w.db.sqlite.exec('ALTER TABLE health RENAME COLUMN since TO other; DROP TABLE health'); assert.equal(await bad(), '?', 'it cannot be read');
  },
  'overview: the watcher itself ends "older version" when a repaired one works, and only then': async (w) => {
    const host = 'faktury.acme.workers.dev', old = async () => (await cards(w)).some((c) => /older version: 1/.test(c)), kinds = () => w.db.rows('SELECT kind FROM notices WHERE aud = ? ORDER BY id', APP).map((r) => r.kind);
    const put = (id, says = { ok: true, version: id }) => { w.scripts.faktury = `${id}-out`; w.versions.faktury.unshift({ created_on: new Date(w.clock + 1000).toISOString(), versions: [{ version_id: id, percentage: 100 }] }); w.apps[host] = says; };
    await withApps(w); await change(w, app(APP), { action: 'level', aud: APP, level: 'critical' }); await w.tick(10);
    const breaks = async (id, then) => { w.back = () => { w.scripts.faktury = `${id}-back`; w.apps[host] = then; }; put(id, 'down'); await w.tick(); assert.equal(kinds().at(-1), 'reverted'); assert.equal(await old(), true, id); };
    await breaks('v2', 'down'); await w.tick(15); assert.equal(kinds().at(-1), 'outage'); w.apps[host] = { ok: true, version: 'v1' }; await w.tick(10); assert.deepEqual([kinds().at(-1), await old()], ['back', true], 'the older version works again by itself: still the older one');
    w.apps[host] = 'down'; await w.tick(15); w.scripts.faktury = 'touched'; w.apps[host] = { ok: true, version: 'v1' }; await w.tick(10); assert.equal(await old(), true, 'put out again, but still the older version');
    w.apps[host] = 'down'; await w.tick(15); put('v9'); await w.tick(); assert.deepEqual([kinds().slice(-2), w.db.rows('SELECT urgent FROM notices ORDER BY id DESC LIMIT 1')[0].urgent, await old()], [['outage', 'changed'], 1, false], 'the older one failed too, then the repair came out: one piece of news, as fast as the outage');
    await breaks('v10', { ok: true, version: 'v9' }); put('v11'); await w.tick(); assert.deepEqual([kinds().at(-1), await old()], ['changed', false], 'the repair came out before the first look');
    await breaks('v12', { ok: true, version: 'v12' }); await w.tick(); assert.equal(await old(), true, 'the one that failed may still answer for a moment'); w.apps[host] = { ok: true, version: 'v11' }; await w.tick(); assert.equal(await old(), true);
    w.apps[host] = () => new Response('Locked', { status: 403 }); await w.tick(); put('v13', w.apps[host]); await w.tick(); w.apps[host] = { ok: true, version: 'v13' }; await w.tick(); assert.equal(await old(), false, 'it came out while nobody was let in');
    const n = kinds().length; await w.tick(30); assert.equal(kinds().length, n, 'said once');
  },
  'overview: saving the card keeps the builder nobody changed': async (w) => {
    await w.seed(); const card = { action: 'card', aud: APP, about: 'Offers', url: '', repo: '' }, now = () => w.db.rows('SELECT builder FROM builders WHERE aud = ?', APP)[0]?.builder, form = async () => (await page(w, app(APP))).text;
    assert.match(await form(), /name="builder-was" value=""/); sql(w, "INSERT INTO builders VALUES (?, 'claude')", APP); // `office app` wrote it in the meantime
    assert.equal((await change(w, app(APP), { ...card, builder: '', 'builder-was': '' })).status, 303); assert.equal(now(), 'claude'); assert.match(await form(), /name="builder-was" value="claude"/);
    const no = await change(w, app(APP), { ...card, url: 'http://x', builder: '', 'builder-was': '' }); assert.equal(no.status, 400); assert.match(no.text, /name="builder-was" value=""/, 'a form that comes back says what the first page showed');
    await change(w, app(APP), { ...card, builder: 'claude', 'builder-was': 'gemini' }); assert.equal(now(), 'claude'); await change(w, app(APP), { ...card, builder: 'gemini', 'builder-was': 'claude' }); assert.equal(now(), 'gemini');
    w.db.sqlite.exec('ALTER TABLE builders RENAME COLUMN builder TO other'); const text = await form(); assert.match(text, /name="about"/); assert.doesNotMatch(text, /name="builder/, 'it could not be read, so there is nothing to choose');
  },
  'overview: without the table of owners "nothing waits" is not said': async (w) => {
    const older = createDb(w.starters, { until: '0015' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = older; w.db = older; await w.seed();
    const { status, text } = await page(w); assert.equal(status, 200); assert.match(text, />Without an owner \?</); assert.doesNotMatch(text, /Nothing waits/); assert.match(text, /could not find out everything that waits/);
  },
  'overview: sensitive data that cannot be checked are never "only without an owner"': async (w) => {
    await w.seed(); const real = w.db.prepare.bind(w.db); w.db.prepare = (q) => { if (/SELECT aud FROM secret$/.test(q)) throw new Error('D1_ERROR: overloaded'); return real(q); };
    const { status, text } = await page(w); assert.equal(status, 200); assert.doesNotMatch(text, /need an owner/); assert.match(text, /could not find out everything that waits/);
  },
  'overview: how much of the AI an app has used this month': async (w) => {
    await w.seed(); const month = new Date(w.clock).toISOString().slice(0, 7), ai = async (name) => /AI this month: ([^<]*)</.exec(await line(w, name))?.[1] ?? null;
    const company = (value) => sql(w, "INSERT INTO settings VALUES ('ai', ?, 'x', 'x') ON CONFLICT (key) DO UPDATE SET value = excluded.value", value), use = (asks, when = month) => sql(w, "INSERT INTO ai_use (aud, month, asks) VALUES (?, ?, ?) ON CONFLICT (COALESCE(aud, ''), month) DO UPDATE SET asks = excluded.asks", APP, when, asks);
    sql(w, 'INSERT INTO ai_apps (aud, allowed, monthly) VALUES (?, 1, 500)', APP); use(9, '2020-01'); assert.equal(await ai(), null, 'the company has no AI');
    company('{"provider":"own","model":"m"}'); assert.deepEqual([await ai(), await ai('Sklad')], ['0 of 500 questions', null]); use(412); assert.equal(await ai(), '412 of 500 questions'); assert.match((await page(w, app(APP))).text, /AI this month: 412 of 500 questions/);
    const cells = async () => (await (await file(w)).text()).trim().split('\r\n').map((l) => l.split(',')), [heads, one, two] = await cells(), at = heads.indexOf('"AI this month"'); assert.deepEqual([one[at], two[at]], ['"412 of 500 questions"', '""']);
    use(612); assert.equal(await ai(), '500 of 500 questions', 'refused ones are no use of the AI'); company('null'); assert.equal(await ai(), null, 'switched off');
    company('{"provider":"own","model":"m"}'); sql(w, 'UPDATE ai_apps SET allowed = 0'); assert.equal(await ai(), null, 'not allowed any more');
    w.db.sqlite.exec('ALTER TABLE ai_use RENAME COLUMN asks TO other'); assert.deepEqual([await ai(), await ai('Sklad')], ['not known', 'not known']); assert.equal((await cells())[1][at], '"not known"');
  },
};
