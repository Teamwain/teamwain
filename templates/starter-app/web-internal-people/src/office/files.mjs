// Files of the library in the database (T103d, #1203). A file is cut into pieces; it is in use only after the last piece is there, so a broken upload never replaces a good version.
const PIECE = 1_000_000;
export const FILE_MAX = 8 * 1024 * 1024;
const hex = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const now = () => new Date().toISOString();
const ADMIN = "EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')";

/** Adds a version of `name` on `shelf` and puts it to use. The older ones stay. @returns {Promise<number>} id of the item */
export async function addFile(db, actor, { shelf, kind, name, file, bytes, blanks }) {
  const at = now();
  await db.prepare(`INSERT INTO library (shelf, kind, name, main, at, actor) SELECT ?, ?, ?, NOT EXISTS (SELECT 1 FROM library WHERE shelf = ? AND kind = ? AND main = 1), ?, ? WHERE ${ADMIN} ON CONFLICT (shelf, name) DO NOTHING`).bind(shelf, kind, name, shelf, kind, at, actor, actor).run();
  const item = await db.prepare('SELECT id, kind FROM library WHERE shelf = ? AND name = ?').bind(shelf, name).first();
  if (!item || item.kind !== kind) throw Object.assign(new Error('kind'), { name: 'OtherKind' });
  await db.prepare(`INSERT INTO library_files (item, version, file, size, sha256, blanks, at, actor) SELECT ?, COALESCE((SELECT MAX(version) FROM library_files WHERE item = ?), 0) + 1, ?, ?, ?, ?, ?, ? WHERE ${ADMIN}`)
    .bind(item.id, item.id, file, bytes.length, await hex(bytes), JSON.stringify(blanks), at, actor, actor).run();
  const { id } = await db.prepare('SELECT id FROM library_files WHERE item = ? AND actor = ? AND whole = 0 ORDER BY id DESC LIMIT 1').bind(item.id, actor).first();
  for (let i = 0; i * PIECE < bytes.length; i += 1) await db.prepare('INSERT INTO library_bytes (file, part, bytes) VALUES (?, ?, ?)').bind(id, i, bytes.slice(i * PIECE, (i + 1) * PIECE)).run();
  await db.batch([
    db.prepare('UPDATE library_files SET whole = 1 WHERE id = ?').bind(id),
    db.prepare(`UPDATE library SET current = ? WHERE id = ? AND ${ADMIN}`).bind(id, item.id, actor),
    db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'library' WHERE ${ADMIN}`).bind(at, actor, actor),
  ]);
  return item.id;
}

/** @returns {Promise<{ name: string, kind: string, version: number, file: string, bytes: Uint8Array }|null>} what is written is checked again: a damaged file is not given out */
export async function readFile(db, id) {
  const row = await db.prepare('SELECT f.*, l.name, l.kind FROM library_files f JOIN library l ON l.id = f.item WHERE f.id = ? AND f.whole = 1').bind(id).first();
  return row && joined(row, (await db.prepare('SELECT bytes FROM library_bytes WHERE file = ? ORDER BY part').bind(id).all()).results);
}
/** More files in one reading; a damaged or a missing one is null and stops nothing. */
export async function readFiles(db, ids) {
  const got = await db.batch(ids.flatMap((id) => [db.prepare('SELECT f.*, l.name, l.kind FROM library_files f JOIN library l ON l.id = f.item WHERE f.id = ? AND f.whole = 1').bind(id), db.prepare('SELECT bytes FROM library_bytes WHERE file = ? ORDER BY part').bind(id)]));
  return Promise.all(ids.map((_, i) => { const [row] = got[2 * i].results; return row ? joined(row, got[2 * i + 1].results).catch(() => null) : null; }));
}
async function joined(row, results) {
  const bytes = new Uint8Array(row.size);
  let at = 0;
  for (const { bytes: b } of results) { const part = new Uint8Array(b); if (at + part.length <= row.size) bytes.set(part, at); at += part.length; }
  if (at !== row.size || await hex(bytes) !== row.sha256) throw Object.assign(new Error('damaged'), { name: 'DamagedFile' });
  return { name: row.name, kind: row.kind, version: row.version, file: row.file, blanks: JSON.parse(row.blanks), bytes };
}

/**
 * Rules from repairs (T173, #1375): one file of the shelf "knowledge", one sentence = one line `- day · app · sentence`. Only an administrator writes them, by hand; every change is a new version.
 * The name is the same in every language, because apps ask for the file by it. `many` = time to go through them, `versions` = how far back a deleted sentence is looked for.
 */
export const RULES = Object.freeze({ name: 'Pravidla z oprav', file: 'pravidla-z-oprav.md', most: 50, many: 40, long: 200, app: 40, versions: 60 });
const TRIES = 5, LINE = /^- (\d{4}-\d\d-\d\d) · ([^·]*) · (.+)$/;
const day = (ms) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Prague' }).format(new Date(ms));
/** One plain line, whatever was written: no end of a line, nothing nobody sees, no tag. "< 5 %" stays. */
export const ruleText = (value) => String(value ?? '').toWellFormed().normalize('NFC').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').replace(/<(?=[a-z/!?])/gi, '‹').trim();
export const ruleLine = (r) => `- ${r.day} · ${r.app} · ${r.text}`;
const rulesIn = (bytes) => new TextDecoder().decode(bytes).split('\n').map((l) => LINE.exec(l)).filter(Boolean).map(([, d, app, text]) => ({ day: d, app, text }));

/** @returns {Promise<{ id: number|null, rules: { day: string, app: string, text: string }[] }>} the sentences that hold now, the oldest first; `id` = the version they are from */
export async function readRules(db) {
  const row = await db.prepare("SELECT l.current AS id, f.file FROM library l LEFT JOIN library_files f ON f.id = l.current WHERE l.shelf = 'knowledge' AND l.name = ?").bind(RULES.name).first();
  if (!row?.id) return { id: null, rules: [] };
  if (row.file !== RULES.file) throw Object.assign(new Error('kind'), { name: 'OtherKind' }); // a file somebody uploaded under this name before there were any rules
  return { id: row.id, rules: rulesIn((await readFile(db, row.id)).bytes) };
}

/** `change(rules)` = the new list, or anything else = nothing is written and it is the answer. The whole version is one transaction that holds only while the rules still are what `change` saw; otherwise it is asked again, so of two sentences sent at once none is lost. */
async function changeRules(db, actor, action, change) {
  for (let n = 0; n < TRIES; n += 1) {
    const was = await readRules(db).catch((e) => { if (e.name === 'DamagedFile') return null; throw e; });
    if (!was) return 'ruleBroken'; // trying again never helps: an older version or a new file does
    const next = change(was.rules);
    if (!Array.isArray(next)) return next;
    const bytes = new TextEncoder().encode(next.map((r) => `${ruleLine(r)}\n`).join('')), at = now(), sum = await hex(bytes);
    const same = `l.shelf = 'knowledge' AND l.name = ? AND l.current IS ? AND ${ADMIN}`, by = [RULES.name, was.id, actor];
    const made = `SELECT MAX(f.id) FROM library_files f JOIN library l ON l.id = f.item WHERE ${same}`;
    const done = await db.batch([
      db.prepare(`INSERT INTO library (shelf, kind, name, at, actor) SELECT 'knowledge', 'rules', ?, ?, ? WHERE ${ADMIN} ON CONFLICT (shelf, name) DO NOTHING`).bind(RULES.name, at, actor, actor),
      db.prepare(`INSERT INTO library_files (item, version, file, size, sha256, whole, at, actor) SELECT l.id, COALESCE((SELECT MAX(version) FROM library_files WHERE item = l.id), 0) + 1, ?, ?, ?, 1, ?, ? FROM library l WHERE ${same}`).bind(RULES.file, bytes.length, sum, at, actor, ...by),
      ...(bytes.length ? [db.prepare(`INSERT INTO library_bytes (file, part, bytes) SELECT id, 0, ? FROM library_files WHERE id = (${made})`).bind(bytes, ...by)] : []),
      db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, ?, l.name FROM library l WHERE ${same}`).bind(at, actor, action, ...by),
      db.prepare(`UPDATE library AS l SET current = (${made}) WHERE ${same}`).bind(...by, ...by),
    ]);
    const { meta, changes } = done.at(-1);
    if ((meta?.changes ?? changes) === 1) return null;
  }
  throw new Error('busy');
}
/** A sentence said again holds from now on: it moves behind everything said meanwhile, because the newer one of two that disagree holds. Only when it already is the last one of this day (a second tap) nothing is written. */
function added(rules, rule) {
  const last = rules.at(-1), others = rules.filter((r) => r.text !== rule.text);
  if (last?.text === rule.text && last.day >= rule.day) return null;
  return others.length >= RULES.most ? 'ruleFull' : [...others, rule].sort((a, b) => (a.day < b.day ? -1 : Number(a.day > b.day)));
}
/** @returns {Promise<string|null>} null = it is there, otherwise the name of the sentence that says why not */
export async function addRule(db, actor, { text, app, at }) {
  const rule = { day: day(at), app: ruleText(app).replace(/·/g, '-').slice(0, RULES.app).toWellFormed().trim() || '-', text: ruleText(text) };
  return !rule.text ? 'invalid' : rule.text.length > RULES.long ? 'ruleLong' : changeRules(db, actor, 'library', (rules) => added(rules, rule));
}
export const removeRule = (db, actor, text) => changeRules(db, actor, 'library-remove', (rules) => (rules.some((r) => r.text === text) ? rules.filter((r) => r.text !== text) : null));
/** Sentences of the last versions that do not hold now, the last deleted first. */
export async function removedRules(db, rules) {
  const { results } = await db.prepare(`SELECT b.bytes FROM library l JOIN library_files f ON f.item = l.id AND f.whole = 1 AND f.file = ? JOIN library_bytes b ON b.file = f.id
    WHERE l.shelf = 'knowledge' AND l.name = ? ORDER BY f.version DESC LIMIT ${RULES.versions}`).bind(RULES.file, RULES.name).all();
  const gone = new Map();
  for (const { bytes } of results) for (const r of rulesIn(new Uint8Array(bytes))) if (!gone.has(r.text) && !rules.some((x) => x.text === r.text)) gone.set(r.text, r);
  return [...gone.values()];
}
/** Only a sentence that was there: the page sends its text, the app comes from the old version. It holds again from the day it is put back, otherwise a newer one that disagrees would win over it. */
export async function backRule(db, actor, text, at) {
  const rule = (await removedRules(db, [])).find((r) => r.text === text);
  return rule ? changeRules(db, actor, 'library', (rules) => added(rules, { ...rule, day: day(at) })) : 'invalid';
}
