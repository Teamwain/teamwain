// How long the list keeps personal data, and the daily cleaning (T92k, #867). The only place with the periods; the README names them too (a test compares them).

/** A removed person can be returned for this long, then the saved e-mail, role and apps are deleted. */
export const REMOVED_DAYS = 30;
/** The history of changes and the messages of colleagues are kept for this long. */
export const HISTORY_MONTHS = 12;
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
  await db.batch([
    db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'tidy'
      WHERE EXISTS (SELECT 1 FROM removed WHERE at <= ?) OR EXISTS (SELECT 1 FROM history WHERE at <= ? AND action <> 'tidy')`).bind(new Date(now).toISOString(), CLEANER, removed, history),
    db.prepare('DELETE FROM removed WHERE at <= ?').bind(removed),
    db.prepare('DELETE FROM history WHERE at <= ?').bind(history),
    // Messages of colleagues: with the history, and earlier when their author was removed and can no longer be returned.
    ...(await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'messages'").first() ? [db.prepare('DELETE FROM messages WHERE at <= ? OR (email NOT IN (SELECT email FROM people) AND email NOT IN (SELECT email FROM removed))').bind(history)] : []),
  ]);
}
