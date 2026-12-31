// Scenarios of the role "creator" and of the invitation (T92l, #868). Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS, createDb } from './internal-helpers.mjs';

const { ours } = SIGNERS;
const PETR = 'petr@acme.example';
const MEMBERS = 'https://github.com/orgs/acme-test/people';
const NAME = '0005_creator.sql';
const enter = async (w, email = JANA, aud = APP) => { w.appEnv.ACCESS_AUD = aud; return (await w.openApp(await ours.sign(w.appClaims({ email, aud: [aud] })))).status; };
const role = (w, email = JANA) => w.db.rows('SELECT role FROM people WHERE email = ?', email)[0]?.role;
const page = async (w, path = '/people', lang = 'en', email = OWNER) => { const res = await w.admin(null, { path, email, headers: { 'Accept-Language': lang } }); assert.equal(res.status, 200); return res.text(); };
/** Makes the change and returns the page the browser is sent to. */
const follow = async (w, fields, lang) => { const res = await w.admin(fields); assert.equal(res.status, 303, JSON.stringify(fields)); return page(w, res.headers.get('Location'), lang); };
/** The box with the next step, '' when it is not there. */
const next = (html) => /<section class="wait".*?<\/section>/s.exec(html)?.[0] ?? '';
const unescape = (html) => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));
const mailOf = (html) => new URL(unescape(/href="(mailto:[^"]+)"/.exec(html)[1]));

