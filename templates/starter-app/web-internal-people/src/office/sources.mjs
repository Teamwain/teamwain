// What the company connected from its other tools (T103e #1203, T103p #1224, T103r #1226): reading it, keeping it fresh, giving out one file. Every suite answers the same questions, so there is one place for the rules:
// nothing is offered before an administrator confirmed it, what we may not read any more no app gets either, and nothing is given out half read. The pages and the permissions are in parts/links.mjs.
import { MOST, filesGrid, listGrid, standsIn } from './drive.mjs';
import { googleFile, googleFiles, googleStandsIn, googleToken } from './google.mjs';
import { fail, officeToken, readFileOf } from './microsoft.mjs';
import { setting } from './data.mjs';
import { ADMIN, emptySet, keepSecret, putSet } from './shared.mjs';
import { LIMITS, readGrid, tableOf } from './tabular.mjs';

/** `key` = the right to read, for minutes. `file(ctx, key, place, mark)` = one file, or `{ same: true }` when it is as it was at `mark`; `at` = where a file stands that has this ticket, `inside` = whether it still stands in the connected folder. `files` and `list` = rows, like a sheet. */
export const SUITES = Object.freeze({
  m365: { key: officeToken, file: (ctx, key, place, mark) => readFileOf(ctx, key, place, mark), at: (place, ticket) => ({ drive: place.drive, item: ticket }), inside: standsIn, files: filesGrid, list: listGrid },
  google: { key: googleToken, file: (ctx, key, place, mark) => googleFile(ctx, key, place.item, mark), at: (place, ticket) => ({ item: ticket }), inside: googleStandsIn, files: googleFiles },
});
const printOf = async (rows) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows))))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Whatever is connected, as rows. A folder and a list have no mark of their own that could be trusted, so theirs is a print of what was read. `key` = asked for when it is not given; `all` = every column of a list, for the page where they are chosen. */
export async function gridOf(ctx, source, { mark = '', key, all = false } = {}) {
  const suite = SUITES[source.kind], own = key ?? await suite.key(ctx, await setting(ctx.db, source.kind) ?? fail('setup')), place = JSON.parse(source.place);
  if (source.what === 'table') { const got = await suite.file(ctx, own, place, mark); return got.same ? got : { ...got, ...await readGrid(got.bytes, { sheet: source.sheet, csv: /\.csv$/i.test(got.name) }) }; }
  const grid = await suite[source.what](ctx, own, place, !all && source.keys ? JSON.parse(source.keys) : null), now = await printOf(grid.rows);
  if (JSON.stringify(grid.rows).length > LIMITS.chars) fail('many');
  return mark === now ? { same: true } : { ...grid, mark: now };
}

