// Data one app lends to another (T103e, #1203): sets of rows, who may read which columns. Used by the page Connections, by the sources and by the apps through the core.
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
export const markReturns = (db, actor, aud) => [db.prepare(`INSERT INTO cards (aud, sensitive, updated_at) SELECT a.aud, 1, ? FROM apps a JOIN marked m ON m.thing = a.aud WHERE a.aud = ? AND ${ADMIN} ON CONFLICT (aud) DO UPDATE SET sensitive = 1`).bind(now(), aud, actor), db.prepare(`DELETE FROM marked WHERE thing = ? AND EXISTS (SELECT 1 FROM cards WHERE aud = ? AND sensitive = 1) AND ${ADMIN}`).bind(aud, aud, actor)];
/** An administrator takes the mark off an app: the note about it goes too, or `office app` that stopped before it deleted the note would put the mark back. The note about an app that is not in the list any more stays: an old page of it says nothing. A database without migration 0013 has no notes. */
export const markGone = async (db, actor, aud) => (await db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'marked'").first() ? [db.prepare(`DELETE FROM marked WHERE thing = ? AND EXISTS (SELECT 1 FROM apps WHERE aud = ?) AND ${ADMIN}`).bind(aud, aud, actor)] : []);
/** The box "sensitive data" of a form. An empty one takes the mark off only when the page showed it full (`was`): a page opened before the mark was made says nothing about it. */
export const unmarked = (f) => (f.get('sensitive') === 'yes' ? { sensitive: true } : f.get('was') === '1' ? { sensitive: false } : {});
export const secretApps = async (db) => new Set((await db.prepare(`${SECRET}SELECT aud FROM secret`).all()).results.map((r) => r.aud));
const SET = "s.id, s.aud, s.source, s.name, s.columns, s.rows, s.at, a.name AS app, f.name AS file, f.what, json_extract(f.place, '$.calendar') IS NOT NULL AS calendar, f.checked_at, f.keys, f.state AS file_state, COALESCE(f.sensitive, s.aud IN (SELECT aud FROM secret)) AS sensitive";
const FROM = 'sets s LEFT JOIN apps a ON a.aud = s.aud LEFT JOIN sources f ON f.id = s.source';
const setOf = (r) => ({ ...r, columns: json(r.columns), sensitive: r.sensitive === 1, title: r.source ? r.file : `${r.app}: ${r.name}` });
export const allSets = async (db) => (await db.prepare(`${SECRET}SELECT ${SET} FROM ${FROM} ORDER BY COALESCE(a.name, ''), s.name`).all()).results.map(setOf);
const linksOf = (db, { state, aud, set } = {}) => db.prepare(`${SECRET}SELECT l.id, l.aud, l.set_id, l.columns AS allowed, l.why, l.from_ai, l.moved, l.state, l.at AS asked_at, r.name AS reader, ${SET.replace('s.id, s.aud,', 's.aud AS owner,')} FROM links l JOIN apps r ON r.aud = l.aud JOIN ${FROM.replace('sets s ', 'sets s ON s.id = l.set_id ')}
  WHERE (? IS NULL OR l.state = ?) AND (? IS NULL OR l.aud = ?) AND (? IS NULL OR l.set_id = ?) ORDER BY r.name, l.id`).bind(state ?? null, state ?? null, aud ?? null, aud ?? null, set ?? null, set ?? null);
const linkOf = (r) => ({ ...setOf(r), allowed: json(r.allowed) });
export const allLinks = async (db, filter) => (await linksOf(db, filter).all()).results.map(linkOf);

const WANTED = "EXISTS (SELECT 1 FROM links WHERE set_id = ? AND state = 'allowed')";
/** Writes the names of the columns and the rows of a set at once: a reader sees either the old table or the new one, never the names of one and the rows of the other. Without anybody who may read them only the names are kept. @returns {Promise<{ id: number, wanted: boolean }>} */
export async function putSet(db, { aud = null, source = null, name, columns, rows, still = null }) {
  const own = aud === null ? ['source = ?', [source]] : ['aud = ? AND name = ?', [aud, name]], find = () => db.prepare(`SELECT id FROM sets WHERE ${own[0]}`).bind(...own[1]).first(), at = now(), cols = JSON.stringify(columns);
  if (!await find()) await db.prepare(`INSERT INTO sets (${aud === null ? 'source' : 'aud'}, name, columns, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`).bind(aud ?? source, name, cols, at).run();
  const { id } = await find(), wanted = (await db.prepare(`SELECT ${WANTED} AS yes`).bind(id).first()).yes === 1, parts = [];
  if (wanted && rows) {
    let part = [], size = 0;
    for (const r of rows) { const text = JSON.stringify(r); if (size + text.length > PART && part.length) { parts.push(`[${part.join(',')}]`); part = []; size = 0; } part.push(text); size += text.length; }
    parts.push(`[${part.join(',')}]`);
  }
  // `still` = the thing and the columns an administrator had confirmed when the reading began; when they are others by now, nothing of the old reading is written
  const [same, by] = still ? [' AND EXISTS (SELECT 1 FROM sources WHERE id = ? AND place = ? AND names = ? AND keys = ? AND top = ?)', [source, still.place, still.names, still.keys, still.top]] : ['', []];
  await db.batch([
    db.prepare(`UPDATE sets SET name = ?, columns = ?, at = ? WHERE id = ?${same}`).bind(name, cols, at, id, ...by),
    db.prepare(`DELETE FROM set_rows WHERE set_id = ?${same}`).bind(id, ...by),
    ...parts.map((p, i) => db.prepare(`INSERT INTO set_rows (set_id, part, json) SELECT ?, ?, ? WHERE ${WANTED}${same}`).bind(id, i, p, id, ...by)), // asked again: somebody may have stopped the connection a moment ago
    db.prepare(`UPDATE sets SET rows = CASE WHEN ${WANTED} THEN ? END WHERE id = ?${same}`).bind(id, parts.length ? rows.length : null, id, ...by),
  ]);
  return { id, wanted };
}
/** Nobody gets the data of a set any more; the permissions stay for the time it works again. */
export const emptySet = (db, source) => db.batch([db.prepare('DELETE FROM set_rows WHERE set_id = (SELECT id FROM sets WHERE source = ?)').bind(source), db.prepare('UPDATE sets SET rows = NULL WHERE source = ?').bind(source)]);

export const linkOn = async (db, aud, title) => (await allLinks(db, { aud })).find((l) => l.title.toLowerCase() === String(title).toLowerCase() || String(l.set_id) === String(title));
/** What `aud` may read of a set right now: the allowed columns only. */
export async function readSet(db, aud, title) {
  const found = await linkOn(db, aud, title);
  if (!found) return { error: 'not-allowed' };
  // The permission, the names and the rows in one reading, so that they belong together.
  const [links, parts] = await db.batch([linksOf(db, { aud, set: found.set_id }), db.prepare('SELECT json FROM set_rows WHERE set_id = ? ORDER BY part').bind(found.set_id)]), link = links.results[0] && linkOf(links.results[0]);
  if (link?.state !== 'allowed') return { error: link?.state === 'asked' ? 'waiting' : 'not-allowed' };
  if (link.file_state === 'lost' || link.file_state === 'broken') return { error: link.file_state };
  if (link.rows === null) return { error: 'empty' };
  const at = link.allowed.map((c) => [link.columns.findIndex((x) => x.toLowerCase() === c.toLowerCase()), c]).filter(([i]) => i >= 0);
  return { name: link.title, columns: at.map(([, c]) => c), rows: parts.results.flatMap((r) => json(r.json)).map((r) => at.map(([i]) => r[i] ?? null)), at: link.checked_at ?? link.at }; // a file that has not changed since is as fresh as our last look at it
}

/** An app (or the AI of the office) asks; an administrator answers. What was refused is not asked again. @returns {Promise<string>} the state of the connection */
export async function askLink(db, { aud, set, columns, why, ai = false }) {
  await db.prepare("INSERT INTO links (aud, set_id, columns, why, from_ai, state, at, actor) VALUES (?, ?, ?, ?, ?, 'asked', ?, ?) ON CONFLICT (aud, set_id) DO UPDATE SET columns = excluded.columns, why = excluded.why, at = excluded.at WHERE links.state = 'asked'")
    .bind(aud, set, JSON.stringify(columns), why, Number(ai), now(), ai ? 'ai' : 'app').run();
  return (await db.prepare('SELECT state FROM links WHERE aud = ? AND set_id = ?').bind(aud, set).first()).state;
}

/** The decision of an administrator. Taking a permission back deletes the copy at once when nobody else reads it. `seen` = what the names of the columns meant on the page: when they mean something else by the time of writing, nothing is allowed. @returns {Promise<boolean>} was it written? */
export async function decide(db, actor, { aud, set, columns, state, seen = null }) {
  const at = now(), same = "(? IS NULL OR COALESCE((SELECT f.keys FROM sets s JOIN sources f ON f.id = s.source WHERE s.id = ?), '') = ?)", by = [seen, set, seen];
  await db.batch([
    keepSecret(db, actor),
    db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, ?, name FROM apps WHERE aud = ? AND ${ADMIN} AND ${same}`).bind(at, actor, state === 'allowed' ? 'link-allow' : 'link-stop', aud, actor, ...by),
    db.prepare(`INSERT INTO links (aud, set_id, columns, state, at, actor) SELECT ?, ?, ?, ?, ?, ? WHERE ${ADMIN} AND ${same} ON CONFLICT (aud, set_id) DO UPDATE SET columns = excluded.columns, state = excluded.state, at = excluded.at, actor = excluded.actor, moved = 0`).bind(aud, set, JSON.stringify(columns), state, at, actor, actor, ...by),
    keepSecret(db, actor),
    db.prepare("DELETE FROM set_rows WHERE set_id = ?1 AND NOT EXISTS (SELECT 1 FROM links WHERE set_id = ?1 AND state = 'allowed')").bind(set),
    db.prepare("UPDATE sets SET rows = NULL WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM links WHERE set_id = ?1 AND state = 'allowed')").bind(set),
    db.prepare("UPDATE sources SET mark = '' WHERE id = (SELECT source FROM sets WHERE id = ?)").bind(set), // read again at the next round
  ]);
  return Boolean(await db.prepare('SELECT 1 AS yes FROM links WHERE aud = ? AND set_id = ? AND state = ? AND columns = ? AND at = ? AND actor = ?').bind(aud, set, state, JSON.stringify(columns), at, actor).first());
}
