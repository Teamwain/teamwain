// Data one app lends to another (T103e, #1203): sets of rows, who may read which columns. Used by the page Connections, by the sources and by the apps through the core.
import { cleanEmail } from '../access-jwt.mjs';
import { isStrange, shapeAfter, shapeBefore } from './shape.mjs';
import { LIMITS, tidy } from './tabular.mjs';

const now = () => new Date().toISOString(), PART = 400_000;
export const ADMIN = "EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')";
const json = (s) => JSON.parse(s);

export const nameOk = (v) => typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u.test(v);
/** Names of columns as an app or a file gives them. null = they cannot be used. */
export function columnsOk(list) {
  if (!Array.isArray(list) || !list.length || list.length > LIMITS.columns) return null;
  const out = list.map((c) => (typeof c === 'string' ? tidy(c) : ''));
  return out.every((c) => c && c.length <= LIMITS.name) && new Set(out.map((c) => c.toLowerCase())).size === out.length ? out : null;
}

/** Apps with sensitive data: those an administrator marked, and every app that may read sensitive data of another one or of a file, however long the way is. What such an app offers is sensitive too, or a copy would get to everybody under another name. */
export const SECRET = `WITH RECURSIVE secret (aud) AS (
  SELECT aud FROM cards WHERE sensitive = 1
  UNION SELECT l.aud FROM links l JOIN sets s ON s.id = l.set_id JOIN sources f ON f.id = s.source WHERE l.state = 'allowed' AND f.sensitive = 1
  UNION SELECT l.aud FROM secret x JOIN sets s ON s.aud = x.aud JOIN links l ON l.set_id = s.id AND l.state = 'allowed') `;
