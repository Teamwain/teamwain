// How long the list keeps personal data, and the daily cleaning (T92k, #867). The only place with the periods; the README names them too (a test compares them).

import { dayOf, monthOf } from './usage.mjs';

/** A removed person can be returned for this long, then the saved e-mail, role and apps are deleted. */
export const REMOVED_DAYS = 30;
/** The history of changes and the messages of colleagues are kept for this long. */
export const HISTORY_MONTHS = 12;
/** Copies of data are kept for this long: the row in the database, the file in the storage (core/office/parts.mjs sets the rule there with the same number, a test compares it) and the file on the server of the company (server/pull-backups.mjs, one file without imports, so it repeats the number and a test compares it). */
export const COPY_DAYS = 90;
/** How many times which app was opened on which day (T134, #1290): no person is in it, and still it does not stay for ever. */
export const USAGE_DAYS = 400;
/** Stands where the e-mail of an administrator was; the pages say it in the language of the reader. */
export const REMOVED_ADMIN = 'removed-admin';
/** Every table that says who changed something, besides the history, whose lines are deleted whole. */
export const SIGNED = Object.freeze(['stop', 'settings', 'library', 'library_files', 'looks', 'sources', 'links', 'sign_ins', 'returns', 'sites']);
/** Written as the author of the cleaning: the name of the Worker, no person. */
const CLEANER = 'people-admin';

/** What was removed at this time or earlier can no longer be returned and is deleted. */
export const removedLimit = (now = Date.now()) => new Date(now - REMOVED_DAYS * 86_400_000).toISOString();

/** The same day HISTORY_MONTHS ago; a day which that month does not have (29 February) is its last one, never a later one. */
function historyLimit(now) {
  const at = new Date(now);
  const day = at.getUTCDate();
  at.setUTCMonth(at.getUTCMonth() - HISTORY_MONTHS);
  if (at.getUTCDate() !== day) at.setUTCDate(0);
  return at.toISOString();
}

/** One transaction: deletes what is too old and leaves one line without personal data. Nothing to delete = no line; the lines of older cleanings alone are no reason for a new one. */
export async function tidy(db, now = Date.now()) {
  const [removed, history] = [removedLimit(now), historyLimit(now)];
  const tables = new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map((r) => r.name)); // an older database has fewer of them
  const day = (days) => dayOf(now - days * 86_400_000);
  await db.batch([
    db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'tidy'
      WHERE EXISTS (SELECT 1 FROM removed WHERE at <= ?) OR EXISTS (SELECT 1 FROM history WHERE at <= ? AND action <> 'tidy')`).bind(new Date(now).toISOString(), CLEANER, removed, history),
    db.prepare('DELETE FROM removed WHERE at <= ?').bind(removed),
    db.prepare('DELETE FROM history WHERE at <= ?').bind(history),
    ...(tables.has('usage') ? [db.prepare('DELETE FROM usage WHERE day < ?').bind(day(USAGE_DAYS)), db.prepare('DELETE FROM usage_alive WHERE day < ?').bind(day(USAGE_DAYS)), db.prepare('DELETE FROM usage_months WHERE month <= ?').bind(monthOf(day(USAGE_DAYS)))] : []),
    // Messages of colleagues: with the history, and earlier when their author was removed and can no longer be returned.
    ...(tables.has('messages') ? [db.prepare('DELETE FROM messages WHERE at <= ? OR (email NOT IN (SELECT email FROM people) AND email NOT IN (SELECT email FROM removed))').bind(history)] : []),
    // Requests to be let in (T139, #1295): a refused one with the removed people, then the person may ask again; one nobody answered with the history.
    ...(tables.has('requests') ? [db.prepare("DELETE FROM requests WHERE at <= ? OR (state = 'refused' AND at <= ?)").bind(history, removed)] : []),
    // Who set something up: the thing stays, the e-mail of somebody who is no longer in the list goes with the history.
    ...SIGNED.filter((name) => tables.has(name)).map((name) => db.prepare(`UPDATE ${name} SET actor = ? WHERE at <= ? AND actor LIKE '%@%' AND actor NOT IN (SELECT email FROM people) AND actor NOT IN (SELECT email FROM removed)`).bind(REMOVED_ADMIN, history)),
  ]);
}
