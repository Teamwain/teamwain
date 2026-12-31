// The list of people, apps and who may enter which app (T84b, #811). Every change and its history line are one transaction (`batch`).
// Reads go to the main copy of the database on purpose (no `withSession`): a replica could still let a removed person in.

import { readProof } from './proof.mjs';
import { removedLimit } from './retention.mjs';

/** true only when the database is older than `table` (T92j, #866): neither the table nor a record that it was ever made. A table that disappeared later is no older database. */
async function olderThan(db, table, migration) {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, 'd1_migrations')").bind(table).all();
  const has = (name) => results.some((r) => r.name === name);
  if (has(table)) return false;
  return !has('d1_migrations') || (await db.prepare('SELECT 1 AS yes FROM d1_migrations WHERE name = ?').bind(migration).first()) === null;
}
const olderThanStop = (db) => olderThan(db, 'stop', '0002_stop.sql');
export const olderThanOffice = (db) => olderThan(db, 'cards', '0006_office.sql');
const olderThanTrials = (db) => olderThan(db, 'trials', '0023_trials.sql');

const ENTRY = 'SELECT 1 AS yes FROM grants g JOIN people p ON p.email = g.email JOIN apps a ON a.aud = g.aud WHERE g.aud = ? AND g.email = ?';
const APPS_ARE_OPEN = 'EXISTS (SELECT 1 FROM stop WHERE closed = 0)';
/** An app the administrator stopped, or one that waits to be started, lets nobody in (T103a, #1203). An app without a card runs. */
const NOT_STOPPED = "NOT EXISTS (SELECT 1 FROM cards c WHERE c.aud = a.aud AND c.state <> 'running')";
/** A trial (T201, #1412) runs code nobody approved, so an access given to a person does not count there: only administrators, the owner of the live app and their deputy get in, asked every time. */
const RUNS = `${NOT_STOPPED} AND NOT EXISTS (SELECT 1 FROM trials t WHERE t.aud = a.aud)`;
/** The desk is for everybody on the list, nobody has to be let into it one by one. */
const ON_THE_DESK = "SELECT 1 AS yes FROM people p JOIN settings s ON s.key = 'desk_aud' AND json_extract(s.value, '$') = ? WHERE p.email = ?";

const ON_TRIAL = "SELECT 1 AS yes FROM trials t JOIN people p LEFT JOIN owners o ON o.aud = t.live WHERE t.aud = ? AND p.email = ? AND (p.role = 'admin' OR p.email = o.owner OR p.email = o.deputy)";

/** May `email` enter the app `aud`? Asked by the gate and by the lock of every app, in the database every time. Closed for all = no for everybody; a state that cannot be read = an error, which both take as no. */
export async function mayEnter(db, aud, email) {
  const ask = async (sql) => (await db.prepare(sql).bind(aud, email).first())?.yes === 1;
  try { return await ask(`${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN}`) || await ask(`${ON_THE_DESK} AND ${APPS_ARE_OPEN}`) || await ask(`${ON_TRIAL} AND ${APPS_ARE_OPEN}`); } catch (e) {
    if (await olderThanStop(db)) return ask(ENTRY);
    if (await olderThanOffice(db)) return ask(`${ENTRY} AND ${APPS_ARE_OPEN}`);
    if (await olderThanTrials(db)) return await ask(`${ENTRY} AND ${NOT_STOPPED} AND ${APPS_ARE_OPEN}`) || ask(`${ON_THE_DESK} AND ${APPS_ARE_OPEN}`);
    throw e;
  }
}

/** Apps with sensitive data, their own or borrowed. The same as SECRET in office/shared.mjs, which would bring the reader of spreadsheets into the gate; a test compares them. */
export const SECRET = `WITH RECURSIVE secret (aud) AS (
  SELECT aud FROM cards WHERE sensitive = 1
  UNION SELECT l.aud FROM links l JOIN sets s ON s.id = l.set_id JOIN sources f ON f.id = s.source WHERE l.state = 'allowed' AND f.sensitive = 1
  UNION SELECT l.aud FROM secret x JOIN sets s ON s.aud = x.aud JOIN links l ON l.set_id = s.id AND l.state = 'allowed') `;
/** May the AI of `email` ask the app `aud` (T209, #1420)? The same rules as for entering, and asking must be switched on for this app, and the app has no sensitive data, its own or borrowed, whichever way they came (T210, #1421); the desk has no questions. An older database knows no switch = no. */
export async function mayAsk(db, aud, email) {
  try { return (await db.prepare(`${SECRET}${ENTRY} AND ${RUNS} AND ${APPS_ARE_OPEN} AND EXISTS (SELECT 1 FROM asking k WHERE k.aud = a.aud) AND a.aud NOT IN (SELECT aud FROM secret)`).bind(aud, email).first())?.yes === 1; } catch (e) {
    if (await olderThan(db, 'asking', '0024_ask.sql')) return false;
    throw e;
  }
}