export const CREATOR = {
  'creator: an older database keeps people, roles, access, history and the last administrator': async (w) => {
    const TABLES = ['people', 'apps', 'grants', 'history', 'removed', 'removed_grants', 'stop', 'gate_proof', 'signing_key'];
    const db = createDb(w.starters, { until: NAME });
    // The filled database of the world, moved into an older one.
    for (const table of ['people', 'apps', 'grants', 'history']) {
      for (const row of w.db.rows(`SELECT * FROM ${table}`)) db.sqlite.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
    }
    db.sqlite.exec(`INSERT INTO removed VALUES ('old@acme.example', 'admin', '2030-01-01'); INSERT INTO removed_grants VALUES ('old@acme.example', '${APP}'); UPDATE stop SET closed = 1, actor = '${OWNER}', at = '2030-01-01'; INSERT INTO gate_proof VALUES (1, 1, '2030-01-01'); INSERT INTO signing_key VALUES (1, 'made-up')`);
    Object.assign(w, { db });
    w.adminEnv.DB = db;
    const refused = await w.admin({ action: 'add', email: PETR, role: 'creator' });
    assert.equal(refused.status, 400, 'before the migration');
    assert.match(await refused.text(), /the database needs a change\. See the README/);
    const all = () => TABLES.map((t) => [t, db.rows(`SELECT * FROM ${t}`)]);
    const before = all();
    assert.ok(before.every(([, rows]) => rows.length > 0), 'there is something to lose in every table');
    db.migrate(NAME);
    assert.deepEqual(all(), before);
    assert.deepEqual(db.rows("SELECT name FROM sqlite_master WHERE name LIKE '%!_new' ESCAPE '!'"), [], 'nothing is left behind');
    assert.deepEqual(db.rows('PRAGMA foreign_key_check'), []);
    for (const sql of ['DELETE FROM people WHERE email = ?', "UPDATE people SET role = 'user' WHERE email = ?", "UPDATE people SET role = 'creator' WHERE email = ?"]) {
      let error;
      try { db.sqlite.prepare(sql).run(OWNER); } catch (e) { error = e; }
      assert.match(String(error?.message), /last-admin\b/, sql);
    }
    assert.equal((await w.admin({ action: 'add', email: PETR, role: 'creator' })).status, 303, 'after the migration');
    let error;
    try { db.sqlite.exec("UPDATE people SET role = 'boss' WHERE role <> 'admin'"); } catch (e) { error = e; }
    assert.match(String(error?.message), /CHECK/, 'no other role');
    db.sqlite.prepare('DELETE FROM people WHERE email = ?').run(JANA);
    assert.deepEqual(db.rows('SELECT * FROM grants'), [], 'the access still goes with the person');
  },
  'creator: in the apps a user, in the management nobody': async (w) => {
    await follow(w, { action: 'make-creator', email: JANA });
    assert.equal(role(w), 'creator');
    assert.deepEqual([await enter(w), await enter(w, JANA, APP2)], [200, 403], 'the same apps as a user');
    assert.equal((await w.admin(null, { email: JANA })).status, 403);
    assert.equal((await w.admin({ action: 'make-admin', email: JANA }, { email: JANA })).status, 403);
    await w.list.setRole(w.db, JANA, JANA, 'admin');
    assert.equal(role(w), 'creator', 'the change itself asks too');
    assert.equal((await w.admin({ action: 'make-creator', email: OWNER })).status, 400, 'the last administrator stays');
    await follow(w, { action: 'remove', email: JANA });
    await follow(w, { action: 'restore', email: JANA });
    assert.deepEqual([role(w), await enter(w)], ['creator', 200], 'comes back as a creator');
    assert.match(await follow(w, { action: 'add', email: PETR, role: 'creator' }), /creator added/);
    assert.match(await page(w), /now creator/);
  },
  'creator: the page says that GitHub is needed too, a link only from the settings': async (w) => {
    const NOTE = 'Must be in the GitHub of the company too';
    assert.ok(!(await page(w)).includes(NOTE), 'nobody is a creator');
    await follow(w, { action: 'make-creator', email: JANA });
    for (const value of [undefined, '', 'SET_IT', 'javascript:alert(1)', 'http://github.com/orgs/acme-test/people']) {
      w.adminEnv.GITHUB_MEMBERS_URL = value;
      const html = await page(w);
      assert.ok(html.includes(`creator<br>${NOTE}<details>`), `${value}: only the text`);
    }
    w.adminEnv.GITHUB_MEMBERS_URL = MEMBERS;
    assert.ok((await page(w)).includes(`<a href="${MEMBERS}" rel="noreferrer">${NOTE}</a>`));
  },
  'invitation: after adding, with the exact e-mail, nothing is sent and nothing secret is in it': async (w) => {
    const tricky = 'o\'neil+a&b?c@acme.example';
    const calls = w.fetched.length;
    const res = await w.admin({ action: 'add', email: tricky, role: 'user' });
    assert.equal(res.headers.get('Location'), '/people?done', 'no e-mail in the address');
    let box = next(await page(w, '/people?done'));
    assert.ok(unescape(box).includes(`Sign in with exactly this e-mail: <strong>${tricky}</strong>\nThe code comes from Cloudflare.`));
    assert.match(box, /may not enter any app yet/);
    assert.match(box, /Add the link to the app/);
    assert.match(box, />Copy<\/button> <a href="mailto:[^"]+"[^>]*>Open in my e-mail</);
    const mail = mailOf(box);
    assert.equal(decodeURIComponent(mail.pathname), tricky);
    assert.deepEqual([...mail.searchParams.keys()], ['subject', 'body']);
    const text = unescape(/<blockquote>(.*?)<\/blockquote>/s.exec(box)[1]).replace(/<\/?strong>/g, '');
    assert.equal(mail.searchParams.get('body'), text.replaceAll('\n', '\r\n'), 'both ways send the same');
    assert.doesNotMatch(text, new RegExp(`${APP}|${OWNER}|token|eyJ`));
    assert.equal(w.fetched.length, calls, 'the server called nobody');

    await w.admin({ action: 'make-admin', email: JANA });
    await w.admin({ action: 'add', email: PETR, role: 'user' }, { email: JANA });
    assert.ok(next(await page(w, '/people?done', 'en', JANA)).includes(PETR));
    assert.ok(!next(await page(w, '/people?done')).includes(PETR), 'somebody else added this one');
    assert.equal(next(await page(w)), '', 'only right after the change');
    assert.equal(next(await follow(w, { action: 'allow', email: PETR, aud: APP })), '');

    w.adminEnv.APPS_URL = 'https://apps.acme.example/';
    const html = await page(w);
    assert.equal(html.split('<summary>Invitation</summary>').length - 1, w.db.rows('SELECT 1 FROM people').length, 'later next to every person');
    assert.ok(mailOf(html).searchParams.get('body').endsWith('\r\nApps: https://apps.acme.example/'));
    assert.doesNotMatch(html, /Add the link to the app/);
    for (const [lang, sentence] of [['cs', 'Přihlaste se přesně tímto e-mailem: <strong>'], ['de', 'Melden Sie sich genau mit dieser E-Mail an: <strong>']]) assert.ok((await page(w, '/people', lang)).includes(sentence), lang);
  },
  'invitation: next to a person who may not enter any app it says that no code would come': async (w) => {
    const row = async (lang) => (await page(w, '/people', lang)).split('<tr>').find((part) => part.startsWith(`<td>${PETR}<br>`));
    await w.admin({ action: 'add', email: PETR, role: 'user' });
    for (const [lang, sentence] of [['cs', 'Zatím nesmí do žádné appky'], ['en', 'may not enter any app yet'], ['de', 'darf noch in keine App']]) assert.ok((await row(lang)).includes(sentence), lang);
    await follow(w, { action: 'allow', email: PETR, aud: APP2 });
    assert.doesNotMatch(await row('en'), /may not enter any app yet/, 'one app is enough');
    await follow(w, { action: 'deny', email: PETR, aud: APP2 });
    assert.match(await row('en'), /may not enter any app yet/, 'the last app is gone');
  },
  'invitation: the only script is the one that copies': async (w) => {
    const res = await w.admin();
    const scripts = [...(await res.text()).matchAll(/<script>(.*?)<\/script>/gs)].map((m) => m[1]);
    assert.equal(scripts.length, 1);
    assert.doesNotMatch(scripts[0], /fetch|XMLHttp|sendBeacon|location|import/, 'it sends nothing');
    const allowed = /script-src ([^;]+);/.exec(res.headers.get('Content-Security-Policy'))[1];
    assert.equal(allowed, `'sha256-${createHash('sha256').update(scripts[0]).digest('base64')}'`);
  },
  'foreign: another domain than the administrators is announced before saving, never forbidden': async (w) => {
    const ask = (email, as = 'user', lang = 'en') => w.admin({ action: 'add', email, role: as, foreign: '' }, { headers: { 'Accept-Language': lang } });
    const NEW = 'eva@ucetni.example'; // the same domain as Jana, who is no administrator
    const lines = w.db.rows('SELECT 1 FROM history').length;
    for (const [lang, sentence] of [['cs', 'Tento člověk není z vaší firmy'], ['en', 'This person is not from your company'], ['de', 'Diese Person ist nicht aus Ihrer Firma']]) {
      const res = await ask(NEW, 'user', lang);
      assert.equal(res.status, 200);
      assert.ok((await res.text()).includes(`<h1>${sentence}</h1>`), lang);
    }
    assert.match(await (await ask(NEW)).text(), /only the apps you let them into/);
    assert.match(await (await ask(NEW, 'admin')).text(), /can change it/, 'an administrator sees more than the apps');
    assert.deepEqual([role(w, NEW), w.db.rows('SELECT 1 FROM history').length], [undefined, lines], 'nothing is saved yet');
    const fields = Object.fromEntries([...(await (await ask(NEW, 'creator')).text()).matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, k, v]) => [k, unescape(v)]));
    assert.deepEqual(fields, { action: 'add', email: NEW, role: 'creator', foreign: 'yes' });
    await follow(w, fields);
    assert.equal(role(w, NEW), 'creator');
    assert.equal((await ask(PETR)).status, 303, 'the domain of the administrator');
    assert.equal((await ask('x@dev.acme.example')).status, 200, 'a similar domain is another one');
    assert.equal((await ask('nonsense')).status, 400);
  },
  'removed: a creator or an administrator must go from other places too': async (w) => {
    w.adminEnv.GITHUB_MEMBERS_URL = MEMBERS;
    for (const as of ['creator', 'admin']) {
      await w.admin({ action: 'add', email: PETR, role: as });
      const box = next(await follow(w, { action: 'remove', email: PETR }));
      for (const part of [PETR, `<a href="${MEMBERS}"`, 'from the GitHub of the company', 'https://dash.cloudflare.com/', 'members of the account', 'AI account']) assert.ok(box.includes(part), `${as}: ${part}`);
    }
    assert.equal(next(await follow(w, { action: 'remove', email: JANA })), '', 'a plain user is nowhere else');
    await w.admin({ action: 'add', email: PETR, role: 'creator' });
    w.db.sqlite.exec('DROP TABLE removed_grants; DROP TABLE removed');
    assert.ok(next(await follow(w, { action: 'remove', email: PETR })).includes('AI account'), 'the role could not be saved: rather say it');
  },
  'invitation: the README quotes the page in every language': async (w) => {
    const { TEXTS } = await import(`file://${join(w.starters, 'web-internal-people/src/texts.mjs')}`);
    for (const [lang, t] of Object.entries(TEXTS)) {
      const text = readFileSync(join(w.starters, `web-internal-people/README.${lang}.md`), 'utf8');
      for (const part of [t.invite, t.copy, t.mail, t.creator, t['elsewhere-cloudflare'], 'GITHUB_MEMBERS_URL', 'APPS_URL']) assert.ok(text.includes(part), `${lang}: ${part}`);
    }
  },
};
