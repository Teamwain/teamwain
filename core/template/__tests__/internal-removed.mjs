// Scenarios of bringing a removed person back and of the daily cleaning (T92k, #867). Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER, SIGNERS } from './internal-helpers.mjs';

const { ours } = SIGNERS;
const PETR = 'petr@acme.example';
const DAY = 86_400_000;
const LANGS = ['cs', 'en', 'de'];
const REMOVE = { action: 'remove', email: JANA };
const RESTORE = { action: 'restore', email: JANA };
const enter = async (w, email = JANA, aud = APP) => { w.appEnv.ACCESS_AUD = aud; return (await w.openApp(await ours.sign(w.appClaims({ email, aud: [aud] })))).status; };
const done = async (w, fields, options) => assert.equal((await w.admin(fields, options)).status, 303, JSON.stringify(fields));
const page = async (w, lang = 'en') => { const res = await w.admin(null, { headers: { 'Accept-Language': lang } }); assert.equal(res.status, 200); return res.text(); };
const TABLES = ['people', 'grants', 'removed', 'removed_grants', 'history'];
const state = (w, tables = TABLES) => JSON.stringify(tables.map((t) => w.db.rows(`SELECT * FROM ${t}`)));
const role = (w, email = JANA) => w.db.rows('SELECT role FROM people WHERE email = ?', email)[0]?.role;
/** The removal gets older. The clock of the world stays: the memory of keys and proofs is shared by all worlds. */
const age = (w, ms) => ['UPDATE removed SET at = ?', "UPDATE history SET at = ? WHERE action = 'remove'"].forEach((sql) => w.db.sqlite.prepare(sql).run(iso(w.clock - ms)));
const saved = (w) => [w.db.rows('SELECT email FROM removed').length, w.db.rows('SELECT email FROM removed_grants').length];
/** From now on the database refuses this kind of change of the saved people; `allowed` ends it. */
const refuse = (w, what) => w.db.sqlite.exec(`CREATE TRIGGER refuse_${what} BEFORE ${what} ON removed BEGIN SELECT RAISE(ABORT, 'refused'); END`);
const allowed = (w, what) => w.db.sqlite.exec(`DROP TRIGGER refuse_${what}`);
const iso = (at) => new Date(at).toISOString();
const readme = (w, lang) => readFileSync(join(w.starters, `web-internal-people/README.${lang}.md`), 'utf8');
const load = (w, file) => import(`file://${join(w.starters, 'web-internal-people/src', file)}`);

