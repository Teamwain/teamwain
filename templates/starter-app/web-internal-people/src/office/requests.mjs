// Who is responsible for an app and who asks to be let in (T139, #1295): only reading, asking and taking the question back. The desk of everybody uses this file, so nothing here may change an access; that is decide.mjs.
import { NOT_THE_DESK } from './data.mjs';
import { SECRET } from './shared.mjs';

/** A database without migration 0015 has no owners and no requests; everything else works as before. */
const orNone = (work, none) => work.catch((e) => { if (/no such table: (?:main\.)?(?:owners|requests)/.test(String(e?.message))) return none; throw e; });
const all = (statement) => orNone(statement.all().then((r) => r.results), []);

/** @returns {Promise<Map<string, { owner: string|null, deputy: string|null, offered: boolean }>|null>} null = an older database */
export const ownersOf = (db) => orNone(db.prepare('SELECT aud, owner, deputy, offered FROM owners').all().then(({ results }) => new Map(results.map((r) => [r.aud, { owner: r.owner, deputy: r.deputy, offered: r.offered === 1 }]))), null);
/** What the page of an app showed, as the database writes it down; '' = nobody has said anything yet. */
export const shownOwners = (row) => (row ? JSON.stringify([row.owner, row.deputy, Number(row.offered)]) : '');

/** The apps colleagues may ask for now: offered by an administrator and running. Their owners answer only while it is so. */
export const OPEN = "SELECT o.aud FROM owners o LEFT JOIN cards c ON c.aud = o.aud WHERE o.offered = 1 AND COALESCE(c.state, 'running') = 'running'";
const WAITING = `SELECT r.id, r.aud, r.email, r.at, a.name, r.aud IN (SELECT aud FROM secret) AS sensitive, r.aud IN (${OPEN}) AS open FROM requests r JOIN apps a ON a.aud = r.aud WHERE r.state = 'asked'`;
/** Everybody who waits, for an administrator. */
export const waitingAll = async (db) => (await all(db.prepare(`${SECRET}${WAITING} ORDER BY r.id LIMIT 50`))).map((r) => ({ ...r, sensitive: r.sensitive === 1, open: r.open === 1 }));
/** Who waits for the answer of `email` as an owner or a deputy: never themselves, never an app with sensitive data or one that is not offered or does not run. */
export const waitingFor = (db, email) => all(db.prepare(`${SECRET}${WAITING} AND r.aud IN (${OPEN}) AND r.aud NOT IN (SELECT aud FROM secret) AND r.email <> ?1 AND EXISTS (SELECT 1 FROM owners o WHERE o.aud = r.aud AND ?1 IN (o.owner, o.deputy)) ORDER BY r.id LIMIT 50`).bind(email));

/** What `email` (?1) may ask for: offered by an administrator, running, and they are not in it yet. Any other app is not even mentioned. */
const OFFERED = `FROM apps a WHERE a.aud IN (${OPEN}) AND ${NOT_THE_DESK}
  AND EXISTS (SELECT 1 FROM people p WHERE p.email = ?1) AND NOT EXISTS (SELECT 1 FROM grants g WHERE g.aud = a.aud AND g.email = ?1)`;
/** These, and by its name also an app they already wait for: they see it and may take the question back when it is no longer offered or was stopped. */
export const others = (db, email) => all(db.prepare(`WITH may (aud) AS (SELECT a.aud ${OFFERED}) SELECT a.aud, a.name, CASE WHEN a.aud IN (SELECT aud FROM may) THEN COALESCE(c.about, '') ELSE '' END AS about, r.state
  FROM apps a LEFT JOIN cards c ON c.aud = a.aud LEFT JOIN requests r ON r.aud = a.aud AND r.email = ?1 WHERE a.aud IN (SELECT aud FROM may) OR r.state = 'asked' ORDER BY a.name COLLATE NOCASE`).bind(email));

const some = (r) => (r.meta?.changes ?? r.changes) > 0;
const DAY = 86_400_000;
export const ASKS_A_DAY = 10;
/** At most ASKS_A_DAY a day from one person, those taken back too: more would push the changes of administrators out of the history. The line in the history is written by the trigger request_asked.
 *  @returns {Promise<boolean>} was it written? The same "no" for an app that is not offered, does not exist, or was asked for already. */
export function askFor(db, email, aud) {
  const now = Date.now(), [at, day] = [now, now - DAY].map((t) => new Date(t).toISOString());
  return orNone(db.prepare(`INSERT INTO requests (aud, email, at) SELECT a.aud, ?1, ?3 ${OFFERED} AND a.aud = ?2 AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.aud = a.aud AND r.email = ?1)
    AND (SELECT COUNT(*) FROM history WHERE actor = ?1 AND action = 'ask-access' AND at > ?4) < ${ASKS_A_DAY}`).bind(email, aud, at, day).run().then(some), false);
}
/** When somebody who has used up their day may ask again, in whole minutes; null = the limit is not what stopped them (they wait already, or somebody has let them in). It says the same about every app, also one that is not offered or is not there. */
export async function askAgain(db, email, aud) {
  const [tenth] = await all(db.prepare(`SELECT at FROM history WHERE actor = ?1 AND action = 'ask-access' AND at > ?2 AND NOT EXISTS (SELECT 1 FROM requests WHERE email = ?1 AND aud = ?3) AND NOT EXISTS (SELECT 1 FROM grants WHERE email = ?1 AND aud = ?3) ORDER BY at DESC LIMIT 1 OFFSET ${ASKS_A_DAY - 1}`).bind(email, new Date(Date.now() - DAY).toISOString(), aud));
  return tenth ? Math.ceil((Date.parse(tenth.at) + DAY) / 60_000) * 60_000 : null;
}
/** Takes the question back while nobody has answered it. */
export function takeBack(db, email, aud) {
  const mine = "requests WHERE email = ?1 AND aud = ?2 AND state = 'asked'";
  return orNone(db.batch([db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?3, ?1, 'unask-access', a.name FROM apps a WHERE a.aud = ?2 AND EXISTS (SELECT 1 FROM ${mine})`).bind(email, aud, new Date().toISOString()), db.prepare(`DELETE FROM ${mine}`).bind(email, aud)]).then((done) => some(done.at(-1))), false);
}
