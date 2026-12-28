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
  for (const { bytes: b } of results) { const part = new Uint8Array(b); bytes.set(part, at); at += part.length; }
  if (at !== row.size || await hex(bytes) !== row.sha256) throw Object.assign(new Error('damaged'), { name: 'DamagedFile' });
  return { name: row.name, kind: row.kind, version: row.version, file: row.file, blanks: JSON.parse(row.blanks), bytes };
}