export const REMOVED = {
  'removed: out at once, only e-mail, role and apps are saved, and it can be taken back': async (w) => {
    await done(w, REMOVE);
    assert.deepEqual([await enter(w), await enter(w, JANA, APP2)], [403, 403], 'out at once');
    assert.equal(await w.askList(await ours.sign(w.appClaims())), false);
    assert.deepEqual(w.db.rows('SELECT * FROM removed'), [{ email: JANA, role: 'user', at: iso(w.clock) }]);
    assert.deepEqual(w.db.rows('SELECT * FROM removed_grants'), [{ email: JANA, aud: APP }]);
    assert.match(await page(w), /Recently removed.*jana@ucetni\.example<br>user<\/td><td>Faktury<\/td>.*value="restore"/s);
    await done(w, REMOVE); // twice the same: the saved row must stay
    await done(w, RESTORE);
    assert.deepEqual([await enter(w), await enter(w, JANA, APP2), role(w)], [200, 403, 'user'], 'the same apps, no other');
    assert.deepEqual([w.db.rows('SELECT * FROM removed'), w.db.rows('SELECT * FROM removed_grants')], [[], []]);
    assert.deepEqual(w.db.rows('SELECT actor, action, person, app FROM history ORDER BY id DESC LIMIT 2').reverse(), [{ actor: OWNER, action: 'restore', person: JANA, app: null }, { actor: OWNER, action: 'allow', person: JANA, app: 'Faktury' }]);
    assert.doesNotMatch(await page(w), /Recently removed/);
  },
  'removed: an administrator comes back as a user': async (w) => {
    await done(w, { action: 'make-admin', email: JANA });
    await done(w, REMOVE);
    assert.match(await page(w), /jana@ucetni\.example<br>administrator/);
    await done(w, RESTORE);
    assert.equal(role(w), 'user');
    assert.equal((await w.admin(null, { email: JANA })).status, 403);
    assert.equal(await enter(w), 200);
  },
  'removed: only an administrator brings somebody back': async (w) => {
    await done(w, { action: 'add', email: PETR, role: 'user' });
    await done(w, REMOVE);
    const before = state(w);
    for (const [why, options] of Object.entries({ user: { email: PETR }, 'the removed person': { email: JANA }, stranger: { email: 'nobody@else.example' }, 'no sign-in': { token: '' }, 'a form of another site': { origin: 'https://evil.example' } })) {
      assert.equal((await w.admin(RESTORE, options)).status, 403, why);
      assert.equal(state(w), before, why);
    }
    for (const actor of [PETR, JANA, 'nobody@else.example']) {
      await w.list.restorePerson(w.db, actor, JANA).catch(() => {});
      assert.equal(state(w), before, `the transaction itself asks: ${actor}`);
      await w.list.removePerson(w.db, actor, PETR);
      assert.equal(state(w), before, `nobody else saves or removes: ${actor}`);
    }
  },
  'removed: after 30 days it cannot be taken back, also before the cleaning': async (w) => {
    await done(w, REMOVE);
    age(w, 30 * DAY);
    const before = state(w);
    const res = await w.admin(RESTORE);
    assert.equal(res.status, 400);
    assert.match(await res.text(), /can no longer be brought back/);
    assert.equal(state(w), before);
    assert.doesNotMatch(await page(w), /Recently removed/);
    await done(w, { action: 'add', email: JANA, role: 'user' });
    assert.equal(await enter(w), 403, 'added again = no old access');
    await done(w, REMOVE);
    age(w, 30 * DAY - 1);
    await done(w, RESTORE);
    assert.equal(role(w), 'user', 'the last moment, counted from the latest removal');
    assert.equal(await enter(w), 403, 'the apps of the older removal are forgotten');
  },
  'removed: somebody on the list again, and an app that is gone': async (w) => {
    await done(w, { action: 'allow', email: JANA, aud: APP2 });
    await done(w, REMOVE);
    await done(w, { action: 'add', email: JANA, role: 'user' });
    assert.doesNotMatch(await page(w), /Recently removed/);
    const before = state(w);
    const res = await w.admin(RESTORE);
    assert.equal(res.status, 400);
    assert.match(await res.text(), /Already on the list/);
    assert.equal(state(w), before, 'nothing in part');
    await done(w, { action: 'allow', email: JANA, aud: APP2 });
    await done(w, { action: 'allow', email: JANA, aud: APP });
    await done(w, REMOVE);
    await done(w, { action: 'remove-app', aud: APP2 });
    await done(w, RESTORE);
    assert.deepEqual(w.db.rows('SELECT aud FROM grants WHERE email = ?', JANA), [{ aud: APP }]);
  },
  'removed: an older removal gives nothing back': async (w) => {
    const add = { action: 'add', email: JANA, role: 'user' };
    const refused = async (why) => {
      assert.doesNotMatch(await page(w), /Recently removed/, why);
      assert.equal((await w.admin(RESTORE)).status, 400, why);
      assert.deepEqual([role(w), await enter(w)], [undefined, 403], why);
    };
    await done(w, { action: 'make-admin', email: JANA });
    await done(w, REMOVE);
    assert.deepEqual(saved(w), [1, 1]);
    await w.list.addPerson(w.db, PETR, JANA, 'user');
    assert.deepEqual(saved(w), [1, 1], 'only an administrator forgets it');
    w.clock += 1000;
    await done(w, add);
    assert.deepEqual(saved(w), [0, 0], 'forgotten when added by hand');
    refuse(w, 'insert');
    await done(w, REMOVE);
    await refused('this removal could not be saved');
    allowed(w, 'insert');

    await done(w, add);
    await done(w, { action: 'allow', email: JANA, aud: APP });
    await done(w, REMOVE);
    refuse(w, 'delete');
    w.clock += 1000;
    await done(w, add);
    assert.deepEqual(saved(w), [1, 1], 'adding works, the old row could not be forgotten');
    await done(w, REMOVE);
    assert.deepEqual(saved(w), [1, 1]);
    await refused('the old row is still there and must not be used');
    await done(w, add);
    allowed(w, 'delete');
    refuse(w, 'insert');
    await done(w, REMOVE);
    assert.deepEqual(saved(w), [0, 0], 'forgotten when the removal could not be saved');
    await refused('nothing is left');
  },
  'removed: adding and removing on a database without 0004': async (w) => {
    w.db.sqlite.exec('DROP TABLE removed_grants; DROP TABLE removed');
    await done(w, { action: 'make-admin', email: JANA });
    for (const again of [1, 2]) {
      await done(w, REMOVE);
      assert.deepEqual([role(w), await enter(w)], [undefined, 403], `removed ${again}`);
      assert.equal((await w.admin(RESTORE)).status, 400);
      await done(w, { action: 'add', email: JANA, role: 'user' });
      assert.deepEqual([role(w), await enter(w)], ['user', 403], `added without apps ${again}`);
    }
    assert.equal((await w.admin({ action: 'add', email: JANA, role: 'user' })).status, 400, 'twice the same is still refused');
  },
  'removed: removing works when nothing can be saved': async (w) => {
    await done(w, { action: 'make-admin', email: JANA });
    await done(w, { action: 'add', email: PETR, role: 'user' });
    w.db.sqlite.exec('ALTER TABLE removed RENAME COLUMN role TO other');
    await done(w, REMOVE);
    assert.deepEqual([await enter(w), role(w)], [403, undefined], 'another shape');
    w.db.sqlite.exec('DROP TABLE removed_grants; DROP TABLE removed');
    await done(w, { action: 'remove', email: PETR });
    assert.equal(role(w, PETR), undefined, 'an older database');
    assert.equal((await w.admin({ action: 'remove', email: OWNER })).status, 400, 'the last administrator stays');
    assert.equal((await w.admin(RESTORE)).status, 400);
    assert.doesNotMatch(await page(w), /Recently removed/);
  },
  'cleaning: deletes what is too old, nothing younger, and says so in one line': async (w) => {
    const start = w.clock;
    w.clock = Date.parse('2030-05-15T03:17:00.000Z'); // only for the cleaning, no sign-in at this time
    const other = () => state(w, ['people', 'apps', 'grants', 'stop', 'gate_proof']);
    w.db.sqlite.prepare('INSERT INTO gate_proof (id, version, at) VALUES (1, 1, ?)').run(iso(w.clock));
    w.db.sqlite.exec('DELETE FROM history');
    const gone = w.db.sqlite.prepare("INSERT INTO removed (email, role, at) VALUES (?, 'user', ?)");
    const line = w.db.sqlite.prepare("INSERT INTO history (at, actor, action, person) VALUES (?, ?, 'remove', ?)");
    gone.run('old@acme.example', iso(w.clock - 30 * DAY));
    gone.run('young@acme.example', iso(w.clock - 30 * DAY + 1));
    w.db.sqlite.prepare('INSERT INTO removed_grants VALUES (?, ?)').run('old@acme.example', APP);
    line.run('2029-05-15T03:17:00.000Z', OWNER, 'old@acme.example');
    line.run('2029-05-15T03:17:00.001Z', OWNER, 'young@acme.example');
    const before = other();
    await w.cron();
    assert.deepEqual(w.db.rows('SELECT email FROM removed'), [{ email: 'young@acme.example' }]);
    assert.deepEqual(w.db.rows('SELECT * FROM removed_grants'), []);
    assert.deepEqual(w.db.rows('SELECT at, actor, action, person, app FROM history ORDER BY id'), [
      { at: '2029-05-15T03:17:00.001Z', actor: OWNER, action: 'remove', person: 'young@acme.example', app: null },
      { at: iso(w.clock), actor: 'people-admin', action: 'tidy', person: null, app: null },
    ]);
    assert.equal(other(), before, 'the list, the closing and the proof of the gate stay');
    const after = state(w);
    await w.cron();
    assert.equal(state(w), after, 'nothing to delete = no line');
    w.clock = start;
    assert.match(await page(w), /old records deleted/);
    w.db.sqlite.exec("DELETE FROM removed; DELETE FROM history WHERE action <> 'tidy'");
    w.clock = Date.parse('2031-05-15T03:17:00.000Z');
    await w.cron();
    assert.deepEqual(w.db.rows('SELECT * FROM history'), [], 'the line of an old cleaning goes without a new one');
  },
  'cleaning: messages of colleagues go with the history, and with their author': async (w) => {
    const day = 86_400_000, at = (n) => new Date(w.clock - n * day).toISOString(), put = (days, email) => w.db.sqlite.prepare("INSERT INTO messages (at, kind, email, text) VALUES (?, 'problem', ?, 'x')").run(at(days), email);
    w.db.sqlite.prepare("INSERT INTO people (email, role, added_at) VALUES ('here@acme.example', 'user', 'x')").run(); w.db.sqlite.prepare("INSERT INTO removed (email, role, at) VALUES ('back@acme.example', 'user', ?)").run(at(3)); w.db.sqlite.prepare("INSERT INTO removed (email, role, at) VALUES ('gone@acme.example', 'user', ?)").run(at(31));
    for (const [days, email] of [[1, 'here@acme.example'], [400, 'here@acme.example'], [5, 'back@acme.example'], [40, 'gone@acme.example']]) put(days, email);
    await w.cron(); assert.deepEqual(w.db.rows('SELECT email FROM messages ORDER BY id').map((r) => r.email), ['here@acme.example', 'back@acme.example'], 'who can still be returned keeps them');
  },
  'cleaning: the e-mail of a removed administrator goes after the period of the history, what they set up stays': async (w) => {
    const { REMOVED_ADMIN, SIGNED } = await load(w, 'retention.mjs'), tables = w.db.rows("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'actor' ORDER BY m.name").map((r) => r.name);
    assert.deepEqual([...SIGNED, 'history'].sort(), tables, 'every table that says who');
    const at = (days) => iso(w.clock - days * DAY), site = w.db.sqlite.prepare('INSERT INTO sites (site, at, actor) VALUES (?, ?, ?)'), who = (name) => w.db.rows('SELECT actor FROM sites WHERE site = ?', name)[0].actor;
    w.db.sqlite.prepare("INSERT INTO removed (email, role, at) VALUES ('back@acme.example', 'admin', ?), ('gone@acme.example', 'admin', ?)").run(at(3), at(31));
    for (const [name, days, email] of [['old.example', 400, 'gone@acme.example'], ['young.example', 300, 'gone@acme.example'], ['here.example', 400, OWNER], ['back.example', 400, 'back@acme.example'], ['setup.example', 400, 'setup']]) site.run(name, at(days), email);
    w.db.sqlite.prepare('UPDATE stop SET closed = 1, at = ?, actor = ?').run(at(400), 'gone@acme.example');
    await w.cron();
    assert.deepEqual(['old', 'young', 'here', 'back', 'setup'].map((n) => who(`${n}.example`)), [REMOVED_ADMIN, 'gone@acme.example', OWNER, 'back@acme.example', 'setup']);
    assert.equal(w.db.rows('SELECT actor FROM stop')[0].actor, REMOVED_ADMIN);
    const { TEXTS } = await load(w, 'texts.mjs');
    for (const lang of LANGS) {
      const sites = await (await w.admin(null, { path: '/sites', headers: { 'Accept-Language': lang } })).text();
      for (const text of [sites, await page(w, lang)]) assert.ok(text.includes(TEXTS[lang][REMOVED_ADMIN]) && !text.includes(REMOVED_ADMIN), lang);
      assert.ok(readme(w, lang).includes(TEXTS[lang][REMOVED_ADMIN]), lang);
    }
    w.db.sqlite.exec('DROP TABLE sites'); await w.cron();
  },
  'cleaning: 29 February keeps the whole 12 months, a failure is not hidden': async (w) => {
    w.clock = Date.parse('2028-02-29T10:00:00.000Z');
    w.db.sqlite.exec("DELETE FROM history; INSERT INTO history (at, actor, action) VALUES ('2027-02-28T10:00:00.000Z', 'x', 'old'), ('2027-03-01T08:00:00.000Z', 'x', 'young')");
    await w.cron();
    assert.deepEqual(w.db.rows('SELECT action FROM history ORDER BY id').map((h) => h.action), ['young', 'tidy']);
    w.db.down = true;
    await assert.rejects(w.cron(), /down/);
  },
  'cleaning: runs once a day, the README and the page name the real periods': async (w) => {
    const toml = readFileSync(join(w.starters, 'web-internal-people/wrangler.admin.toml'), 'utf8');
    assert.match(toml, /^\[triggers\]\ncrons = \["\d{1,2} \d{1,2} \* \* \*"\]/m);
    const [{ REMOVED_DAYS, HISTORY_MONTHS }, { PROOF_MINUTES }, { TEXTS }] = [await load(w, 'retention.mjs'), await load(w, 'proof.mjs'), await load(w, 'texts.mjs')];
    assert.deepEqual([REMOVED_DAYS, HISTORY_MONTHS], [30, 12]);
    const UNITS = { cs: ['dní', 'měsíců', 'minut', '**Bránu nenasazujte postupně po procentech:**', '18 měsíců', 'nejpozději následující den'], en: ['days', 'months', 'minutes', '**Do not deploy the gate gradually by percentage:**', '18 months', 'the following day at the latest'], de: ['Tage', 'Monate', 'Minuten', '**Veröffentlichen Sie das Tor nicht schrittweise nach Prozent:**', '18 Monate', 'spätestens am folgenden Tag'] };
    await done(w, { action: 'close-apps' });
    await enter(w);
    for (const lang of LANGS) {
      const [days, months, minutes, gradual, cloudflare, nextDay] = UNITS[lang];
      const text = readme(w, lang);
      for (const part of [`| ${REMOVED_DAYS} ${days} |`, `| ${HISTORY_MONTHS} ${months} |`, TEXTS[lang]['proven-for'], gradual, cloudflare, nextDay, TEXTS[lang].removed, TEXTS[lang].restore, TEXTS[lang]['h-tidy']]) assert.ok(text.includes(part), `${lang}: ${part}`);
      assert.ok(TEXTS[lang]['removed-what'].includes(`${REMOVED_DAYS} ${days}`), lang);
      assert.ok(TEXTS[lang]['proven-for'].includes(`${PROOF_MINUTES} ${minutes}`), lang);
      assert.ok((await page(w, lang)).includes(TEXTS[lang]['proven-for']), `${lang}: next to the confirmation`);
      assert.ok(TEXTS[lang]['close-apps-what'].endsWith(TEXTS[lang]['proven-for']), `${lang}: in the question before the closing`);
    }
  },
};
