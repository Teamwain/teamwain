// What the office knows about the apps of the company (T103a, #1203): cards, notices, messages and settings. The list of people and who may enter stays in people.mjs.
// Every change by an administrator asks for the right inside the same transaction, as in people.mjs.
export const LEVELS = Object.freeze(['critical', 'normal', 'tool']);
export const STATES = Object.freeze(['waiting', 'running', 'stopped']);
export const MESSAGE_MAX = 2000;
const ACTOR_IS_ADMIN = "EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')";
const now = () => new Date().toISOString();
const readJson = (text, fallback) => { try { return JSON.parse(text) ?? fallback; } catch { return fallback; } };

const CARD = `a.aud, a.name, COALESCE(c.about, '') AS about, COALESCE(c.url, '') AS url, COALESCE(c.icon, '') AS icon, COALESCE(c.owner, '') AS owner, COALESCE(c.repo, '') AS repo,
  COALESCE(c.level, 'normal') AS level, COALESCE(c.state, 'running') AS state, COALESCE(c.sensitive, 0) AS sensitive, COALESCE(c.sets, '[]') AS sets, c.updated_at`;
const cardOf = (row) => row && { ...row, sensitive: row.sensitive === 1, sets: readJson(row.sets, []) };

/** The desk itself is in the list of apps too (its lock needs a number), but nobody opens it from the desk. */
export const NOT_THE_DESK = "a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '')";

export const allApps = async (db) => (await db.prepare(`SELECT ${CARD} FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE ${NOT_THE_DESK} ORDER BY a.name COLLATE NOCASE`).all()).results.map(cardOf);
export const oneApp = async (db, aud) => cardOf(await db.prepare(`SELECT ${CARD} FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud = ?`).bind(aud).first());
/** The apps of one person: only those they may enter and that run. */
export const appsOf = async (db, email) => (await db.prepare(`SELECT ${CARD} FROM grants g JOIN apps a ON a.aud = g.aud LEFT JOIN cards c ON c.aud = a.aud
  WHERE g.email = ? AND COALESCE(c.state, 'running') = 'running' AND ${NOT_THE_DESK} ORDER BY a.name COLLATE NOCASE`).bind(email).all()).results.map(cardOf);
export const peopleOf = async (db, aud) => (await db.prepare('SELECT email FROM grants WHERE aud = ? ORDER BY email').bind(aud).all()).results.map((r) => r.email);

