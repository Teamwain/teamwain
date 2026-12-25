// core/ui/retro-card.mjs — the tile "Passed on the first try" of `status.json` (T23b, #452): the share of tasks merged after one round, for 7 and 30 days.
// Reads `retro-ledger.jsonl` (T20a, #451) NEXT TO the dispatch ledger. PUBLIC document: only counts and percentages — never a cause, an area, a title or a text.
// No file / no rows in 30 days / a damaged file = `null` (no key in the document): the page then shows "no data yet", never a zero.
// One reader and one definition (T20b #459): the rows come from `readRetro` and the numbers from `retroSummary` of the retro ledger; this file only shapes the public tile.
import { dirname, join } from 'node:path';
import { ledgerFile } from '#core/dispatch/ledger-path.mjs';
import { RETRO_FILE_NAME, readRetro, retroSummary, sanitizeRetro } from '#core/dispatch/retro-ledger.mjs';

export const RETRO_CARD_FILE = RETRO_FILE_NAME;
export const RETRO_WINDOWS = Object.freeze({ week: 7, month: 30 });
/** T20c (#483): the trend of STOPs and fix rounds covers this many weeks, oldest first, the last one ends now. */
export const RETRO_TREND_WEEKS = 4;
const DAY = 86_400_000;
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);

/** Tasks seen in the window and how many of them passed on the first try (the one definition lives in `retroSummary` of the ledger, T20b #459). `pct` is null when there is no task (never 0 % of nothing). */
const windowOf = (rows, now, days) => { const { tasks, firstPass, pct } = retroSummary(rows, { now, days }); return { tasks, firstPass, pct }; };

/**
 * T20c (#483): per week (7 days back from `now`, oldest first) how many tasks were stopped (a STOP or the budget; one task counts once) and how many FIX rounds the finished ones needed
 * (`rounds - 1` of a merged / closed PR). Numbers only: no cause, no area, no text. A week with no row is `{ stops: 0, fixRounds: 0 }`.
 */
export function retroTrend(rows, now) {
  const all = (Array.isArray(rows) ? rows : []).map(sanitizeRetro).filter(Boolean);
  return Array.from({ length: RETRO_TREND_WEEKS }, (_, i) => {
    const to = now.getTime() - (RETRO_TREND_WEEKS - 1 - i) * 7 * DAY; const from = to - 7 * DAY;
    const inWeek = all.filter((r) => Date.parse(r.ts) > from && Date.parse(r.ts) <= to);
    return {
      stops: new Set(inWeek.filter((r) => r.outcome === 'stop' || r.outcome === 'budget').map((r) => r.issue)).size,
      fixRounds: inWeek.filter((r) => (r.outcome === 'merged' || r.outcome === 'closed') && Number.isInteger(r.rounds)).reduce((n, r) => n + Math.max(0, r.rounds - 1), 0),
    };
  });
}

/** Pure part. `null` = no row in the last 30 days (no data). */
export function retroCard({ rows, now }) {
  const month = windowOf(rows, now, RETRO_WINDOWS.month);
  if (month.tasks === 0) return null;
  return { week: windowOf(rows, now, RETRO_WINDOWS.week), month, trend: retroTrend(rows, now) };
}

/** The tile from the state file next to the dispatch ledger; any problem (no file, a symlink, damaged) = `null`. */
export function buildRetro({ config, root, now = new Date() }) {
  try { return retroCard({ rows: readRetro(join(dirname(ledgerFile(config, root)), RETRO_CARD_FILE)), now }); } catch { return null; }
}

/** Problems of `s.retro` (optional; `null` = no tile). @returns {string[]} */
export function retroProblems(s) {
  if (!('retro' in s) || s.retro === null) return [];
  const out = only(s.retro, ['week', 'month', 'trend']);
  if (out[0] === 'not an object') return out;
  for (const k of ['week', 'month']) {
    const w = s.retro[k];
    out.push(...only(w, ['tasks', 'firstPass', 'pct']).map((p) => `retro.${k}: ${p}`));
    if (!Number.isInteger(w?.tasks) || w.tasks < 0 || w.tasks > 1e6) out.push(`retro.${k}.tasks: integer`);
    if (!Number.isInteger(w?.firstPass) || w.firstPass < 0 || w.firstPass > (w?.tasks ?? 0)) out.push(`retro.${k}.firstPass: integer not above tasks`);
    if (w?.pct !== null && !(Number.isInteger(w?.pct) && w.pct >= 0 && w.pct <= 100)) out.push(`retro.${k}.pct: 0-100 or null`);
  }
  if ('trend' in s.retro) { // optional: an older document has none
    const t = s.retro.trend;
    if (!Array.isArray(t) || t.length !== RETRO_TREND_WEEKS) out.push(`retro.trend: a list of ${RETRO_TREND_WEEKS} weeks`);
    else t.forEach((w, n) => {
      out.push(...only(w, ['stops', 'fixRounds']).map((p) => `retro.trend[${n}]: ${p}`));
      for (const k of ['stops', 'fixRounds']) if (!Number.isInteger(w?.[k]) || w[k] < 0 || w[k] > 1e6) out.push(`retro.trend[${n}].${k}: integer`);
    });
  }
  return out;
}
