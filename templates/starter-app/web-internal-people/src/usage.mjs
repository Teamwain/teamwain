// Which apps are really used (T134, #1290): the gate adds one to a number when somebody opens an app. Who it was is never written down, in no form.
// Different people are NOT counted: for that the database would have to hold a mark of each person, and whoever may write into it could find out by trying whose mark it is (the gate has no secret to prevent that).

/** The day of the company; daylight saving is in the zone. */
export const ZONE = 'Europe/Prague';
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, dateStyle: 'short' });
/** `2026-12-28`, the most exact time that is ever stored about an opening. */
export const dayOf = (ms) => calendar.format(new Date(ms));
/** `2026-12`, the only time stored about an app for a few people. */
export const monthOf = (day) => day.slice(0, 7);

/** Fewer people than this with access to an app and no number or day is stored or said. A smaller company has fewer in every app: only who is in its list may enter one. */
export const MIN_PEOPLE = 5;
/** An app asks the list with every file and every click. That is one opening until the person makes a pause this long. */
const PAUSE_MS = 30 * 60_000, SEEN_MAX = 5000;
const seen = new Map(); // only in the memory of the gate, never stored; the gate may run in more copies, so the number of openings is not exact
/** After a failure (for example a database without migration 0014) the gate leaves the database alone for this long, so it does not fail and write a line with every click. */
const REST_MS = 5 * 60_000, ALIVE_MS = 60 * 60_000;
let failedAt = -Infinity, aliveAt = -Infinity;
const within = (at, now, ms) => Math.abs(now - at) < ms;

/** Runs `work` only when counting is on. Asks `settings` alone first: until somebody switches it on, no other table is touched. */
async function whenOn(db, now, work, undo = () => {}) {
  try {
    if (await db.prepare("SELECT 1 AS yes FROM settings WHERE key = 'usage' AND json_extract(value, '$.on') = 1").first()) await work();
  } catch {
    failedAt = now; undo();
    console.log(JSON.stringify({ event: 'usage-not-written' }));
  }
}

const COUNTED_APP = "a.aud = ? AND a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '')"; // the desk is no app
const ALLOWED = '(SELECT COUNT(*) FROM grants g WHERE g.aud = a.aud)';
const write = (db, day, aud) => db.batch([
  db.prepare(`INSERT INTO usage (day, aud, opens) SELECT ?, a.aud, 1 FROM apps a WHERE ${COUNTED_APP} AND ${ALLOWED} >= ${MIN_PEOPLE} ON CONFLICT (aud, day) DO UPDATE SET opens = opens + 1`).bind(day, aud),
  db.prepare(`INSERT INTO usage_months (aud, month) SELECT a.aud, ? FROM apps a WHERE ${COUNTED_APP} AND ${ALLOWED} < ${MIN_PEOPLE} ON CONFLICT (aud) DO UPDATE SET month = excluded.month WHERE month <> excluded.month`).bind(monthOf(day), aud),
]);

/** Called after somebody was let in. Runs behind the answer (`waitUntil`) and never throws: an app opens the same when nothing can be counted. */
export function countOpening(ctx, db, aud, email) {
  try {
    const now = Date.now();
    if (within(failedAt, now, REST_MS)) return;
    const day = dayOf(now), key = `${day} ${aud} ${email}`, before = seen.get(key);
    seen.delete(key); seen.set(key, now); // the oldest one stays first
    if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value);
    if (before === undefined || now - before >= PAUSE_MS) ctx.waitUntil(whenOn(db, now, () => write(db, day, aud), () => seen.delete(key)));
  } catch { /* see above */ }
}

/** The core asks a few times a day (office/parts/usage.mjs): this gate counts, and it can write. Anybody may ask, so it writes at most once an hour and the answer says nothing. */
export function leaveAlive(ctx, db) {
  try {
    const now = Date.now();
    if (within(aliveAt, now, ALIVE_MS) || within(failedAt, now, REST_MS)) return;
    aliveAt = now;
    ctx.waitUntil(whenOn(db, now, () => db.prepare('INSERT INTO usage_alive (day) VALUES (?) ON CONFLICT DO NOTHING').bind(dayOf(now)).run(), () => { aliveAt = -Infinity; }));
  } catch { /* the page then says "not known yet" */ }
}