const FIELDS = ['about', 'url', 'icon', 'owner', 'repo', 'level', 'state', 'sensitive', 'sets'];
/** Changes some fields of a card; the rest stays. The history gets one line. `actor` null = the office itself (a new version, a check), never a person. `first` = what has to happen in the same transaction before it. */
export async function saveCard(db, actor, aud, fields, action = 'card', first = []) {
  const names = FIELDS.filter((f) => f in fields), at = now();
  if (!names.length) return;
  const values = names.map((f) => (f === 'sets' ? JSON.stringify(fields.sets) : f === 'sensitive' ? Number(Boolean(fields.sensitive)) : fields[f]));
  const may = actor === null ? ['1', []] : [ACTOR_IS_ADMIN, [actor]];
  await db.batch([
    ...first,
    db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, ?, name FROM apps WHERE aud = ? AND ${may[0]}`).bind(at, actor ?? 'office', action, aud, ...may[1]),
    db.prepare(`INSERT INTO cards (aud, ${names.join(', ')}, updated_at) SELECT ?, ${names.map(() => '?').join(', ')}, ? WHERE EXISTS (SELECT 1 FROM apps WHERE aud = ?) AND ${may[0]}
      ON CONFLICT (aud) DO UPDATE SET ${[...names, 'updated_at'].map((f) => `${f} = excluded.${f}`).join(', ')}`).bind(aud, ...values, at, aud, ...may[1]),
  ]);
}

/** Tells the administrators something. `facts` are short words and numbers for the sentence, never an e-mail or data of an app. */
export const notice = (db, { aud = null, kind, facts = {}, urgent = false }) => db
  .prepare('INSERT INTO notices (at, aud, kind, facts, urgent) VALUES (?, ?, ?, ?, ?)').bind(now(), aud, kind, JSON.stringify(facts), Number(urgent)).run();
export const notices = async (db, { aud, unseen = false, limit = 50 } = {}) => (await db.prepare(`SELECT n.*, a.name FROM notices n LEFT JOIN apps a ON a.aud = n.aud
  WHERE (? IS NULL OR n.aud = ?) AND (? = 0 OR n.seen_at IS NULL) ORDER BY n.id DESC LIMIT ?`).bind(aud ?? null, aud ?? null, Number(unseen), limit).all()).results.map((r) => ({ ...r, facts: readJson(r.facts, {}) }));
export const markSeen = (db, actor, upTo) => db.prepare(`UPDATE notices SET seen_at = ? WHERE seen_at IS NULL AND id <= ? AND ${ACTOR_IS_ADMIN}`).bind(now(), upTo, actor).run();

const PER_DAY = 20;
/** One sentence of a colleague. Only about an app they may enter (the lock said who they are); at most PER_DAY a day, so a broken phone cannot flood the administrator. @returns {boolean} saved */
export async function addMessage(db, { kind, aud = null, email, text, context = {} }) {
  const at = now(), day = new Date(Date.now() - 86_400_000).toISOString();
  const { meta, changes } = await db.prepare(`INSERT INTO messages (at, kind, aud, email, text, context) SELECT ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM people WHERE email = ?) AND (? IS NULL OR EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)) AND (SELECT COUNT(*) FROM messages WHERE email = ? AND at > ?) < ${PER_DAY}`)
    .bind(at, kind, aud, email, text, JSON.stringify(context), email, aud, aud, email, email, day).run();
  return (meta?.changes ?? changes) === 1;
}
export const messages = async (db, { state = ['new', 'work'], aud, email, limit = 50 } = {}) => (await db.prepare(`SELECT m.*, a.name FROM messages m LEFT JOIN apps a ON a.aud = m.aud
  WHERE m.state IN (${state.map(() => '?').join(', ')}) AND (? IS NULL OR m.aud = ?) AND (? IS NULL OR m.email = ?) ORDER BY m.id DESC LIMIT ?`)
  .bind(...state, aud ?? null, aud ?? null, email ?? null, email ?? null, limit).all()).results.map((r) => ({ ...r, context: readJson(r.context, {}) }));
export const setMessage = (db, actor, id, state, answer) => db.prepare(`UPDATE messages SET state = ?, answer = COALESCE(?, answer), changed_at = ? WHERE id = ? AND ${ACTOR_IS_ADMIN}`).bind(state, answer ?? null, now(), id, actor).run();

/** Settings of the company: one JSON value for a key. */
export async function setting(db, key, fallback = null) { return readJson((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value ?? 'null', fallback); }
/** The same, but only while the setting still is `was` (null = not there or switched off): of two administrators who finish at once one wins and the other one is told. @returns {Promise<boolean>} */
export async function swapSetting(db, actor, key, was, value) {
  const next = JSON.stringify(value);
  await db.batch([
    db.prepare(`INSERT INTO settings (key, value, at, actor) SELECT ?, ?, ?, ? WHERE ${ACTOR_IS_ADMIN} ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at, actor = excluded.actor WHERE settings.value = ?`).bind(key, next, now(), actor, actor, JSON.stringify(was)),
    db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'settings' WHERE EXISTS (SELECT 1 FROM settings WHERE key = ? AND value = ?)`).bind(now(), actor, key, next),
  ]);
  return (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value === next; // what is sealed is never the same twice
}
export const saveSetting = (db, actor, key, value) => db.batch([
  db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'settings' WHERE ${ACTOR_IS_ADMIN}`).bind(now(), actor, actor),
  db.prepare(`INSERT INTO settings (key, value, at, actor) SELECT ?, ?, ?, ? WHERE ${ACTOR_IS_ADMIN} ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at, actor = excluded.actor`).bind(key, JSON.stringify(value), now(), actor, actor),
]);
