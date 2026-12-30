// Does a table suddenly look wrong (T191, #1397)? An app does not fall over a table with three rows instead of 1,200, it only counts from wrong data. Here are the rules and what is remembered for them:
// counts and shares, never a value from the table. Nothing here ever stops the data: what fails in this file is written to the log and the reading goes on.

/** All limits in one place. Shares are parts of one. */
export const RULES = Object.freeze({
  small: 20,     // a table with this many rows or fewer may lose most of them
  drop: 0.5,     // more than this share of the rows is gone
  numbers: 0.8,  // at least so many filled cells are numbers = a column with numbers
  text: 0.5,     // more filled cells than this are no numbers = mostly text
  full: 0.1,     // at most so many cells are empty = a full column
  empty: 0.95,   // at least so many cells are empty = an empty column
  often: 7,      // days: only a table that has always changed at least this often is expected to change
  times: 3,      // so many times its usual time without a change is long
  gaps: 10,      // so many last pauses between changes say what is usual
  known: 4,      // with fewer of them nobody knows what is usual
  week: 6,       // so many days from the first change to the last one = all days of a week were seen, a weekend too
});
const DAY = 86_400_000, ZONE = 'Europe/Prague', LONGEST = 40, SAID = 10; // a longer text is no number; more strange columns than this are not listed in one notice

