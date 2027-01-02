// T174 (#1377): "About the app" for everybody who may enter it. What it must never do is to say anything about an app the person may not enter. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { APP, APP2, DESK_APP, JANA, OWNER, createDb } from './internal-helpers.mjs';
import { PETR, withDesk } from './office-base.mjs';

const AT = '2026-12-20T08:00:00.000Z', LATER = '2026-12-21T08:00:00.000Z', SAID = 'Dec 20, 2026, 9:00 AM', SAID_LATER = 'Dec 21, 2026, 9:00 AM';
const sql = (w, text, ...v) => w.db.sqlite.prepare(text).run(...v);
const get = async (w, path = `/about?app=${APP}`, options = {}) => { const res = await w.desk(path, undefined, options); return { status: res.status, text: await res.text(), type: res.headers.get('Content-Type') }; };
const card = (w, aud, fields) => sql(w, `INSERT INTO cards (aud, updated_at, ${Object.keys(fields).join(', ')}) VALUES (?, 'x'${', ?'.repeat(Object.keys(fields).length)}) ON CONFLICT (aud) DO UPDATE SET ${Object.keys(fields).map((k) => `${k} = excluded.${k}`).join(', ')}`, aud, ...Object.values(fields));
/** What stands in one row; undefined = there is no such row. */
const said = async (w, label) => new RegExp(`<strong>${label}</strong></th><td>([^<]*)</td>`).exec((await get(w)).text)?.[1];
/** Sklad and Faktury lend a table to each other, and Faktury reads a file. */
const connect = (w) => {
  sql(w, "INSERT INTO sets (id, aud, name, columns, at) VALUES (7, ?, 'Stock', '[\"Item\"]', 'x')", APP2); sql(w, "INSERT INTO sets (id, aud, name, columns, at) VALUES (8, ?, 'Invoices', '[\"No\"]', 'x')", APP);
  sql(w, "INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES (?, 7, '[\"Item\"]', 'allowed', 'x', 'x')", APP); sql(w, "INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES (?, 8, '[\"No\"]', 'allowed', 'x', 'x')", APP2);
};
const file = (w, name = 'Prices.xlsx') => {
  sql(w, "INSERT INTO sources (id, kind, name, place, names, state, at, actor) VALUES (3, 'microsoft', ?, '{}', '[\"Price\"]', 'ok', 'x', 'x')", name); sql(w, "INSERT INTO sets (id, source, name, columns, at) VALUES (9, 3, ?, '[\"Price\"]', 'x')", name);
  sql(w, "INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES (?, 9, '[\"Price\"]', 'allowed', 'x', 'x')", APP);
};
const older = async (w, until) => { const old = createDb(w.starters, { until }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old; await withDesk(w); };

export const ABOUT_SCENARIOS = {
  'about: an app somebody may not enter is the same as one that is not there': async (w) => {
    await withDesk(w); card(w, APP2, { about: 'Secret stock' });
    const none = await get(w, `/about?app=${'9'.repeat(64)}`); assert.deepEqual([none.status, none.text], [404, '']);
    for (const path of [`/about?app=${APP2}`, `/about?app=${DESK_APP}`, '/about', '/about?app=', '/about?app=x', '/about?app=constructor', `/about?app=${APP.toUpperCase()}`, `/about?app=${APP2}&app=${APP}`]) assert.deepEqual(await get(w, path), none, path);
    assert.equal((await get(w)).status, 200);
    await w.admin({ action: 'allow', email: JANA, aud: DESK_APP }); assert.deepEqual(await get(w, `/about?app=${DESK_APP}`), none, 'the desk is no app');
    card(w, APP, { state: 'stopped' }); assert.deepEqual(await get(w), none, 'stopped'); card(w, APP, { state: 'waiting' }); assert.deepEqual(await get(w), none, 'not started yet'); card(w, APP, { state: 'running' });
    assert.deepEqual(await get(w, undefined, { email: OWNER }), none, 'an administrator is let in like anybody else');
    await w.admin({ action: 'deny', email: JANA, aud: APP }); assert.deepEqual(await get(w), none, 'at once');
    for (const options of [{ email: 'nobody@else.example' }, { token: '' }]) { const no = await get(w, undefined, options); assert.equal(no.status, 403); assert.doesNotMatch(no.text, /Faktury/); }
    assert.equal((await w.desk('/about', { action: 'x', app: APP })).status, 404, 'nothing is sent here');
  },
  'about: a connection with a foreign app changes nothing on the page, not one letter': async (w) => {
    await withDesk(w); const before = await get(w); assert.equal(before.status, 200);
    connect(w); assert.deepEqual(await get(w), before, 'the same as without it'); assert.match(before.text, /apps you may not enter are never listed here, whether there are any or not/);
    sql(w, "INSERT INTO history (at, actor, action, app) VALUES ('2098-01-01T00:00:00Z', ?, 'link-allow', 'Faktury')", OWNER); assert.deepEqual(await get(w), before, 'nor the time of it');
    await w.admin({ action: 'allow', email: JANA, aud: APP2 }); assert.deepEqual([await said(w, 'What it reads'), await said(w, 'What reads from it')], ['Sklad: Stock', 'Sklad']);
    card(w, APP2, { state: 'stopped' }); assert.deepEqual(await get(w), before, 'a stopped one is not there either');
  },
  'about: no e-mail but of the two who are responsible, no address, no version, no cause': async (w) => {
    await withDesk(w); await w.admin({ action: 'add', email: PETR, role: 'user' }); await w.admin({ action: 'allow', email: PETR, aud: APP }); await w.admin({ action: 'add', email: 'eva@acme.example', role: 'user' }); await w.admin({ action: 'allow', email: 'eva@acme.example', aud: APP });
    sql(w, 'INSERT INTO owners (aud, owner, deputy) VALUES (?, ?, ?)', APP, OWNER, PETR); file(w, 'karel@acme.example'); card(w, APP, { about: 'Ask eva@acme.example <b>', url: 'https://inside.example/', repo: 'acme/hidden-repo', owner: 'old.owner@acme.example' });
    sql(w, "INSERT INTO health (aud, state, since, checked_at, version) VALUES (?, 'ok', ?, ?, 'v-7-of-the-app')", APP, AT, AT); sql(w, "INSERT INTO settings VALUES ('ai', '{\"provider\":\"own\",\"address\":\"https://ai.inside.example\",\"model\":\"m\"}', 'x', 'x')"); sql(w, 'INSERT INTO ai_apps (aud, allowed) VALUES (?, 1)', APP);
    const { text } = await get(w); assert.deepEqual([...new Set(text.match(/[\w.]+@[\w.]+/g))].sort(), [OWNER, PETR].sort()); assert.match(text, /Ask \[e-mail\] &lt;b&gt;/);
    assert.doesNotMatch(text, /inside\.example|hidden-repo|v-7/); assert.match(text, /own model of the company/); assert.ok(!w.logs.some((l) => l.includes('@')), 'nor in the log');
  },
  'about: every row says what is known, that there is nothing, or that we do not know': async (w) => {
    await withDesk(w); const now = async (label, want, why = '') => assert.equal(await said(w, label), want, `${label} ${why}`);
    const without = async (table, label) => { w.db.sqlite.exec(`ALTER TABLE ${table} RENAME TO gone`); await now(label, 'Not known.', 'without the table'); assert.match((await get(w)).text, new RegExp(`could not find out: [^<]*${label}`)); w.db.sqlite.exec(`ALTER TABLE gone RENAME TO ${table}`); };
    await now('What it is for', 'The administrator has not written it yet.'); card(w, APP, { about: 'Offers' }); await now('What it is for', 'Offers');
    await now('Who is responsible', 'nobody yet'); card(w, APP, { owner: 'Karel Starý' }); await now('Who is responsible', 'somebody is written down, but no administrator has confirmed it yet'); assert.doesNotMatch((await get(w)).text, /Karel/, 'without the name');
    sql(w, 'INSERT INTO owners (aud, deputy) VALUES (?, ?)', APP, JANA); await now('Who is responsible', `nobody yet · deputy ${JANA}`); sql(w, 'UPDATE owners SET owner = ?', OWNER); await now('Who is responsible', `${OWNER} · deputy ${JANA}`); await without('owners', 'Who is responsible');
    await now('What it reads', 'No file of the company and no app you may enter.'); await now('What reads from it', 'No app you may enter.'); file(w); await now('What it reads', 'Prices.xlsx');
    sql(w, "UPDATE links SET state = 'asked'"); await now('What it reads', 'No file of the company and no app you may enter.', 'only what is allowed'); await without('sources', 'What it reads'); await without('sources', 'What reads from it');
    await now('Where the data are', 'Where the app has its database, we do not know. Where the code is, we do not know.'); assert.match((await get(w)).text, /could not find out: [^<]*Where the data are/);
    sql(w, "INSERT INTO databases VALUES (?, 'x')", APP); await now('Where the data are', 'In a Cloudflare account that belongs to the company. Where the code is, we do not know.'); assert.match((await get(w)).text, /could not find out: [^<]*Where the code is/); card(w, APP, { repo: 'acme/x' }); await now('Where the data are', 'In a Cloudflare account that belongs to the company. The code is on GitHub.'); assert.doesNotMatch((await get(w)).text, /could not find out: [^<]*Where the/); sql(w, 'DELETE FROM databases');
    await now('How many people may enter', '1');
    await now('Sensitive data', 'No, the administrator has not marked it so.'); await without('sources', 'Sensitive data'); card(w, APP, { sensitive: 1 }); await now('Sensitive data', 'Yes, it works with them.'); card(w, APP, { sensitive: 0 });
    await now('Last copy of data', 'Not known.', 'its database is not known'); sql(w, "INSERT INTO databases VALUES (?, 'x')", APP); await now('Last copy of data', 'There are no copies.'); sql(w, "INSERT INTO backups (aud, at, state) VALUES (?, ?, 'failed')", APP, LATER); await now('Last copy of data', 'There are no copies.', 'one that failed is none');
    sql(w, "INSERT INTO backups (aud, at, state) VALUES (?, ?, 'ok')", APP, AT); await now('Last copy of data', SAID); await without('backups', 'Last copy of data');
    await now('Watching', 'It is not watched.'); card(w, APP, { url: 'https://faktury.example/' }); await now('Watching', 'Not known.', 'nobody has looked yet'); sql(w, "INSERT INTO health (aud, state, since, checked_at) VALUES (?, 'ok', 'x', ?)", APP, AT); await now('Watching', `At the last check ${SAID} it answered that it works.`);
    sql(w, 'UPDATE health SET fails = 1, checked_at = ?', LATER); await now('Watching', `At the last check ${SAID_LATER} it did not answer that it works.`, 'one failure, the state is still "ok"');
    sql(w, "UPDATE health SET state = 'bad', fails = 2, since = ?", AT); await now('Watching', `At the last check ${SAID_LATER} it did not work, and that since ${SAID}.`); sql(w, "UPDATE health SET state = 'unknown', fails = 0"); await now('Watching', 'Not known.'); await without('health', 'Watching');
    assert.match(await said(w, 'Last change'), /, a change in the administration$/); sql(w, "UPDATE health SET deployed_at = '2099-01-02T03:04:05Z'"); assert.equal(await said(w, 'Last change'), 'Jan 2, 2099, 4:04 AM, a new version');
    sql(w, "UPDATE health SET deployed_at = ''"); sql(w, "DELETE FROM history WHERE app = 'Faktury' AND action <> 'allow'"); await now('Last change', 'Not known.', 'the history does not go back so far');
    sql(w, "INSERT INTO databases VALUES (?, 'y')", APP2); assert.match((await get(w)).text, /could not find out/);
  },
  'about: the AI is said only where the app really may ask it': async (w) => {
    await withDesk(w); const now = async (want, why) => assert.equal(await said(w, 'Artificial intelligence'), want, why), NONE = 'It does not use the AI of the company.', set = (value) => sql(w, "INSERT INTO settings VALUES ('ai', ?, 'x', 'x') ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(value));
    await now(NONE, 'off'); set({ provider: 'anthropic', model: 'm', key: 'sealed' }); await now(NONE, 'not for this app'); sql(w, 'INSERT INTO ai_apps (aud, allowed) VALUES (?, 1)', APP); await now('It may ask: Claude (Anthropic). What it sends goes there.');
    card(w, APP, { sensitive: 1 }); await now(NONE, 'sensitive data need one more yes'); sql(w, 'UPDATE ai_apps SET secret = 1'); await now('It may ask: Claude (Anthropic). What it sends goes there.');
    set({ provider: 'openai' }); await now(NONE, 'no model chosen yet'); set({ provider: 'constructor', model: 'm' }); await now('Not known.', 'one we do not know'); set(null); await now(NONE, 'switched off');
    w.db.sqlite.exec('DROP TABLE ai_apps'); await now('Not known.');
  },
  'about: what the desk sends regularly is said without the names of the people, and of sensitive data without the name of the job': async (w) => {
    await withDesk(w); const now = async (want, why) => assert.equal(await said(w, 'What it sends at a regular time'), want, why), NONE = 'The desk sends nothing regular from it.', on = (yes) => sql(w, "INSERT INTO settings VALUES ('app_jobs', ?, 'x', 'x') ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(yes));
    const job = (aud, id, title, more = "1, 7, 1, 'x'") => sql(w, `INSERT INTO app_jobs (aud, job, title, day, hour, is_on, next_at) VALUES (?, ?, ?, ${more})`, aud, id, title); await now(NONE); on(true); await now(NONE);
    job(APP, 'late', 'Late orders for eva@acme.example'); job(APP, 'off', 'Never', '0, 8, 0, NULL'); job(APP2, 'other', 'Secret stock'); sql(w, "INSERT INTO app_job_people SELECT id, ? FROM app_jobs WHERE job = 'late'", JANA);
    await now('Monday at 7:00: Late orders for [e-mail] (people: 1)'); on(false); await now(NONE, 'switched off for the whole company'); on(true); card(w, APP, { sensitive: 1 }); await now('Monday at 7:00: a message with a link (people: 1)');
    w.db.sqlite.exec('DROP TABLE app_job_people; DROP TABLE app_jobs'); await now('Not known.');
  },
  'about: a page for every language with the fixed end, and the way to it': async (w) => {
    await withDesk(w); card(w, APP, { about: '<img src=x>', repo: 'acme/x' }); const { text } = await get(w);
    assert.match(text, /&lt;img src=x&gt;/); for (const s of ['no independent security test', 'It is not a certificate', 'writes to anybody or sends data elsewhere', `href="/problem?app=${APP}"`]) assert.ok(text.includes(s), s);
    for (const [lang, end] of [['cs', 'Co není a co nevíme'], ['de', 'Was fehlt und was wir nicht wissen']]) assert.ok((await get(w, undefined, { lang })).text.includes(end), lang);
    const desk = (await get(w, '/')).text; assert.ok(desk.includes(`href="/about?app=${APP}" aria-label="About the app: Faktury"`)); assert.ok(!desk.includes(`/about?app=${APP2}`));
    assert.match((await get(w, `/problem?app=${APP}`)).text, new RegExp(`value="${APP}" selected`));
  },
  'about: older databases show the page, what they do not have is not known': async (w) => {
    await older(w, '0018'); let page = await get(w); assert.equal(page.status, 200); assert.equal(await said(w, 'What it reads'), 'No file of the company and no app you may enter.'); assert.ok(!w.logs.some((l) => l.includes('part-failed')));
    await older(w, '0007'); page = await get(w); assert.equal(page.status, 200); assert.equal(await said(w, 'How many people may enter'), '1');
    for (const label of ['Who is responsible', 'What it reads', 'What reads from it', 'Sensitive data', 'Artificial intelligence', 'What it sends at a regular time', 'Last copy of data']) assert.equal(await said(w, label), 'Not known.', label);
    assert.match(page.text, /could not find out/); assert.ok(!w.logs.some((l) => l.includes('part-failed')), 'an older database is no error');
  },
  'about: many apps, people and connections are the same number of questions': async (w) => {
    await withDesk(w); const count = async () => { w.db.queries = 0; assert.equal((await get(w)).status, 200); return w.db.queries; }; await get(w); const few = await count(); connect(w); file(w);
    for (let i = 0; i < 200; i += 1) { sql(w, "INSERT INTO people VALUES (?, 'user', 'x')", `p${i}@acme.example`); sql(w, 'INSERT INTO grants VALUES (?, ?)', APP, `p${i}@acme.example`); }
    for (let i = 10; i < 60; i += 1) { const aud = `${i}`.repeat(32); sql(w, 'INSERT INTO apps VALUES (?, ?)', aud, `App ${i}`); sql(w, 'INSERT INTO grants VALUES (?, ?)', aud, JANA); sql(w, "INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES (?, 8, '[\"No\"]', 'allowed', 'x', 'x')", aud); }
    assert.equal(await count(), few); assert.equal(await said(w, 'How many people may enter'), '201'); assert.match(await said(w, 'What reads from it'), /App 10, .*App 59/);
  },
};
