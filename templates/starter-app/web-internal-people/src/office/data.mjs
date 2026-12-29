// What the office knows about the apps of the company (T103a, #1203): cards, notices, messages and settings. The list of people and who may enter stays in people.mjs.
// Every change by an administrator asks for the right inside the same transaction, as in people.mjs.
import { COPY_DAYS } from '../retention.mjs';
import { SECRET } from './shared.mjs';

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

/** A trial (T201, #1412) is in `apps` only because its lock needs a number. This is the one place that leaves it out: of the overview, the watcher, the copies of data, the connections, the AI and the desk. A database without migration 0023 has none. */
const NOT_A_TRIAL = 'a.aud NOT IN (SELECT aud FROM trials)';
const real = async (db) => ((await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'trials'").first()) ? NOT_A_TRIAL : '1 = 1');
/** The trials for the page of the live app and for the papers; `app` = the name of the live app, null once it was removed. */
export const allTrials = async (db) => (await real(db) === NOT_A_TRIAL ? (await db.prepare('SELECT t.live, t.url, t.at, a.name, l.name AS app FROM trials t JOIN apps a ON a.aud = t.aud LEFT JOIN apps l ON l.aud = t.live ORDER BY a.name COLLATE NOCASE').all()).results : []);

export const allApps = async (db) => (await db.prepare(`SELECT ${CARD} FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE ${NOT_THE_DESK} AND ${await real(db)} ORDER BY a.name COLLATE NOCASE`).all()).results.map(cardOf);
export const oneApp = async (db, aud) => cardOf(await db.prepare(`SELECT ${CARD} FROM apps a LEFT JOIN cards c ON c.aud = a.aud WHERE a.aud = ? AND ${await real(db)}`).bind(aud).first());
/** The apps of one person: only those they may enter and that run. */
export const appsOf = async (db, email) => (await db.prepare(`SELECT ${CARD} FROM grants g JOIN apps a ON a.aud = g.aud LEFT JOIN cards c ON c.aud = a.aud
  WHERE g.email = ? AND COALESCE(c.state, 'running') = 'running' AND ${NOT_THE_DESK} AND ${await real(db)} ORDER BY a.name COLLATE NOCASE`).bind(email).all()).results.map(cardOf);
export const peopleOf = async (db, aud) => (await db.prepare('SELECT email FROM grants WHERE aud = ? ORDER BY email').bind(aud).all()).results.map((r) => r.email);

const FIELDS = ['about', 'url', 'icon', 'owner', 'repo', 'level', 'state', 'sensitive', 'sets'];
/** Changes some fields of a card; the rest stays. The history gets one line. `actor` null = the office itself (a new version, a check), never a person. `first` = what has to happen in the same transaction before it. */
export async function saveCard(db, actor, aud, fields, action = 'card', first = []) {
  if (fields.state === 'running') throw new Error('start-app'); // only `startApp` starts an app: it asks what is missing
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

/** A database without migration 0021 knows nothing about confirmed repairs; everything else works as before. */
const orOlder = (work, older) => work.catch((e) => { if (/no such (?:column|table): (?:\w+\.)?(?:done_at|works|again|again_at|fixes)\b/.test(String(e?.message))) return older(); throw e; });
const changed = ({ meta, changes }) => (meta?.changes ?? changes) > 0;
const dayAgo = () => new Date(Date.now() - 86_400_000).toISOString();

export const PER_DAY = 20;
/** What somebody sent since `day` (asked for twice, before `email`). A "still not" counts as a message on the day it was said. */
const sentSince = (day, email) => `(SELECT COALESCE(SUM((at > ${day}) + (SELECT COUNT(*) FROM json_each(messages.again_at) WHERE value > ${day})), 0) FROM messages WHERE email = ${email})`;
/** One sentence of a colleague. Only about an app they may enter (the lock said who they are); at most PER_DAY a day, so a broken phone cannot flood the administrator. @returns {Promise<boolean>} saved */
export async function addMessage(db, { kind, aud = null, email, text, context = {} }) {
  const at = now(), day = dayAgo();
  const add = (sent, values) => db.prepare(`INSERT INTO messages (at, kind, aud, email, text, context) SELECT ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM people WHERE email = ?) AND (? IS NULL OR EXISTS (SELECT 1 FROM grants WHERE aud = ? AND email = ?)) AND ${sent} < ${PER_DAY}`)
    .bind(at, kind, aud, email, text, JSON.stringify(context), email, aud, aud, email, ...values).run().then(changed);
  return orOlder(add(sentSince('?', '?'), [day, day, email]), () => add('(SELECT COUNT(*) FROM messages WHERE email = ? AND at > ?)', [email, day]));
}
export const messages = async (db, { state = ['new', 'work'], aud, email, limit = 50 } = {}) => (await db.prepare(`SELECT m.*, a.name, COALESCE(c.repo, '') AS repo FROM messages m LEFT JOIN apps a ON a.aud = m.aud LEFT JOIN cards c ON c.aud = m.aud
  WHERE m.state IN (${state.map(() => '?').join(', ')}) AND (? IS NULL OR m.aud = ?) AND (? IS NULL OR m.email = ?) ORDER BY m.id DESC LIMIT ?`)
  .bind(...state, aud ?? null, aud ?? null, email ?? null, email ?? null, limit).all()).results.map((r) => ({ ...r, context: readJson(r.context, {}) }));
export const setMessage = (db, actor, id, state, answer) => db.prepare(`UPDATE messages SET state = ?, answer = COALESCE(?, answer), changed_at = ? WHERE id = ? AND ${ACTOR_IS_ADMIN}`).bind(state, answer ?? null, now(), id, actor).run();

/** "Does it work now?" (T205, #1416) is asked for this long; then it is "no answer", never "confirmed". */
export const ASK_DAYS = 7;
const askedSince = () => new Date(Date.now() - ASK_DAYS * 86_400_000).toISOString();
/** The repairs `email` (?1) may answer: their own report, done after `since`, not answered yet, and the app still runs and lets them in. */
const asked = (since) => `FROM messages m LEFT JOIN apps a ON a.aud = m.aud WHERE m.email = ?1 AND m.kind = 'problem' AND m.state = 'done' AND m.works = '' AND m.done_at > ${since} AND EXISTS (SELECT 1 FROM people WHERE email = ?1)
  AND (m.aud IS NULL OR EXISTS (SELECT 1 FROM grants g LEFT JOIN cards c ON c.aud = g.aud WHERE g.aud = m.aud AND g.email = ?1 AND COALESCE(c.state, 'running') = 'running'))`;
export const toConfirm = (db, email) => orOlder(db.prepare(`SELECT m.id, m.text, m.done_at, a.name ${asked('?2')} ORDER BY m.id DESC LIMIT ${PER_DAY}`).bind(email, askedSince()).all().then((r) => r.results), () => []);
/** Did the time for the answer pass without one? */
export const unanswered = (m) => Boolean(m.done_at) && m.works === '' && m.done_at <= askedSince();

/** Yes, to the repair the page showed (`done` = its `done_at`): an answer from an older page never belongs to a newer repair. The administrators read it on their page. No e-mail: `mailed_at` is filled in, and empty, because a real time would put off the morning e-mail (parts/watch.mjs). @returns {Promise<boolean>} written */
export const confirmRepair = (db, email, id, done) => orOlder(db.batch([
  db.prepare(`INSERT INTO notices (at, aud, kind, mailed_at) SELECT ?5, m.aud, 'confirmed', '' ${asked('?2')} AND m.id = ?3 AND m.done_at = ?4`).bind(email, askedSince(), id, done, now()),
  db.prepare(`UPDATE messages SET works = 'yes' WHERE id IN (SELECT m.id ${asked('?2')} AND m.id = ?3 AND m.done_at = ?4)`).bind(email, askedSince(), id, done),
]).then((ran) => changed(ran[1])), () => false);
/** Still not: the same message waits for the administrator again, with one more sentence when there is one. It counts into the day as a new message. @returns {Promise<boolean>} written */
export const reopenRepair = (db, email, id, done, sentence = '') => orOlder(db.prepare(`UPDATE messages SET state = 'new', text = text || ?5, again = again + 1, again_at = json_insert(again_at, '$[#]', ?6), changed_at = ?6
  WHERE id IN (SELECT m.id ${asked('?4')} AND m.id = ?3 AND m.done_at = ?7) AND ${PER_DAY} > ${sentSince('?2', '?1')}`).bind(email, dayAgo(), id, askedSince(), sentence && `\n– ${sentence}`, now(), done).run().then(changed), () => false);

/** How many repairs of an app were confirmed: only numbers. null = nothing was repaired yet, or an older database. */
export async function repairsOf(db, aud) {
  const r = await orOlder(db.prepare(`WITH d AS (SELECT works, done_at FROM messages WHERE aud = ?1 AND kind = 'problem' AND state = 'done' AND done_at IS NOT NULL), f AS (SELECT done, confirmed FROM fixes WHERE aud = ?1)
    SELECT (SELECT COUNT(*) FROM d) + COALESCE((SELECT done FROM f), 0) AS done, (SELECT COUNT(*) FROM d WHERE works = 'yes') + COALESCE((SELECT confirmed FROM f), 0) AS confirmed, (SELECT COUNT(*) FROM d WHERE works = '' AND done_at > ?2) AS open`).bind(aud, askedSince()).first(), () => null);
  return r?.done ? { ...r, silent: r.done - r.confirmed - r.open } : null;
}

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

/** What an app with sensitive data needs before people get in (T192, #1398), in the order of the page. */
export const NEEDS = Object.freeze(['owner', 'copy', 'people']);
export const WHY = Object.freeze({ min: 5, max: 200 });
/** SQL: was the time of the copy `b` within the last COPY_DAYS? NULL = nobody can read it. */
const inTime = () => { const at = Date.now(); return `julianday(b.at) BETWEEN julianday('${new Date(at - COPY_DAYS * 86_400_000).toISOString()}') AND julianday('${new Date(at).toISOString()}')`; };
/** SQL: copies that worked, of the database the app has now. The number of the database is in `mark` of a finished copy (parts/backups.mjs); one made before that was written down is of an unknown database and does not count. */
const COPIES = "FROM databases d JOIN backups b ON b.aud = d.aud AND b.mark = d.id AND b.state = 'ok'";
/** SQL about the app ?1: is it sensitive, and is each of NEEDS missing right now? What an older database cannot tell counts as missing. The page and the change ask the same words. */
async function needsSql(db) {
  const has = new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('links', 'owners', 'databases', 'backups')").all()).results.map((r) => r.name)), copies = has.has('databases') && has.has('backups');
  return {
    has: { owner: has.has('owners'), copy: copies, people: true },
    secret: has.has('links') ? `?1 IN (${SECRET}SELECT aud FROM secret)` : 'EXISTS (SELECT 1 FROM cards WHERE aud = ?1 AND sensitive = 1)', // before connections nobody could borrow such data
    owner: has.has('owners') ? 'NOT EXISTS (SELECT 1 FROM owners WHERE aud = ?1 AND owner IS NOT NULL)' : '1',
    copy: copies ? `(EXISTS (SELECT 1 FROM databases WHERE aud = ?1) AND NOT EXISTS (SELECT 1 ${COPIES} WHERE d.aud = ?1 AND ${inTime()}))` : '1',
    people: 'NOT EXISTS (SELECT 1 FROM grants WHERE aud = ?1)',
  };
}
/** For the page. @returns {Promise<{ secret: boolean, needs: { id: string, state: 'ok'|'bad'|'off', what: string|string[]|null }[] }>} off = not known, which counts as missing; `what` null with ok = the app has no database we know of, so no copy is needed */
export async function startNeeds(db, aud) {
  const sql = await needsSql(db), one = async (text) => await db.prepare(text).bind(aud).first();
  const miss = await one(`SELECT ${sql.secret} AS secret, ${NEEDS.map((n) => `${sql[n]} AS ${n}`).join(', ')}`);
  const owner = sql.has.owner ? (await one('SELECT owner FROM owners WHERE aud = ?1'))?.owner ?? null : null;
  const copy = sql.has.copy ? await one(`SELECT MAX(CASE WHEN ${inTime()} THEN b.at END) AS at, COUNT(CASE WHEN julianday(b.at) IS NULL THEN 1 END) AS unread ${COPIES} WHERE d.aud = ?1`) : { at: null, unread: 0 };
  const base = sql.has.copy && await one('SELECT 1 AS yes FROM databases WHERE aud = ?1');
  const what = { owner, copy: base ? copy.at : null, people: await peopleOf(db, aud) };
  const known = { ...sql.has, copy: sql.has.copy && !(copy.unread && !copy.at) }; // a copy whose time cannot be read is not "none"
  return { secret: miss.secret === 1, needs: NEEDS.map((id) => ({ id, state: miss[id] === 0 ? 'ok' : known[id] ? 'bad' : 'off', what: what[id] })) };
}
/** Starts an app. One with sensitive data only when nothing is missing at the moment of writing, or with a reason (`why`) that was given for everything that is missing (`seen` = what the page showed as missing); of two administrators the first one starts it. Any other app starts as always. @returns {Promise<boolean>} was it written? */
export async function startApp(db, actor, aud, { why = '', seen = [] } = {}) {
  const sql = await needsSql(db), any = `(${NEEDS.map((n) => sql[n]).join(' OR ')})`, said = `(?4 <> '' AND NOT (${NEEDS.map((n, i) => `(${sql[n]} AND ?${i + 5} = 0)`).join(' OR ')}))`;
  const may = `${ACTOR_IS_ADMIN.replace('?', '?2')} AND (NOT ${sql.secret} OR (COALESCE((SELECT state FROM cards WHERE aud = ?1), 'running') <> 'running' AND (NOT ${any} OR ${said})))`;
  const run = (text) => db.prepare(text).bind(aud, actor, now(), why, ...NEEDS.map((n) => Number(seen.includes(n))));
  const done = await db.batch([
    run(`INSERT INTO history (at, actor, action, app) SELECT ?3, ?2, 'start-app', name FROM apps WHERE aud = ?1 AND ${may}`),
    run(`INSERT INTO history (at, actor, action, person, app) SELECT ?3, ?2, 'start-why', ?4, name FROM apps WHERE aud = ?1 AND ${may} AND ${sql.secret} AND ${any}`), // the reason stands where other lines have the person
    run(`INSERT INTO cards (aud, state, updated_at) SELECT aud, 'running', ?3 FROM apps WHERE aud = ?1 AND ${may} ON CONFLICT (aud) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`),
  ]);
  return (done.at(-1).meta?.changes ?? done.at(-1).changes) > 0;
}
/** Running apps with a database and without a copy that counts (as in `needsSql`). */
export const noCopy = async (db) => new Set((await db.prepare(`SELECT d.aud FROM databases d LEFT JOIN cards c ON c.aud = d.aud WHERE COALESCE(c.state, 'running') = 'running' AND d.aud NOT IN (SELECT d.aud ${COPIES} WHERE ${inTime()})`).all()).results.map((r) => r.aud));