const MONEY = /^(?:\p{Sc}|kč|czk|eur|usd|gbp|chf|pln|zł|huf|ft)\s*|\s*(?:\p{Sc}|kč|czk|eur|usd|gbp|chf|pln|zł|huf|ft|%)\.?$/giu;
const NUMBER = /^[+\-−]?\s?(?:\d+|\d{1,3}(?:([ .,'’])\d{3})(?:\1\d{3})*)(?:[.,]\d+)?$/;
/** A number the way people write it: `1 234,50 Kč`, `€ 1,234.50`, `1 200,-`, `15 %`, and less than nothing as accountants write it: `(1 234,50)`, `1 234,50-`, `-€5`. A date or a phone number with a plus is none; `777 123 456` can be both and counts as a number. */
export function isNumber(v) {
  if (typeof v === 'number') return true;
  if (typeof v !== 'string' || v.length > LONGEST) return false;
  const bare = v.replace(/\s/g, ' ').trim().replace(/^\((.+)\)$/, '$1').replace(/^[-−] ?(?=\p{Sc})/u, '').replace(MONEY, '').replace(/,[-–—]{1,2}$/, '').trim().replace(/(?<=\d) ?[-−]$/, '');
  return NUMBER.test(bare) && !(/^\+[\d ]+$/.test(bare) && bare.replace(/\D/g, '').length >= 9);
}
const isEmpty = (v) => v === null || v === undefined || (typeof v === 'string' && !v.trim()), share = (n, of) => (of ? Math.round((n / of) * 1000) / 1000 : 0);

/** @returns {{ rows: number, columns: [string, number, number][] }} the name of each column, the share of empty cells, the share of numbers among the filled ones */
export function shapeOf({ columns, rows }) {
  const empty = columns.map(() => 0), numbers = columns.map(() => 0);
  for (const r of rows) for (let i = 0; i < columns.length; i += 1) if (isEmpty(r[i])) empty[i] += 1; else if (isNumber(r[i])) numbers[i] += 1;
  return { rows: rows.length, columns: columns.map((c, i) => [c, share(empty[i], rows.length), share(numbers[i], rows.length - empty[i])]) };
}

/** What is strange about `now` when it was `was` before. PURE. `none` = no rows, `less` = most of them are gone, `text` = numbers became text, `empty` = a full column is empty; `was` and `now` = rows, or the share of numbers or of empty cells. */
export function strangeIn(was, now) {
  if (!now.rows) return was.rows ? [{ what: 'none', was: was.rows, now: 0 }] : [];
  const out = was.rows > RULES.small && was.rows - now.rows > was.rows * RULES.drop ? [{ what: 'less', was: was.rows, now: now.rows }] : [], before = new Map(was.columns.map(([name, ...shares]) => [name.toLowerCase(), shares]));
  if (!was.rows) return out;
  for (const [column, empty, numbers] of now.columns) {
    const [emptyWas, numbersWas] = before.get(column.toLowerCase()) ?? [];
    if (emptyWas === undefined) continue; // a new column has nothing to be compared with
    if (emptyWas <= RULES.full && empty >= RULES.empty) out.push({ what: 'empty', column, was: emptyWas, now: empty });
    else if (emptyWas < 1 && empty < 1 && numbersWas >= RULES.numbers && 1 - numbers > RULES.text) out.push({ what: 'text', column, was: numbersWas, now: numbers });
  }
  return out;
}

/** How many days a table usually goes without a change: the longest of its last pauses, so a weekend is nothing strange. One pause of more than a week is a holiday and does not count. null = it is not known (nobody has seen a whole week yet), or it does not change at least once a week. PURE. */
export const usualDays = (gaps) => {
  const usual = gaps.filter((g) => g <= RULES.often);
  return usual.length >= RULES.known && gaps.length - usual.length <= 1 && usual.reduce((sum, g) => sum + g, 0) >= RULES.week ? Math.max(...usual) : null;
};
/** The number of the day of the company: many changes in one day are one. */
const dayOf = (at) => Date.parse(new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, dateStyle: 'short' }).format(new Date(at))) / DAY;

/** Does the work and never lets it stop the data. An older database (before migration 0020) has no shapes, and that is no fault. */
async function calm(work, fallback) {
  try { return await work(); } catch (e) {
    if (!/no such table: (?:main\.)?set_shape/i.test(String(e?.message))) console.log(JSON.stringify({ event: 'shape-failed', error: String(e?.name) }));
    return fallback;
  }
}
/** What is strange, for the notice: which rule and which column, without the numbers, which may change every hour. */
const keyOf = (odd) => (odd.length ? JSON.stringify(odd.map((o) => [o.what, o.column ?? ''])) : '');
/** A calendar and a channel of Slack show the last or the next weeks: things leave them by themselves. */
const rolling = (source) => Boolean(source) && (source.kind === 'slack' || Boolean(JSON.parse(source.place).calendar));

/** Asked before new rows are written: what is known about the table, and whether they are the same as the old ones. null = its shape is not watched. */
export const shapeBefore = (db, id, parts, source) => calm(async () => {
  if (!parts.length || rolling(source)) return null;
  const row = await db.prepare('SELECT * FROM set_shape WHERE set_id = ?').bind(id).first(), old = (await db.prepare('SELECT json FROM set_rows WHERE set_id = ? ORDER BY part').bind(id).all()).results;
  return { row, copied: old.length > 0, same: old.length === parts.length && old.every((r, i) => r.json === parts[i]) };
}, null);

/** After the rows were written: remembers the shape and says once what is strange. `[same, by]` = the condition the rows were written under. */
export const shapeAfter = (db, before, { id, aud, source, what, name, columns, rows, at, still: [same, by] }) => before && calm(async () => {
  // Compared with the first reading of the day (or the longest one since), so a table that a broken import cuts bit by bit does not pass. From day to day it may get smaller by itself.
  const { row, copied } = before, now = shapeOf({ columns, rows }), good = row && JSON.parse(row.good), odd = row ? strangeIn(good, now) : [], key = keyOf(odd), text = JSON.stringify(now), changed = !row || !copied || !before.same, stays = key !== '' || (row && copied && dayOf(row.good_at) === dayOf(at) && now.rows <= good.rows);
  const gap = row && copied && changed && !row.still_at ? dayOf(at) - dayOf(row.changed_at) : 0; // a pause somebody has heard about is not usual
  const gaps = [...(row ? JSON.parse(row.gaps) : []), ...(gap > 0 ? [gap] : [])].slice(-RULES.gaps);
  const facts = { name, set: id, ...(source === null ? {} : { id: source }), ...(what === 'files' ? { files: true } : {}), ...(copied && row && dayOf(row.good_at) < dayOf(at) ? { yesterday: true } : {}), odd: odd.slice(0, SAID), more: Math.max(0, odd.length - SAID) };
  await db.batch([
    ...(key ? [db.prepare(`INSERT INTO notices (at, aud, kind, facts, urgent) SELECT ?, ?, 'source-strange', ?, 1 WHERE EXISTS (SELECT 1 FROM set_shape WHERE set_id = ? AND odd = '')${same}`).bind(at, aud, JSON.stringify(facts), id, ...by)] : []),
    db.prepare(`INSERT INTO set_shape (set_id, good, good_at, now, odd, changed_at, gaps, still_at) SELECT id, ?, ?, ?, ?, ?, ?, ? FROM sets WHERE id = ?${same}
      ON CONFLICT (set_id) DO UPDATE SET good = excluded.good, good_at = excluded.good_at, now = excluded.now, odd = excluded.odd, changed_at = excluded.changed_at, gaps = excluded.gaps, still_at = excluded.still_at`)
      .bind(stays ? row.good : text, stays ? row.good_at : at, text, key, changed ? at : row.changed_at, JSON.stringify(gaps), changed ? '' : row.still_at, id, ...by),
  ]);
}, null);

/** For an app that reads the table. */
export const isStrange = (db, id) => calm(async () => Boolean((await db.prepare("SELECT 1 AS yes FROM set_shape WHERE set_id = ? AND odd <> ''").bind(id).first())?.yes), false);
const oddOf = (r) => strangeIn(JSON.parse(r.good), JSON.parse(r.now));
/** Tables that look wrong and an app gets them: `{ id, title, files, odd, key }`. `key` = what the page shows, with the numbers. */
export const strangeSets = (db) => calm(async () => (await db.prepare(`SELECT p.*, s.name, a.name AS app, f.name AS file, f.what FROM set_shape p JOIN sets s ON s.id = p.set_id LEFT JOIN apps a ON a.aud = s.aud LEFT JOIN sources f ON f.id = s.source
  WHERE p.odd <> '' AND s.rows IS NOT NULL ORDER BY s.id`).all()).results.map((r) => ({ id: r.set_id, title: r.file ?? `${r.app}: ${r.name}`, files: r.what === 'files', odd: oddOf(r), key: JSON.stringify(oddOf(r)) })), []);
/** "It is all right": the shape of now is the right one from now on. `key` = what the page showed; when something else is strange by now, or the same thing got worse, nothing is written. `admin` = the condition for the right of the person `me`. @returns {Promise<boolean>} */
export async function shapeOk(db, me, admin, { id, key, at }) {
  const row = await db.prepare("SELECT good, now FROM set_shape WHERE set_id = ? AND odd <> ''").bind(id).first();
  if (row && JSON.stringify(oddOf(row)) === key) await db.prepare(`UPDATE set_shape SET good = now, good_at = ?, odd = '' WHERE set_id = ? AND good = ? AND now = ? AND ${admin}`).bind(at, id, row.good, row.now, me).run();
  return !await db.prepare("SELECT 1 AS yes FROM set_shape WHERE set_id = ? AND odd <> ''").bind(id).first();
}
/** An administrator has just looked at the file and confirmed its columns: what it looked like before does not count. */
export const shapeAnew = (db, me, admin, source) => calm(() => db.prepare(`DELETE FROM set_shape WHERE set_id = (SELECT id FROM sets WHERE source = ?) AND ${admin}`).bind(source, me).run(), null);

/** Says once that a table which used to change has not changed for long. Only what an app gets now: a lost source has its own notice, and a stopped app has nothing to send. */
export const sayQuiet = (db, now) => calm(async () => {
  const { results } = await db.prepare(`SELECT p.set_id, p.changed_at, p.gaps, s.name, s.aud, s.source FROM set_shape p JOIN sets s ON s.id = p.set_id LEFT JOIN sources f ON f.id = s.source LEFT JOIN cards c ON c.aud = s.aud
    WHERE p.still_at = '' AND s.rows IS NOT NULL AND COALESCE(f.state, 'ok') = 'ok' AND COALESCE(c.state, 'running') = 'running'`).all(), at = new Date(now).toISOString();
  for (const r of results) {
    const usual = usualDays(JSON.parse(r.gaps)), days = (now - Date.parse(r.changed_at)) / DAY;
    if (usual === null || days < usual * RULES.times) continue;
    const facts = { name: r.name, set: r.set_id, ...(r.source === null ? {} : { id: r.source }), days: Math.floor(days), usual };
    await db.batch([
      db.prepare("INSERT INTO notices (at, aud, kind, facts, urgent) SELECT ?, ?, 'source-still', ?, 0 WHERE EXISTS (SELECT 1 FROM set_shape WHERE set_id = ? AND still_at = '' AND changed_at = ?)").bind(at, r.aud, JSON.stringify(facts), r.set_id, r.changed_at),
      db.prepare("UPDATE set_shape SET still_at = ? WHERE set_id = ? AND still_at = '' AND changed_at = ?").bind(at, r.set_id, r.changed_at),
    ]);
  }
}, null);