/** Is `email` kept out of the app `aud` only because all apps are closed? */
export async function closedFor(db, aud, email) {
  const ask = async (sql) => (await db.prepare(`${sql} AND NOT ${APPS_ARE_OPEN}`).bind(aud, email).first())?.yes === 1;
  return await ask(ENTRY) || (!(await olderThanOffice(db)) && await ask(ON_THE_DESK)) || (!(await olderThanTrials(db)) && await ask(ON_TRIAL));
}

/** Is `email` kept out of the app `aud` only because the administrator stopped it? One that waits to be started has never been open, so it stays the usual refusal. */
export async function stoppedFor(db, aud, email) {
  if (await olderThanOffice(db)) return false;
  return (await db.prepare(`${ENTRY} AND EXISTS (SELECT 1 FROM cards c WHERE c.aud = a.aud AND c.state = 'stopped')`).bind(aud, email).first())?.yes === 1;
}

export async function isAdmin(db, email) {
  return (await db.prepare("SELECT 1 AS yes FROM people WHERE email = ? AND role = 'admin'").bind(email).first())?.yes === 1;
}

/** Is the domain of `email` another one than the domains of all administrators? Only for a warning before the person is added (T92l, #868), it forbids nothing. */
export async function isForeign(db, email) {
  return (await db.prepare("SELECT 1 AS yes FROM people WHERE role = 'admin' AND substr(email, instr(email, '@')) = ?").bind(email.slice(email.indexOf('@'))).first()) === null;
}

/** Writes the history line only when `when` holds, i.e. when the change that follows it in the batch really changes something. */
const log = (db, [actor, action, person = null, app = null], when, ...values) => db
  .prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, ?, ?, ? WHERE ${when}`)
  .bind(new Date().toISOString(), actor, action, person, app, ...values);
const run = (db, sql, ...values) => db.prepare(sql).bind(...values);
const NO_ADMIN = "NOT EXISTS (SELECT 1 FROM people WHERE role = 'admin')";

/** The first administrator from the settings; does nothing once there is one. */
export async function claimFirstAdmin(db, email) {
  await db.batch([
    log(db, [email, 'first-admin', email], NO_ADMIN),
    run(db, `INSERT INTO people (email, role, added_at) SELECT ?, 'admin', ? WHERE ${NO_ADMIN}`, email, new Date().toISOString()),
  ]);
}

// Every change below happens only while its author is an administrator, asked inside the same transaction as the change itself.
const ACTOR_IS_ADMIN = "EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')";

/** Somebody on the list has nothing to be returned from: the saved row of an older removal goes. It may fail (an older database), never the change next to it; a row that stays cannot be used (`lastRemoval`). */
async function forget(db, actor, email) {
  try { await run(db, `DELETE FROM removed WHERE email = ? AND EXISTS (SELECT 1 FROM people WHERE email = ?) AND ${ACTOR_IS_ADMIN}`, email, email, actor).run(); } catch { /* see above */ }
}

export async function addPerson(db, actor, email, role) {
  await db.batch([
    log(db, [actor, `add-${role}`, email], ACTOR_IS_ADMIN, actor),
    run(db, `INSERT INTO people (email, role, added_at) SELECT ?, ?, ? WHERE ${ACTOR_IS_ADMIN}`, email, role, new Date().toISOString(), actor),
  ]);
  await forget(db, actor, email);
}

/** One `deny` line for every access that is about to disappear; `column` says whether a person or an app is being removed. */
const logLost = (db, actor, column, value) => db
  .prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, 'deny', g.email, a.name FROM grants g JOIN apps a ON a.aud = g.aud WHERE g.${column} = ? AND ${ACTOR_IS_ADMIN} ORDER BY a.name, g.email`)
  .bind(new Date().toISOString(), actor, value, actor);

/** When the person in `column` was last removed, by the history. The history line is in the same transaction as every removal, so a saved row with another time is from an older one. */
const lastRemoval = (column) => `(SELECT h.at FROM history h WHERE h.person = ${column} AND h.action = 'remove' ORDER BY h.id DESC LIMIT 1)`;

