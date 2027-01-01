// What the company connected from its other tools (T103e #1203, T103p #1224, T103r #1226): reading it, keeping it fresh, giving out one file. Every suite answers the same questions, so there is one place for the rules:
// nothing is offered before an administrator confirmed it, what we may not read any more no app gets either, and nothing is given out half read. The pages and the permissions are in parts/links.mjs.
import { googleCalendar, microsoftCalendar } from './calendar.mjs';
import { FILE_COLUMNS, MOST, filesGrid, listGrid, roundMost, standsIn } from './drive.mjs';
import { dropboxFile, dropboxFiles, dropboxHas, dropboxKey } from './dropbox.mjs';
import { googleFile, googleFiles, googleStandsIn, googleToken } from './google.mjs';
import { fail, officeToken, readFileOf } from './microsoft.mjs';
import { setting } from './data.mjs';
import { keyOf, notionFile, notionGrid, notionPage } from './notion.mjs';
import { ADMIN, emptySet, hasSheets, keepMarks, keepSecret, partsOf, putSet } from './shared.mjs';
import { sayQuiet } from './shape.mjs';
import { slackGrid } from './slack.mjs';
import { LIMITS, readGrid, tableOf } from './tabular.mjs';

/** `key` = the right to read, for minutes. `file(ctx, key, place, mark)` = one file, or `{ same: true }` when it is as it was at `mark`; `at` = where a file stands that has this ticket, `inside` = whether it still stands in the connected folder. `files` and `list` = rows, like a sheet. */
export const SUITES = Object.freeze({
  m365: { key: officeToken, file: (ctx, key, place, mark) => readFileOf(ctx, key, place, mark), at: (place, ticket) => ({ drive: place.drive, item: ticket }), inside: standsIn, files: filesGrid, list: (ctx, key, place, only) => (place.calendar ? microsoftCalendar : listGrid)(ctx, key, place, only) },
  google: { key: googleToken, file: (ctx, key, place, mark) => googleFile(ctx, key, place.item, mark), at: (place, ticket) => ({ item: ticket }), inside: googleStandsIn, files: googleFiles, list: googleCalendar },
  notion: { key: keyOf('notion'), file: notionFile, at: (place, ticket) => ({ item: ticket }), files: async (...a) => ({ rows: [[...FILE_COLUMNS], (await notionPage(...a)).row], sheets: [] }), list: notionGrid }, // one page, never a folder: `inside` is not asked
  slack: { key: keyOf('slack'), list: slackGrid },
  dropbox: { key: dropboxKey, file: dropboxFile, at: (place, ticket) => ({ item: ticket }), inside: dropboxHas, files: dropboxFiles },
});
/** The setting of a suite. What is missing or cannot be read is no setting: `setup`, not a bad file. */
const usable = (conf) => (conf && typeof conf === 'object' ? conf : fail('setup'));
const usableIn = (text) => { let conf; try { conf = JSON.parse(text); } catch { /* not a setting */ } return usable(conf); };
const printOf = async (rows) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows))))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Whatever is connected, as rows. A folder and a list have no mark of their own that could be trusted, so theirs is a print of what was read. `key` = asked for when it is not given; `all` = every column of a list, for the page where they are chosen; `look` = only whether a table has changed, its rows are not needed now. */
export async function gridOf(ctx, source, { mark = '', key, all = false, look = false } = {}) { // a list read for the page is not weighed: a long column nobody will choose would keep it outside
  const suite = SUITES[source.kind], own = key ?? await suite.key(ctx, usable(await setting(ctx.db, source.kind))), place = JSON.parse(source.place);
  if (source.what === 'table') { const got = await suite.file(ctx, own, place, mark); return got.same || look ? got : { ...got, ...await readGrid(got.bytes, { sheet: source.sheet, csv: /\.csv$/i.test(got.name) }) }; }
  const grid = await suite[source.what](ctx, own, place, !all && source.keys ? JSON.parse(source.keys) : null), now = await printOf(grid.rows);
  if (!(all && source.what === 'list') && JSON.stringify(grid.rows).length > LIMITS.chars) fail('many');
  return mark === now ? { same: true } : { ...grid, mark: now };
}