/** Writes down what an administrator connected. The same thing again: its connections go on. Another one in the place of a lost one of the same name: they wait for an administrator, who allowed that one and not this. A second living one of the same name gets a number, or an app would read the wrong one. @returns {Promise<string>} the page to go on with */
export async function remember({ db, me, now }, kind, got) {
  const at = new Date(now).toISOString(), place = JSON.stringify(got.place), all = (await db.prepare('SELECT * FROM sources').all()).results, twin = (f) => f.name.toLowerCase() === got.name.toLowerCase();
  const again = all.find((f) => f.kind === kind && f.place === place && f.sheet === got.sheet) ?? all.find((f) => f.kind === kind && twin(f) && f.what === got.what && f.sheet === got.sheet && f.state === 'lost');
  let { name } = got;
  for (let n = 2; all.some((f) => f !== again && f.name.toLowerCase() === name.toLowerCase()); n += 1) name = `${got.name} (${n})`;
  if (again && again.place !== place) await db.batch([keepSecret(db, me), db.prepare(`UPDATE links SET state = 'asked', at = ?, actor = ? WHERE state = 'allowed' AND set_id IN (SELECT id FROM sets WHERE source = ?) AND ${ADMIN}`).bind(at, me, again.id, me)]);
  if (again) await db.prepare(`UPDATE sources SET place = ?, name = ?, names = CASE WHEN place = ? THEN names ELSE '' END, state = 'new', why = '', mark = '', tried_at = NULL, at = ?, actor = ? WHERE id = ? AND ${ADMIN}`).bind(place, name, place, at, me, again.id, me).run();
  else await db.prepare(`INSERT INTO sources (kind, what, name, place, sheet, at, actor) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${ADMIN}`).bind(kind, got.what, name, place, got.sheet, at, me, me).run();
  await db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'source' WHERE ${ADMIN}`).bind(at, me, me).run();
  const file = await db.prepare('SELECT id, names FROM sources WHERE kind = ? AND place = ? AND sheet = ?').bind(kind, place, got.sheet).first();
  return file && !file.names ? `/source?id=${file.id}` : '/links';
}

export const SAID = Object.freeze(['many', 'big', 'closed']); // why nothing can be read, when it is not that a column is missing
const HOUR = 3_600_000, PATIENCE = { refused: HOUR, away: 24 * HOUR, spent: 24 * HOUR }; // how long the last data are given out when nobody lets us in, does not answer, or no round has questions enough for it
/** Reads what somebody uses. What nobody reads is looked at only once. */
export async function round(ctx) {
  const { results } = await ctx.db.prepare("SELECT f.*, EXISTS (SELECT 1 FROM links l JOIN sets s ON s.id = l.set_id WHERE s.source = f.id AND l.state = 'allowed') AS used FROM sources f WHERE f.names <> '' ORDER BY COALESCE(f.tried_at, '')").all();
  const due = results.filter((r) => (r.used || r.state === 'new') && (!r.tried_at || (r.mark === '' && r.state !== 'lost' && r.state !== 'broken') || ctx.now - Date.parse(r.tried_at) >= 14 * 60_000)).slice(0, 20);
  const at = new Date(ctx.now).toISOString(), keys = new Map();
  let begun = false;
  /** One key for the whole round and every suite; a refusal is remembered too, so a suite that lets nobody in costs one question and does not stop the others. */
  const keyOf = async (kind) => {
    if (!keys.has(kind)) { const conf = await setting(ctx.db, kind); keys.set(kind, await SUITES[kind].key(ctx, conf ?? fail('setup')).then((key) => ({ key }), (error) => ({ error }))); }
    const { key, error } = keys.get(kind); if (error) throw error; return key;
  };
  for (const s of due) {
    if (begun && ctx.spent.n + (s.what === 'table' ? 3 : MOST.asks) > MOST.round) continue; // it is the first one next time
    begun = true;
    try {
      const got = await gridOf(ctx, s, { mark: s.mark, key: await keyOf(s.kind) });
      if (!got.same) { const table = tableOf(got.rows, JSON.parse(s.names), s.top); await putSet(ctx.db, { source: s.id, name: s.name, ...table, still: s }); }
      await ctx.db.prepare("UPDATE sources SET state = 'ok', why = '', checked_at = ?, tried_at = ?, mark = ? WHERE id = ? AND place = ? AND names = ? AND keys = ? AND top = ?").bind(at, at, got.same ? s.mark : got.mark || 'read', s.id, s.place, s.names, s.keys, s.top).run(); // other columns by now = it stays unread and the next round reads it again
    } catch (e) {
      const wait = PATIENCE[e.why];
      if (wait && ctx.now - Date.parse(s.checked_at ?? s.at) < wait) { await ctx.db.prepare('UPDATE sources SET tried_at = ? WHERE id = ?').bind(at, s.id).run(); continue; } // the page shows how old the data are
      const why = e.why === 'spent' ? 'many' : e.why, state = why === 'lost' || (wait && why !== 'many') ? 'lost' : 'broken'; // too much for our rounds all day is too much, not an access that has ended
      if (s.used && s.state !== state) await ctx.db.prepare("INSERT INTO notices (at, kind, facts, urgent) VALUES (?, 'source-lost', ?, 1)").bind(at, JSON.stringify({ name: s.name })).run();
      await emptySet(ctx.db, s.id);
      await ctx.db.prepare("UPDATE sources SET state = ?, why = ?, tried_at = ?, mark = '' WHERE id = ? AND place = ?").bind(state, SAID.includes(why) ? why : '', at, s.id, s.place).run();
    }
  }
}

/** One file with this ticket, right now, from where it lives and only when it still stands in the connected folder. Whether the app may have it was asked before (parts/links.mjs `opened`). */
export async function fileOf(ctx, id, ticket) {
  const source = await ctx.db.prepare('SELECT kind, place FROM sources WHERE id = ?').bind(id).first(), conf = source && await setting(ctx.db, source.kind);
  if (!conf) return { error: 'not-allowed' };
  const suite = SUITES[source.kind], place = JSON.parse(source.place);
  try {
    const key = await suite.key(ctx, conf);
    if (place.folder) await suite.inside(ctx, key, place, ticket); else if (ticket !== place.item) fail('lost');
    const { name, bytes } = await suite.file(ctx, key, suite.at(place, ticket), '');
    return { name, bytes };
  } catch (e) { if (e.name !== 'Outside') throw e; return { error: { big: 'too-big', lost: 'lost' }[e.why] ?? 'away' }; }
}