/** One line for every app that loses its owner or deputy with the person (T139, #1295); the database empties the place itself. A database without migration 0015 has none. */
async function logLeft(db, actor, email) {
  if (!await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'owners'").first()) return [];
  return ['owner', 'deputy'].map((role) => run(db, `INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, 'no-${role}', o.${role}, a.name FROM owners o JOIN apps a ON a.aud = o.aud WHERE o.${role} = ? AND ${ACTOR_IS_ADMIN} ORDER BY a.name`, new Date().toISOString(), actor, email, actor));
}

/** Access to every app goes with the person (ON DELETE CASCADE). The last administrator is refused by a trigger.
 *  The e-mail, role and apps are saved for `restorePerson` (T92k, #867). When they cannot be saved (an older database), the person is removed without it: removing must always work. */
export async function removePerson(db, actor, email) {
  const there = `EXISTS (SELECT 1 FROM people WHERE email = ?) AND ${ACTOR_IS_ADMIN}`;
  const save = [
    run(db, `DELETE FROM removed WHERE email = ? AND ${there}`, email, email, actor),
    run(db, `INSERT INTO removed (email, role, at) SELECT p.email, p.role, ${lastRemoval('p.email')} FROM people p WHERE p.email = ? AND ${ACTOR_IS_ADMIN}`, email, actor),
    run(db, `INSERT INTO removed_grants (email, aud) SELECT email, aud FROM grants WHERE email = ? AND ${ACTOR_IS_ADMIN}`, email, actor),
  ];
  const logged = [logLost(db, actor, 'email', email), ...await logLeft(db, actor, email), log(db, [actor, 'remove', email], there, email, actor)];
  const gone = run(db, `DELETE FROM people WHERE email = ? AND ${ACTOR_IS_ADMIN}`, email, actor);
  try { await db.batch([...logged, ...save, gone]); } catch (e) {
    if (String(e?.message).includes('last-admin')) throw e;
    await forget(db, actor, email); // before the removal: afterwards an administrator who removes themselves has no right to it
    await db.batch([...logged, gone]);
  }
}

const RETURNABLE = `EXISTS (SELECT 1 FROM removed r WHERE r.email = ? AND r.at > ? AND r.at = ${lastRemoval('r.email')}) AND ${ACTOR_IS_ADMIN}`;

/** Takes a removal back (T92k, #867): the role and the apps that still exist. An administrator comes back as a user; that right must be given again. */
export async function restorePerson(db, actor, email) {
  const now = new Date().toISOString();
  const may = [email, removedLimit(), actor];
  const onList = async () => (await db.prepare('SELECT 1 AS yes FROM people WHERE email = ?').bind(email).first()) !== null;
  if (await onList()) throw new Error('UNIQUE: already on the list');
  await db.batch([
    log(db, [actor, 'restore', email], RETURNABLE, ...may),
    run(db, `INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, 'allow', g.email, a.name FROM removed_grants g JOIN apps a ON a.aud = g.aud WHERE g.email = ? AND ${RETURNABLE} ORDER BY a.name`, now, actor, email, ...may),
    run(db, `INSERT INTO people (email, role, added_at) SELECT email, CASE role WHEN 'admin' THEN 'user' ELSE role END, ? FROM removed WHERE email = ? AND ${RETURNABLE}`, now, email, ...may),
    run(db, `INSERT INTO grants (aud, email) SELECT aud, email FROM removed_grants WHERE email = ? AND ${RETURNABLE}`, email, ...may),
    run(db, `DELETE FROM removed WHERE email = ? AND ${RETURNABLE}`, email, ...may),
  ]);
  if (!(await onList())) throw new Error('not-returnable');
}

/** For the page: who can still be returned. An older database has nobody; it must not keep the administrator out. */
async function readRemoved(db) {
  try {
    return (await db.prepare(`SELECT email, role, at, (SELECT group_concat(name, ', ') FROM (SELECT a.name FROM removed_grants g JOIN apps a ON a.aud = g.aud WHERE g.email = r.email ORDER BY a.name)) AS apps
      FROM removed r WHERE at > ? AND at = ${lastRemoval('r.email')} AND NOT EXISTS (SELECT 1 FROM people p WHERE p.email = r.email) ORDER BY at DESC, email`).bind(removedLimit()).all()).results;
  } catch { return []; }
}

export const setRole = (db, actor, email, role) => db.batch([
  log(db, [actor, `make-${role}`, email], `EXISTS (SELECT 1 FROM people WHERE email = ? AND role <> ?) AND ${ACTOR_IS_ADMIN}`, email, role, actor),
  run(db, `UPDATE people SET role = ? WHERE email = ? AND ${ACTOR_IS_ADMIN}`, role, email, actor),
]);

/** `after` = what is written in the same transaction once the app is there (its mark of sensitive data comes back); an older database has no tables for it and adds the app without it. */
export async function addApp(db, actor, aud, name, after = []) {
  const added = [
    log(db, [actor, 'add-app', null, name], ACTOR_IS_ADMIN, actor),
    run(db, `INSERT INTO apps (aud, name) SELECT ?, ? WHERE ${ACTOR_IS_ADMIN}`, aud, name, actor),
  ];
  try { return await db.batch([...added, ...after]); } catch (e) { if (!after.length || !/no such table/.test(String(e?.message))) throw e; return db.batch(added); }
}

const APP_NAME = '(SELECT name FROM apps WHERE aud = ?)';
const logApp = (db, actor, action, email, aud, when, ...values) => db
  .prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, ?, ?, ${APP_NAME} WHERE ${when} AND ${ACTOR_IS_ADMIN}`)
  .bind(new Date().toISOString(), actor, action, email, aud, ...values, actor);

/** `first` = what is written down in the same transaction before the app goes (its mark of sensitive data): `office app` running at the same moment must not get in between. An older database lacks the tables of the later ones, those are left out from the end; removing must always work. */
export async function removeApp(db, actor, aud, first = []) {
  const gone = [
    logLost(db, actor, 'aud', aud),
    logApp(db, actor, 'remove-app', null, aud, 'EXISTS (SELECT 1 FROM apps WHERE aud = ?)', aud),
    run(db, `DELETE FROM apps WHERE aud = ? AND ${ACTOR_IS_ADMIN}`, aud, actor),
  ];
  for (let n = first.length; ; n -= 1) {
    try { return await db.batch([...first.slice(0, n), ...gone]); } catch (e) { if (!n || !/no such table/.test(String(e?.message))) throw e; }
  }
}

export const allow = (db, actor, email, aud) => db.batch([
  logApp(db, actor, 'allow', email, aud, 'NOT EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)', aud, email),
  run(db, `INSERT INTO grants (aud, email) SELECT ?, ? WHERE ${ACTOR_IS_ADMIN} ON CONFLICT DO NOTHING`, aud, email, actor),
]);

export const deny = (db, actor, email, aud) => db.batch([
  logApp(db, actor, 'deny', email, aud, 'EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)', aud, email),
  run(db, `DELETE FROM grants WHERE aud = ? AND email = ? AND ${ACTOR_IS_ADMIN}`, aud, email, actor),
]);

/** Closes (true) or opens (false) all apps for people. A second administrator doing the same changes nothing: the first author and time stay. */
export const setClosed = (db, actor, closed) => db.batch([
  log(db, [actor, closed ? 'close-apps' : 'open-apps'], `NOT EXISTS (SELECT 1 FROM stop WHERE closed = ?) AND ${ACTOR_IS_ADMIN}`, Number(closed), actor),
  run(db, `INSERT INTO stop (id, closed, actor, at) SELECT 1, ?, ?, ? WHERE ${ACTOR_IS_ADMIN}
    ON CONFLICT (id) DO UPDATE SET closed = excluded.closed, actor = excluded.actor, at = excluded.at WHERE stop.closed <> excluded.closed`, Number(closed), actor, new Date().toISOString(), actor),
]);

/** For the page: `open` | `closed` (who, when) | `none` = an older database | `broken` = cannot be read. Never throws: an administrator must get to the page whatever the state is. */
async function readStop(db) {
  try {
    const row = await db.prepare('SELECT closed, actor, at FROM stop').first();
    return row?.closed === 0 ? { state: 'open' } : { state: 'closed', actor: row?.actor, at: row?.at };
  } catch {
    try { return { state: (await olderThanStop(db)) ? 'none' : 'broken' }; } catch { return { state: 'broken' }; }
  }
}

/** The number of the desk, null = none or an older database. */
async function readDesk(db) { try { return JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'desk_aud'").first())?.value ?? 'null'); } catch { return null; } }

export async function overview(db) {
  const all = async (sql) => (await db.prepare(sql).all()).results;
  const stop = await readStop(db);
  return {
    desk: await readDesk(db),
    stop: { ...stop, proof: await readProof(db, stop.at) },
    removed: await readRemoved(db),
    people: await all('SELECT email, role FROM people ORDER BY email'),
    apps: await all(`SELECT aud, name FROM apps${await olderThanTrials(db) ? '' : ' WHERE aud NOT IN (SELECT aud FROM trials)'} ORDER BY name`), // nobody is let into a trial one by one and it is not removed here
    grants: await all('SELECT aud, email FROM grants'),
    history: await all('SELECT at, actor, action, person, app FROM history ORDER BY id DESC LIMIT 200'),
  };
}
