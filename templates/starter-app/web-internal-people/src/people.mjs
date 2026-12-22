// The list of people, apps and who may enter which app (T84b, #811). Every change and its history line are one transaction (`batch`).
// Reads go to the main copy of the database on purpose (no `withSession`): a replica could still let a removed person in.

/** May `email` enter the app `aud`? Asked by the gate and by the lock of every app. */
export async function mayEnter(db, aud, email) {
  const row = await db.prepare('SELECT 1 AS yes FROM grants g JOIN people p ON p.email = g.email JOIN apps a ON a.aud = g.aud WHERE g.aud = ? AND g.email = ?').bind(aud, email).first();
  return row?.yes === 1;
}

export async function isAdmin(db, email) {
  return (await db.prepare("SELECT 1 AS yes FROM people WHERE email = ? AND role = 'admin'").bind(email).first())?.yes === 1;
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

export const addPerson = (db, actor, email, role) => db.batch([
  log(db, [actor, `add-${role}`, email], ACTOR_IS_ADMIN, actor),
  run(db, `INSERT INTO people (email, role, added_at) SELECT ?, ?, ? WHERE ${ACTOR_IS_ADMIN}`, email, role, new Date().toISOString(), actor),
]);

/** One `deny` line for every access that is about to disappear; `column` says whether a person or an app is being removed. */
const logLost = (db, actor, column, value) => db
  .prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, 'deny', g.email, a.name FROM grants g JOIN apps a ON a.aud = g.aud WHERE g.${column} = ? AND ${ACTOR_IS_ADMIN} ORDER BY a.name, g.email`)
  .bind(new Date().toISOString(), actor, value, actor);

/** Access to every app goes with the person (ON DELETE CASCADE). The last administrator is refused by a trigger. */
export const removePerson = (db, actor, email) => db.batch([
  logLost(db, actor, 'email', email),
  log(db, [actor, 'remove', email], `EXISTS (SELECT 1 FROM people WHERE email = ?) AND ${ACTOR_IS_ADMIN}`, email, actor),
  run(db, `DELETE FROM people WHERE email = ? AND ${ACTOR_IS_ADMIN}`, email, actor),
]);

export const setRole = (db, actor, email, role) => db.batch([
  log(db, [actor, `make-${role}`, email], `EXISTS (SELECT 1 FROM people WHERE email = ? AND role <> ?) AND ${ACTOR_IS_ADMIN}`, email, role, actor),
  run(db, `UPDATE people SET role = ? WHERE email = ? AND ${ACTOR_IS_ADMIN}`, role, email, actor),
]);

export const addApp = (db, actor, aud, name) => db.batch([
  log(db, [actor, 'add-app', null, name], ACTOR_IS_ADMIN, actor),
  run(db, `INSERT INTO apps (aud, name) SELECT ?, ? WHERE ${ACTOR_IS_ADMIN}`, aud, name, actor),
]);

const APP_NAME = '(SELECT name FROM apps WHERE aud = ?)';
const logApp = (db, actor, action, email, aud, when, ...values) => db
  .prepare(`INSERT INTO history (at, actor, action, person, app) SELECT ?, ?, ?, ?, ${APP_NAME} WHERE ${when} AND ${ACTOR_IS_ADMIN}`)
  .bind(new Date().toISOString(), actor, action, email, aud, ...values, actor);

export const removeApp = (db, actor, aud) => db.batch([
  logLost(db, actor, 'aud', aud),
  logApp(db, actor, 'remove-app', null, aud, 'EXISTS (SELECT 1 FROM apps WHERE aud = ?)', aud),
  run(db, `DELETE FROM apps WHERE aud = ? AND ${ACTOR_IS_ADMIN}`, aud, actor),
]);

export const allow = (db, actor, email, aud) => db.batch([
  logApp(db, actor, 'allow', email, aud, 'NOT EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)', aud, email),
  run(db, `INSERT INTO grants (aud, email) SELECT ?, ? WHERE ${ACTOR_IS_ADMIN} ON CONFLICT DO NOTHING`, aud, email, actor),
]);

export const deny = (db, actor, email, aud) => db.batch([
  logApp(db, actor, 'deny', email, aud, 'EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)', aud, email),
  run(db, `DELETE FROM grants WHERE aud = ? AND email = ? AND ${ACTOR_IS_ADMIN}`, aud, email, actor),
]);

export async function overview(db) {
  const all = async (sql) => (await db.prepare(sql).all()).results;
  return {
    people: await all('SELECT email, role FROM people ORDER BY email'),
    apps: await all('SELECT aud, name FROM apps ORDER BY name'),
    grants: await all('SELECT aud, email FROM grants'),
    history: await all('SELECT at, actor, action, person, app FROM history ORDER BY id DESC LIMIT 200'),
  };
}