/** The mark for good. An app that may read sensitive data has a copy of them from then on: stopping the connection, removing the file or the app they came from takes no copy back. Only an administrator takes the mark off, on the page of the app. It stands behind what gives a permission and in front of what ends one or takes a mark off. */
export const keepSecret = (db, actor) => db.prepare(`${SECRET}INSERT INTO cards (aud, sensitive, updated_at) SELECT aud, 1, ? FROM secret WHERE ${ADMIN} ON CONFLICT (aud) DO UPDATE SET sensitive = 1, updated_at = excluded.updated_at WHERE cards.sensitive = 0`).bind(now(), actor);
/** Only an Excel file has sheets. Elsewhere that field is a name somebody typed: it does not say which part of the thing is meant. The same is in `keepMarks` for the database. */
export const hasSheets = ({ what, name }) => what === 'table' && !/\.csv(?: \(\d+\))?$/i.test(name);
/** The mark of files that are about to be removed (T106): `where` = which of them. Connected again they come back with it. */
export const keepMarks = (db, actor, where, ...values) => db.prepare(`INSERT INTO marked (thing, sheet, at) SELECT kind || ' ' || place, CASE WHEN what <> 'table' OR name LIKE '%.csv' OR name LIKE '%.csv (%)' THEN '' ELSE sheet END, ? FROM sources WHERE sensitive = 1 AND ${where} AND ${ADMIN} ON CONFLICT DO NOTHING`).bind(now(), ...values, actor);
/** The same for an app: written down before it is removed, given back when it is added again under its number. */
export const markLeaves = (db, actor, aud) => db.prepare(`INSERT INTO marked (thing, at) SELECT aud, ? FROM cards WHERE aud = ? AND sensitive = 1 AND ${ADMIN} ON CONFLICT DO NOTHING`).bind(now(), aud, actor);
/** It waits to be started like any other new app with sensitive data (T192, #1398); a card that is there already keeps its state. */
export const markReturns = (db, actor, aud) => [db.prepare(`INSERT INTO cards (aud, sensitive, state, updated_at) SELECT a.aud, 1, 'waiting', ? FROM apps a JOIN marked m ON m.thing = a.aud WHERE a.aud = ? AND ${ADMIN} ON CONFLICT (aud) DO UPDATE SET sensitive = 1`).bind(now(), aud, actor), db.prepare(`DELETE FROM marked WHERE thing = ? AND EXISTS (SELECT 1 FROM cards WHERE aud = ? AND sensitive = 1) AND ${ADMIN}`).bind(aud, aud, actor)];
/** Its own line in the history when the mark really goes off: without it an app could be started as one without sensitive data and marked again, and nobody would see it (T192, #1398). Stands behind `keepSecret` and in front of the change of the card. */
export const markOff = (db, actor, aud) => db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'mark-off', a.name FROM apps a JOIN cards c ON c.aud = a.aud WHERE a.aud = ? AND c.sensitive = 1 AND ${ADMIN}`).bind(now(), actor, aud, actor);
/** An administrator takes the mark off an app: the note about it goes too, or `office app` that stopped before it deleted the note would put the mark back. The note about an app that is not in the list any more stays: an old page of it says nothing. A database without migration 0013 has no notes. */
export const markGone = async (db, actor, aud) => (await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'marked'").first() ? [db.prepare(`DELETE FROM marked WHERE thing = ? AND EXISTS (SELECT 1 FROM apps WHERE aud = ?) AND ${ADMIN}`).bind(aud, aud, actor)] : []);
/** The box "sensitive data" of a form. An empty one takes the mark off only when the page showed it full (`was`): a page opened before the mark was made says nothing about it. */
export const unmarked = (f) => (f.get('sensitive') === 'yes' ? { sensitive: true } : f.get('was') === '1' ? { sensitive: false } : {});
export const secretApps = async (db) => new Set((await db.prepare(`${SECRET}SELECT aud FROM secret`).all()).results.map((r) => r.aud));
const SET = "s.id, s.aud, s.source, s.name, s.columns, s.rows, s.at, a.name AS app, f.name AS file, f.what, json_extract(f.place, '$.calendar') IS NOT NULL AS calendar, f.checked_at, f.keys, f.top, f.state AS file_state, COALESCE(f.sensitive, s.aud IN (SELECT aud FROM secret)) AS sensitive";
const FROM = 'sets s LEFT JOIN apps a ON a.aud = s.aud LEFT JOIN sources f ON f.id = s.source';
const setOf = (r) => ({ ...r, columns: json(r.columns), sensitive: r.sensitive === 1, title: r.source ? r.file : `${r.app}: ${r.name}` });
export const allSets = async (db) => (await db.prepare(`${SECRET}SELECT ${SET} FROM ${FROM} ORDER BY COALESCE(a.name, ''), s.name`).all()).results.map(setOf);
/** Does the database know whose a row is (T189, #1395)? false = it is older than migration 0019 and every connection works as before. When the table is gone although it was made, nobody may take it for an older one: it throws, and no app gets anything. */
export async function ownReady(db) {
  const has = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('link_all', 'd1_migrations')").all()).results.map((r) => r.name);
  if (has.includes('link_all')) return true;
  if (has.includes('d1_migrations') && await db.prepare("SELECT 1 AS yes FROM d1_migrations WHERE name = '0019_own_rows.sql'").first()) throw new Error('own-rows');
  return false;
}
/** `seers` = who gets every row; null = an older database, there is nothing to choose. */
const OWN = "l.own, (SELECT json_group_array(email) FROM (SELECT email FROM link_all WHERE link_id = l.id ORDER BY email)) AS seers, s.twice", NO_OWN = "'' AS own, NULL AS seers, '[]' AS twice";
const linksOf = (db, { state, aud, set } = {}, ready = false) => db.prepare(`${SECRET}SELECT ${ready ? OWN : NO_OWN}, l.id, l.aud, l.set_id, l.columns AS allowed, l.why, l.from_ai, l.moved, l.state, l.at AS asked_at, r.name AS reader, ${SET.replace('s.id, s.aud,', 's.aud AS owner,')} FROM links l JOIN apps r ON r.aud = l.aud JOIN ${FROM.replace('sets s ', 'sets s ON s.id = l.set_id ')}
  WHERE (? IS NULL OR l.state = ?) AND (? IS NULL OR l.aud = ?) AND (? IS NULL OR l.set_id = ?) ORDER BY r.name, l.id`).bind(state ?? null, state ?? null, aud ?? null, aud ?? null, set ?? null, set ?? null);
const linkOf = (r) => ({ ...setOf(r), allowed: json(r.allowed), seers: r.seers === null ? null : json(r.seers), twice: r.twice === null ? null : json(r.twice) });
export const allLinks = async (db, filter, ready) => (await linksOf(db, filter, ready ?? await ownReady(db)).all()).results.map(linkOf);
/** Instead of the number of a source in the notice `source-lost`: not the source is lost, only the column that says whose a row is. */
export const ROWS = 'rows';
const placeOf = (columns, name) => columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
/** In a file without names of columns a letter is only a place: a column put in front of it would quietly give the rows to other people. */
export const byLetter = (link) => link.top !== null && link.top < 0;
/** Does a column of that name stand in the file twice? A second "Email" put in from the left would give the rows to other people without a word. */
export const isTwice = (link, name) => placeOf(link.twice ?? [], name) >= 0;
/** Where the column with the e-mail stands; -1 = it is gone, it is there twice or it is no name, and nobody gets a row. */
export const ownAt = (link) => (byLetter(link) || isTwice(link, link.own) ? -1 : placeOf(link.columns, link.own));
/** How many rows of such a connection nobody gets as their own: there is no e-mail in them, or it is of somebody who may not enter the app (a slip of the hand, a former colleague); null = nothing is read yet. */
export async function strayRows(db, link) {
  const i = ownAt(link);
  if (!link.own || i < 0 || link.rows === null) return null;
  const [rows, people] = await db.batch([db.prepare('SELECT json FROM set_rows WHERE set_id = ?').bind(link.set_id), db.prepare('SELECT email FROM grants WHERE aud = ?').bind(link.aud)]), may = new Set(people.results.map((p) => p.email));
  return rows.results.reduce((n, r) => n + json(r.json).filter((x) => !may.has(cleanEmail(x[i]))).length, 0);
}

/** The rows the way they are stored: each part is one question to the database, so a round of the core asks here what a table will cost (sources.mjs). */
export function partsOf(rows) {
  const parts = []; let part = [], size = 0;
  for (const r of rows) { const text = JSON.stringify(r); if (size + text.length > PART && part.length) { parts.push(`[${part.join(',')}]`); part = []; size = 0; } part.push(text); size += text.length; }
  return [...parts, `[${part.join(',')}]`];
}
const WANTED = "EXISTS (SELECT 1 FROM links WHERE set_id = ? AND state = 'allowed')";
/** Writes the names of the columns and the rows of a set at once: a reader sees either the old table or the new one, never the names of one and the rows of the other. Without anybody who may read them only the names are kept. @returns {Promise<{ id: number, wanted: boolean }>} */
export async function putSet(db, { aud = null, source = null, name, columns, rows, twice = aud === null && !rows ? null : [], still = null }) { // an app cannot offer two columns of one name (`columnsOk`), of a file it is known only from its rows; `still.chosen` = no round but an administrator who has just confirmed these columns
  const own = aud === null ? ['source = ?', [source]] : ['aud = ? AND name = ?', [aud, name]], find = () => db.prepare(`SELECT id FROM sets WHERE ${own[0]}`).bind(...own[1]).first(), at = now(), cols = JSON.stringify(columns);
  if (!await find()) await db.prepare(`INSERT INTO sets (${aud === null ? 'source' : 'aud'}, name, columns, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`).bind(aud ?? source, name, cols, at).run();
  const { id } = await find(), wanted = (await db.prepare(`SELECT ${WANTED} AS yes`).bind(id).first()).yes === 1, parts = wanted && rows ? partsOf(rows) : [];
  // The column that says whose a row is has just gone: its readers get nothing (`readSet`) and an administrator hears it once. A round (`still`) always brings the confirmed columns, so it need not ask.
  const ready = await ownReady(db), whose = !wanted || !ready ? [] : (await db.prepare("SELECT l.aud, l.own, s.columns, s.twice FROM links l JOIN sets s ON s.id = l.set_id WHERE l.set_id = ? AND l.state = 'allowed' AND l.own <> ''").bind(id).all()).results;
  const gone = still && !still.chosen ? [] : whose.filter((l) => placeOf(json(l.columns), l.own) >= 0 && placeOf(columns, l.own) < 0), doubled = whose.filter((l) => placeOf(twice ?? [], l.own) >= 0 && placeOf(json(l.twice ?? '[]'), l.own) < 0);
  // `still` = the thing and the columns an administrator had confirmed when the reading began; when they are others by now, nothing of the old reading is written
  const [same, by] = still ? [' AND EXISTS (SELECT 1 FROM sources WHERE id = ? AND place = ? AND names = ? AND keys = ? AND top = ?)', [source, still.place, still.names, still.keys, still.top]] : ['', []];
  const before = await shapeBefore(db, id, parts, still);
  await db.batch([
    ...[...gone.map((l) => [l.aud, { name, id: ROWS }]), ...doubled.map((l) => [l.aud, { name, id: ROWS, twice: l.own }])].map(([reader, facts]) => db.prepare(`INSERT INTO notices (at, aud, kind, facts, urgent) SELECT ?, ?, 'source-lost', ?, 1 WHERE NOT EXISTS (SELECT 1 FROM notices WHERE aud = ? AND kind = 'source-lost' AND facts = ? AND seen_at IS NULL)${same}`).bind(at, reader, JSON.stringify(facts), reader, JSON.stringify(facts), ...by)),
    ...(ready ? [db.prepare(`UPDATE sets SET twice = ? WHERE id = ?${same}`).bind(twice && JSON.stringify(twice), id, ...by)] : []),
    db.prepare(`UPDATE sets SET name = ?, columns = ?, at = ? WHERE id = ?${same}`).bind(name, cols, at, id, ...by),
    db.prepare(`DELETE FROM set_rows WHERE set_id = ?${same}`).bind(id, ...by),
    ...parts.map((p, i) => db.prepare(`INSERT INTO set_rows (set_id, part, json) SELECT ?, ?, ? WHERE ${WANTED}${same}`).bind(id, i, p, id, ...by)), // asked again: somebody may have stopped the connection a moment ago
    db.prepare(`UPDATE sets SET rows = CASE WHEN ${WANTED} THEN ? END WHERE id = ?${same}`).bind(id, parts.length ? rows.length : null, id, ...by),
  ]);
  await shapeAfter(db, before, { id, aud, source, what: still?.what, name, columns, rows, at, still: [same, by] });
  return { id, wanted };
}
/** Nobody gets the data of a set any more; the permissions stay for the time it works again. */
export const emptySet = (db, source) => db.batch([db.prepare('DELETE FROM set_rows WHERE set_id = (SELECT id FROM sets WHERE source = ?)').bind(source), db.prepare('UPDATE sets SET rows = NULL WHERE source = ?').bind(source)]);

export const linkOn = async (db, aud, title, ready) => (await allLinks(db, { aud }, ready)).find((l) => l.title.toLowerCase() === String(title).toLowerCase() || String(l.set_id) === String(title));
/** What `aud` may read of a set right now: the allowed columns only, and where everybody sees only their own, only the rows of the person `who` answers with. `who` = the e-mail from a sign-in somebody else than the app has checked (core.mjs); null = no row, and it is said, so that an empty table never means "you did not say who is asking". `strange: true` = the table suddenly looks wrong (shape.mjs); the data are given out all the same. */
export async function readSet(db, aud, title, who = async () => null) {
  const ready = await ownReady(db), found = await linkOn(db, aud, title, ready);
  if (!found) return { error: 'not-allowed' };
  // The permission, the names and the rows in one reading, so that they belong together.
  const [links, parts] = await db.batch([linksOf(db, { aud, set: found.set_id }, ready), db.prepare('SELECT json FROM set_rows WHERE set_id = ? ORDER BY part').bind(found.set_id)]), link = links.results[0] && linkOf(links.results[0]);
  if (link?.state !== 'allowed') return { error: link?.state === 'asked' ? 'waiting' : 'not-allowed' };
  if (link.file_state === 'lost' || link.file_state === 'broken') return { error: link.file_state };
  let mine = null;
  if (link.own) {
    const i = ownAt(link);
    if (i < 0) return { error: 'broken' };
    if (link.twice === null && link.owner === null) return { error: 'empty' }; // read before we looked for a second column of that name: the next round reads it again
    const email = await who();
    if (!email) return { error: 'sign-in' };
    if (!link.seers.includes(email)) mine = (r) => typeof r[i] === 'string' && r[i].length >= email.length && cleanEmail(r[i]) === email; // the length only saves time with a long table
  }
  if (link.rows === null) return { error: 'empty' };
  const at = link.allowed.map((c) => [link.columns.findIndex((x) => x.toLowerCase() === c.toLowerCase()), c]).filter(([i]) => i >= 0);
  return { name: link.title, columns: at.map(([, c]) => c), rows: parts.results.flatMap((r) => (mine ? json(r.json).filter(mine) : json(r.json))).map((r) => at.map(([i]) => r[i] ?? null)), at: link.checked_at ?? link.at, ...(await isStrange(db, link.set_id) ? { strange: true } : {}) }; // a file that has not changed since is as fresh as our last look at it
}

/** An app (or the AI of the office) asks; an administrator answers. What was refused is not asked again. @returns {Promise<string>} the state of the connection */
export async function askLink(db, { aud, set, columns, why, ai = false }) {
  await db.prepare("INSERT INTO links (aud, set_id, columns, why, from_ai, state, at, actor) VALUES (?, ?, ?, ?, ?, 'asked', ?, ?) ON CONFLICT (aud, set_id) DO UPDATE SET columns = excluded.columns, why = excluded.why, at = excluded.at WHERE links.state = 'asked'")
    .bind(aud, set, JSON.stringify(columns), why, Number(ai), now(), ai ? 'ai' : 'app').run();
  return (await db.prepare('SELECT state FROM links WHERE aud = ? AND set_id = ?').bind(aud, set).first()).state;
}

/** Writes whose rows a connection gives to whom, only while `when` still holds. */
const rowsSet = (db, actor, { aud, set, own, seers }, at, when, values) => [
  db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'link-rows', name FROM apps WHERE aud = ? AND ${ADMIN} AND ${when}`).bind(at, actor, aud, actor, ...values),
  db.prepare(`DELETE FROM link_all WHERE link_id = (SELECT id FROM links WHERE aud = ? AND set_id = ?) AND ${ADMIN} AND ${when}`).bind(aud, set, actor, ...values),
  db.prepare(`INSERT INTO link_all (link_id, email) SELECT l.id, p.email FROM links l, people p WHERE l.aud = ? AND l.set_id = ? AND p.email IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM grants g WHERE g.aud = l.aud AND g.email = p.email) AND ${ADMIN} AND ${when}`).bind(aud, set, JSON.stringify(seers), actor, ...values),
  db.prepare(`UPDATE links SET own = ? WHERE aud = ? AND set_id = ? AND ${ADMIN} AND ${when}`).bind(own, aud, set, actor, ...values),
  db.prepare("UPDATE sources SET mark = '' WHERE id = (SELECT source FROM sets WHERE id = ? AND twice IS NULL)").bind(set), // read before we looked for a second column of one name: a file that has not changed would never be read again
];
const SAME_KEYS = "(? IS NULL OR COALESCE((SELECT f.keys FROM sets s JOIN sources f ON f.id = s.source WHERE s.id = ?), '') = ?)";
/** Stops the whole change when the rows are given to others by now than the page showed: text that is no JSON is an error, and an error takes back everything in the batch. `was` = `{ own, seers }`. */
const asShown = (db, aud, set, was) => db.prepare(`SELECT json(CASE WHEN EXISTS (SELECT 1 FROM links l WHERE l.aud = ? AND l.set_id = ? AND l.own = ? AND (SELECT json_group_array(email) FROM (SELECT email FROM link_all WHERE link_id = l.id ORDER BY email)) = ?) THEN '1' ELSE 'changed' END) AS ok`).bind(aud, set, was.own, JSON.stringify(was.seers));
/** @returns {Promise<boolean>} false = somebody was faster and nothing is written */
export const batchAsShown = async (db, list) => { try { await db.batch(list); return true; } catch (e) { if (/malformed JSON/i.test(String(e?.message))) return false; throw e; } };
/** Another choice for a connection that is already allowed. `was` = what the page showed, `seen` as in `decide`. @returns {Promise<boolean>} was it written? */
export async function changeRows(db, actor, { aud, set, own, seers, was, seen }) {
  if (!await batchAsShown(db, [asShown(db, aud, set, was), ...rowsSet(db, actor, { aud, set, own, seers }, now(), SAME_KEYS, [seen, set, seen])])) return false;
  const [link] = await allLinks(db, { aud, set });
  return link?.own === own && JSON.stringify(link.seers) === JSON.stringify(seers);
}