/** Writes down what an administrator connected. The same thing again: its connections go on. Another one in the place of a lost one of the same name: they wait for an administrator, who allowed that one and not this. A second living one of the same name gets a number, or an app would read the wrong one. @returns {Promise<string>} the page to go on with */
export async function remember({ db, me, now }, kind, got) {
  const at = new Date(now).toISOString(), place = JSON.stringify(got.place), all = (await db.prepare('SELECT * FROM sources').all()).results, twin = (f) => f.name.toLowerCase() === got.name.toLowerCase();
  const again = all.find((f) => f.kind === kind && f.place === place && f.sheet === got.sheet) ?? all.find((f) => f.kind === kind && twin(f) && f.what === got.what && f.sheet === got.sheet && f.state === 'lost');
  // The mark comes back with the thing, and it holds for the thing connected a second time while the first one is still there. A sheet left empty is the first one, whatever its name is, so such a mark counts for any sheet and the other way round: rather a mark too many.
  const sheet = got.sheet.toLowerCase(), marked = Number((await db.prepare("SELECT sheet FROM marked WHERE thing = ?1 UNION ALL SELECT sheet FROM sources WHERE sensitive = 1 AND kind || ' ' || place = ?1").bind(`${kind} ${place}`).all()).results.some((m) => !hasSheets(got) || !m.sheet || !sheet || m.sheet.toLowerCase() === sheet));
  let { name } = got;
  for (let n = 2; all.some((f) => f !== again && f.name.toLowerCase() === name.toLowerCase()); n += 1) name = `${got.name} (${n})`;
  if (again && again.place !== place) await db.batch([keepSecret(db, me), keepMarks(db, me, 'id = ?', again.id), db.prepare(`UPDATE links SET state = 'asked', at = ?, actor = ? WHERE state = 'allowed' AND set_id IN (SELECT id FROM sets WHERE source = ?) AND ${ADMIN}`).bind(at, me, again.id, me)]);
  if (again) await db.prepare(`UPDATE sources SET place = ?, name = ?, names = CASE WHEN place = ? THEN names ELSE '' END, keys = CASE WHEN place = ? THEN keys ELSE '' END, sensitive = MAX(sensitive, ?), state = 'new', why = '', mark = '', tried_at = NULL, at = ?, actor = ? WHERE id = ? AND ${ADMIN}`).bind(place, name, place, place, marked, at, me, again.id, me).run();
  else await db.prepare(`INSERT INTO sources (kind, what, name, place, sheet, at, actor, sensitive) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${ADMIN}`).bind(kind, got.what, name, place, got.sheet, at, me, marked, me).run();
  await db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'source' WHERE ${ADMIN}`).bind(at, me, me).run();
  const file = await db.prepare('SELECT id, names FROM sources WHERE kind = ? AND place = ? AND sheet = ?').bind(kind, place, got.sheet).first();
  return file && !file.names ? `/source?id=${file.id}` : '/links';
}

export const SAID = Object.freeze(['many', 'big', 'closed', 'spent']); // why nothing can be read, when it is not that a column is missing
const HOUR = 3_600_000, PATIENCE = { refused: HOUR, away: 24 * HOUR, spent: 24 * HOUR }; // how long the last data are given out when nobody lets us in, does not answer, or no round has questions enough for it
/** Questions to the database: `same` = a file that has not changed, `changed` = one whose rows are written again with everything that is watched about them, `write` = what a changed one still needs once it is read, and one more for every other part of a big table, `rest` = kept for the jobs after the files (copies of data, the try of a stranger, the jobs of the apps), of the questions to the internet too, `big` = the same, kept from a table of more parts: `write` is a little more than a small one takes, a big one has no such slack (measured by day and with the copies at night, #1598). The free Cloudflare answers 50 in one round (T254, #1573). */
const ASKS = { same: 4, changed: 20, write: 17, rest: 16, big: 18 };
const USUAL = 15 * 60_000; // how often a file is read when there is room
/** While the data are still given out, `why` keeps when the failing began: `<first refusal>|<first time without an answer or without room>`; one of them alone is `<first refusal>` or `|<the other>`. */
const beganOf = (s) => { const [refused = '', other = ''] = isLiving(s) ? s.why.split('|') : []; return { refused, other }; };
const beganText = ({ refused, other }) => (other ? `${refused}|${other}` : refused);
/** Since when a reading that failed counts, for PATIENCE: the first failure, never the last good reading, or one short failure of a file nobody has read for long would take the data away at once. A refusal has only an hour, so the usual pause before it counts too. What is given up already counts from the last good reading. */
const failsSince = (s, refused, now) => { const good = Date.parse(s.checked_at ?? s.at), began = beganOf(s); return !isLiving(s) ? good : Math.max(good, refused ? (Date.parse(began.refused) || now) - USUAL : Date.parse(began.other) || now); };
/** It was read well, only not written: an old refusal does not count any more, or the next one would take the data away at once. The other time goes on, the data are still the old ones. */
const letIn = async (db, s) => {
  const { refused, other } = beganOf(s), why = beganText({ refused: '', other });
  if (!refused) return;
  await db.prepare("UPDATE sources SET why = ? WHERE id = ? AND why = ? AND state IN ('ok', 'new')").bind(why, s.id, s.why).run(); s.why = why;
};
const isLiving = (s) => s.state === 'ok' || s.state === 'new';
const dayIn = (at) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', dateStyle: 'short' }).format(new Date(at));
/** Is the very same table stored already? A file saved again, or changed in a column nobody confirmed, is not written again. Once a day it is, so that what the table usually looks like (shape.mjs) stays of today. A database that cannot answer this is written as before. */
async function isStored(db, s, table, now) {
  const { results: parts } = await db.prepare('SELECT s.name, s.columns, s.twice, s.rows, p.good_at, r.json FROM sets s JOIN set_shape p ON p.set_id = s.id JOIN set_rows r ON r.set_id = s.id WHERE s.source = ? ORDER BY r.part').bind(s.id).all().catch(() => ({ results: [] })), [set] = parts;
  return Boolean(set) && set.rows === table.rows.length && set.name === s.name && set.columns === JSON.stringify(table.columns) && set.twice === JSON.stringify(table.twice ?? []) && dayIn(set.good_at) === dayIn(now)
    && `[${parts.map((p) => p.json.slice(1, -1)).join()}]` === JSON.stringify(table.rows);
}
/** What somebody reads and we have tried for almost an hour in vain, because the other work of the core left no question for it. The one unread for the longest time comes first. */
export const STARVED = `names <> '' AND (state IN ('new', 'ok') OR why = 'spent') AND tried_at IS NOT NULL AND COALESCE(checked_at, at) < ? AND EXISTS (SELECT 1 FROM links l JOIN sets s ON s.id = l.set_id WHERE s.source = sources.id AND l.state = 'allowed') ORDER BY COALESCE(checked_at, at)`;
export const hourAgo = (now) => new Date(now - 55 * 60_000).toISOString(); // a little less, or the one read in the last such round would miss the next one
const facts = (s) => JSON.stringify({ name: s.name, id: s.id });
/** The last thing an administrator heard about this very source; ?2 = its facts, ?3 = its number. A name may be used again by another one. A notice from before has no number: it counts by the name, but only when this one was connected before it. */
const HEARD = `(SELECT n.kind FROM notices n WHERE n.kind IN ('source-lost', 'source-back') AND (json_extract(n.facts, '$.id') = ?3 OR (json_extract(n.facts, '$.id') IS NULL AND json_extract(n.facts, '$.name') = json_extract(?2, '$.name') AND n.at >= sources.at)) ORDER BY n.id DESC LIMIT 1)`;
/** Reads what somebody uses. What nobody reads is looked at only once. `ctx.first` = the files go first in this round, the starved ones before all. */
export async function round(ctx) {
  const { results } = await ctx.db.prepare("SELECT f.*, EXISTS (SELECT 1 FROM links l JOIN sets s ON s.id = l.set_id WHERE s.source = f.id AND l.state = 'allowed') AS used, (SELECT value FROM settings WHERE key = f.kind) AS conf FROM sources f WHERE f.names <> '' ORDER BY COALESCE(f.tried_at, '')").all();
  const first = ctx.first ? (await ctx.db.prepare(`SELECT id FROM sources WHERE ${STARVED}`).bind(hourAgo(ctx.now)).all()).results.map((r) => r.id) : [];
  const due = [...first.map((id) => results.find((r) => r.id === id)), ...results.filter((r) => !first.includes(r.id) && (r.used || r.state === 'new') && (!r.tried_at || (r.mark === '' && r.state !== 'lost' && r.state !== 'broken') || ctx.now - Date.parse(r.tried_at) >= 14 * 60_000))].slice(0, 20);
  const at = new Date(ctx.now).toISOString(), keys = new Map();
  const fits = (asks, rest = ASKS.rest) => !ctx.spent?.most || (ctx.spent.db ?? 0) + asks + rest <= ctx.spent.most;
  const isTurn = Math.floor(ctx.now / 60_000) % 10 === 5; // a big table that leaves nothing for the others is written only in every other round, when fewer jobs run; so neither of them waits for ever
  let begun = false, isTaken = false;
  /** One key for the whole round and every suite; a refusal is remembered too, so a suite that lets nobody in costs one question and does not stop the others. */
  const keyOf = async ({ kind, conf: kept }) => {
    if (!keys.has(kind)) { const conf = usableIn(kept ?? 'null'); keys.set(kind, await SUITES[kind].key(ctx, conf).then((key) => ({ key }), (error) => ({ error }))); }
    const { key, error } = keys.get(kind); if (error) throw error; return key;
  };
  for (const s of due) {
    if (begun && ctx.spent.n + (s.what === 'table' ? 3 : MOST.asks) > roundMost(ctx)) continue; // it is the first one next time
    const isFirst = !isTaken; // the first one is always read to the end, so every round gets further; only a big one may give its place to the next
    if (!isFirst && !fits(ASKS.same)) break;
    const isTight = !isFirst && !fits(ASKS.changed); // then only the unchanged ones go on: whether we may still read them is known in time
    if (isTight && ctx.spent.n + (s.what === 'table' ? 3 : MOST.asks) + ASKS.rest > ctx.spent.most) continue;
    begun = true; isTaken = true;
    try {
      const got = await gridOf(ctx, s, { mark: s.mark, key: await keyOf(s), look: isTight });
      if (!got.same && isTight) { await letIn(ctx.db, s); continue; } // nothing else is written about it, so it is one of the first next time
      const table = got.same ? null : tableOf(got.rows, JSON.parse(s.names), s.top);
      if (table && !(s.what === 'table' && await isStored(ctx.db, s, table, ctx.now))) {
        const more = s.used ? partsOf(table.rows).length - 1 : 0, asks = ASKS.write + more;
        if (!fits(asks, more ? ASKS.big : ASKS.rest) && (!isFirst || (more && !isTurn))) { await letIn(ctx.db, s); isTaken = !isFirst; continue; }
        if (ctx.spent?.most && (ctx.spent.db ?? 0) + asks > ctx.spent.most) { await letIn(ctx.db, s); fail('spent'); } // begun and refused in the middle it would stop the jobs after it too; once an hour the files go before all (core.mjs)
        await putSet(ctx.db, { source: s.id, name: s.name, ...table, still: s });
      }
      const asItWas = 'id = ? AND place = ? AND names = ? AND keys = ? AND top = ?', it = [s.id, s.place, s.names, s.keys, s.top]; // other columns by now = it stays unread and the next round reads it again
      const wasGone = s.state === 'lost' || s.state === 'broken'; // otherwise there is no way back to tell; when another round gave it up in the meantime, it stays given up and the next one tells the way back
      await ctx.db.batch([
        ...(!wasGone ? [] : [ctx.db.prepare(`INSERT INTO notices (at, kind, facts, urgent) SELECT ?1, 'source-back', ?2, 1 FROM sources WHERE id = ?3 AND place = ?4 AND names = ?5 AND keys = ?6 AND top = ?7 AND state IN ('lost', 'broken') AND ${HEARD} = 'source-lost'`).bind(at, facts(s), ...it)]), // only when the administrator heard that it was lost
        ctx.db.prepare(`UPDATE sources SET state = 'ok', why = '', checked_at = ?, tried_at = ?, mark = ? WHERE ${asItWas}${wasGone ? '' : " AND state NOT IN ('lost', 'broken')"}`).bind(at, at, got.same ? s.mark : got.mark || 'read', ...it),
      ]);
    } catch (e) {
      const wait = PATIENCE[e.why];
      if (wait && ctx.now - failsSince(s, e.why === 'refused', ctx.now) < wait) { const began = beganOf(s); began[e.why === 'refused' ? 'refused' : 'other'] ||= at; await ctx.db.prepare("UPDATE sources SET tried_at = ?1, why = CASE WHEN state IN ('ok', 'new') AND why = ?4 THEN ?3 ELSE why END WHERE id = ?2").bind(at, s.id, beganText(began), s.why).run(); continue; } // the page shows how old the data are
      const { why } = e, state = why === 'lost' || (wait && why !== 'spent') ? 'lost' : 'broken'; // too much for our rounds all day is too much, not an access that has ended
      if (s.used && s.state !== state) await ctx.db.prepare("INSERT INTO notices (at, kind, facts, urgent) VALUES (?, 'source-lost', ?, 1)").bind(at, facts(s)).run();
      await emptySet(ctx.db, s.id);
      await ctx.db.prepare("UPDATE sources SET state = ?, why = ?, tried_at = ?, mark = '' WHERE id = ? AND place = ?").bind(state, why === 'setup' || SAID.includes(why) ? why : '', at, s.id, s.place).run();
    }
  }
  await sayQuiet(ctx.db, ctx.now);
}

/** One file with this ticket, right now, from where it lives and only when it still stands in the connected folder. Whether the app may have it was asked before (parts/links.mjs `opened`). */
export async function fileOf(ctx, id, ticket) {
  const source = await ctx.db.prepare('SELECT kind, place FROM sources WHERE id = ?').bind(id).first(), conf = source && await setting(ctx.db, source.kind);
  if (!conf) return { error: 'not-allowed' };
  const suite = SUITES[source.kind], place = JSON.parse(source.place);
  try {
    const key = await suite.key(ctx, conf);
    if (place.folder) await suite.inside(ctx, key, place, ticket); else if (ticket !== place.item) fail('lost');
    const { name, bytes, part } = await suite.file(ctx, key, suite.at(place, ticket), '');
    return { name, bytes, ...(part ? { whole: false } : {}) };
  } catch (e) { if (e.name !== 'Outside') throw e; return { error: { big: 'too-big', lost: 'lost' }[e.why] ?? 'away' }; }
}