/** The decision of an administrator. Taking a permission back deletes the copy at once when nobody else reads it. `seen` = what the names of the columns meant on the page: when they mean something else by the time of writing, nothing is allowed; the same for `was` = who got which rows. `rows` = `{ own, seers }` when the administrator chose that too, otherwise it stays. @returns {Promise<boolean>} was it written? */
export async function decide(db, actor, { aud, set, columns, state, seen = null, was = null, rows = null }) {
  const at = now(), same = SAME_KEYS, by = [seen, set, seen];
  const written = await batchAsShown(db, [
    keepSecret(db, actor),
    ...(was ? [asShown(db, aud, set, was)] : []),
    db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, ?, name FROM apps WHERE aud = ? AND ${ADMIN} AND ${same}`).bind(at, actor, state === 'allowed' ? 'link-allow' : 'link-stop', aud, actor, ...by),
    db.prepare(`INSERT INTO links (aud, set_id, columns, state, at, actor) SELECT ?, ?, ?, ?, ?, ? WHERE ${ADMIN} AND ${same} ON CONFLICT (aud, set_id) DO UPDATE SET columns = excluded.columns, state = excluded.state, at = excluded.at, actor = excluded.actor, moved = 0`).bind(aud, set, JSON.stringify(columns), state, at, actor, actor, ...by),
    keepSecret(db, actor),
    ...(rows ? rowsSet(db, actor, { aud, set, ...rows }, at, same, by) : []),
    db.prepare("DELETE FROM set_rows WHERE set_id = ?1 AND NOT EXISTS (SELECT 1 FROM links WHERE set_id = ?1 AND state = 'allowed')").bind(set),
    db.prepare("UPDATE sets SET rows = NULL WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM links WHERE set_id = ?1 AND state = 'allowed')").bind(set),
    db.prepare("UPDATE sources SET mark = '' WHERE id = (SELECT source FROM sets WHERE id = ?)").bind(set), // read again at the next round
  ]);
  if (!written || !await db.prepare('SELECT 1 AS yes FROM links WHERE aud = ? AND set_id = ? AND state = ? AND columns = ? AND at = ? AND actor = ?').bind(aud, set, state, JSON.stringify(columns), at, actor).first()) return false;
  return !rows || JSON.stringify((await allLinks(db, { aud, set }))[0]?.seers) === JSON.stringify(rows.seers); // somebody chosen to see everything lost the access to the app at that moment: the page says that it has changed
}
