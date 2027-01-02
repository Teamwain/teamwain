// core/ui/usage-card.mjs — the "Usage" card of `status.json` (T23a, #418): this week, the average per task, the top 5 most expensive tasks (number, roles, rounds).
// PUBLIC document: only numbers, issue numbers, role names and plain https links - never the title or text of an issue, never a prompt, and NO MONEY (the dollars of the ledger stay in the state file;
// the card ranks by the weekly percentage or by tokens). Older documents have no `usage`: no card. No ledger or no row this week = no card (never a card of zeros).
import { loadProjectFile } from '#core/config/index.mjs';
import { lastReset } from '#core/dispatch/token-watch.mjs';
import { ledgerFile } from '#core/dispatch/ledger-path.mjs';
import { TOP_DEFAULT, aggregate, mondayOf, readUsage, topIssues, usageLedgerPath, windowRows } from '#core/dispatch/usage-ledger.mjs';
import { httpsUrl } from './status.mjs';

export const USAGE_METRICS = Object.freeze(['pctWeek', 'tokens']);
/** T23b (#452): the trend shows this many weeks (the last one is the current week); the usage ledger keeps 60 days, so 4 weeks fit. */
export const TREND_WEEKS = 4;
const WEEK_MS = 7 * 86_400_000;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ROLE_RE = /^[a-z][a-z0-9-]{0,30}$/;
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null);

/** Start of the week the card counts from: the real weekly reset of the plan (`tokenWatch.weekReset` of the dispatch data), else the Monday 00:00 UTC. */
export function weekStartOf(now, weekReset) {
  const reset = weekReset ? lastReset(now, weekReset) : null;
  return reset ?? new Date(`${mondayOf(now.toISOString())}T00:00:00Z`);
}

/** One week of the trend: tasks, the total and the average per task (numbers only; unknown stays null, a week with no rows has `tasks: 0`). */
function weekOf(rows, from, to) {
  const a = aggregate(windowRows(rows, from, to).map((r) => ({ ...r, costUsd: null })));
  const per = (v) => (v === null || a.byIssue.length === 0 ? null : numOrNull(v / a.byIssue.length));
  return { weekStart: from.toISOString(), tasks: a.byIssue.length, total: { tokens: numOrNull(a.total.tokens), pctWeek: numOrNull(a.total.pctWeek) }, average: { tokens: per(a.total.tokens), pctWeek: per(a.total.pctWeek) } };
}

/**
 * Pure part: the card from the rows of the ledger. Money is removed from the rows first. `null` = nothing measured this week.
 * @param {{ rows: object[], repo: string, now: Date, weekStart: Date }} o
 */
export function usageCard({ rows, repo, now, weekStart }) {
  const noMoney = windowRows(rows, weekStart, new Date(now.getTime() + 1)).map((r) => ({ ...r, costUsd: null }));
  if (noMoney.length === 0) return null;
  const a = aggregate(noMoney);
  const top = topIssues(noMoney, { n: TOP_DEFAULT });
  const metric = USAGE_METRICS.includes(top.metric) ? top.metric : null;
  const base = REPO_RE.test(String(repo)) ? `https://github.com/${repo}/issues/` : null;
  const per = (v) => (v === null || a.byIssue.length === 0 ? null : numOrNull(v / a.byIssue.length));
  return {
    weekStart: weekStart.toISOString(), estimated: a.total.estimated, runs: a.total.runs, tasks: a.byIssue.length,
    total: { tokens: numOrNull(a.total.tokens), pctWeek: numOrNull(a.total.pctWeek) },
    average: { tokens: per(a.total.tokens), pctWeek: per(a.total.pctWeek) },
    metric,
    weeks: Array.from({ length: TREND_WEEKS }, (_, i) => {
      const from = new Date(weekStart.getTime() - (TREND_WEEKS - 1 - i) * WEEK_MS);
      return weekOf(rows, from, i === TREND_WEEKS - 1 ? new Date(now.getTime() + 1) : new Date(from.getTime() + WEEK_MS));
    }),
    top: metric === null ? [] : top.items.map((i) => {
      const number = i.issue ?? i.pr;
      return { number, kind: i.issue !== null ? 'issue' : 'pr', url: base ? httpsUrl(`${base}${number}`) : null, roles: i.roles.filter((r) => ROLE_RE.test(r)), runs: i.runs, value: numOrNull(i[metric]) };
    }),
  };
}

/** The card from the state file next to the dispatch ledger; any problem (no file, a symlink, no rows) = `null` (no card). */
export function buildUsage({ config, root, repo, now = new Date() }) {
  try {
    let weekReset = null;
    try { weekReset = loadProjectFile('dispatch', root)?.tokenWatch?.weekReset ?? null; } catch { /* no dispatch data: the Monday of the week in UTC */ }
    return usageCard({ rows: readUsage(usageLedgerPath(ledgerFile(config, root))), repo, now, weekStart: weekStartOf(now, weekReset) });
  } catch { return null; }
}

/** Problems of `s.usage` (optional; `null` = no card). @returns {string[]} */
export function usageProblems(s) {
  if (!('usage' in s) || s.usage === null) return [];
  const u = s.usage;
  const out = only(u, ['weekStart', 'estimated', 'runs', 'tasks', 'total', 'average', 'metric', 'weeks', 'top']);
  if (out[0] === 'not an object') return out;
  if (typeof u.weekStart !== 'string' || Number.isNaN(Date.parse(u.weekStart))) out.push('usage.weekStart: ISO time required');
  if (typeof u.estimated !== 'boolean') out.push('usage.estimated: boolean');
  for (const k of ['runs', 'tasks']) if (!Number.isInteger(u[k]) || u[k] < 0 || u[k] > 1e6) out.push(`usage.${k}: integer`);
  for (const k of ['total', 'average']) {
    out.push(...only(u[k], ['tokens', 'pctWeek']).map((p) => `usage.${k}: ${p}`));
    for (const f of ['tokens', 'pctWeek']) if (u[k]?.[f] !== null && numOrNull(u[k]?.[f]) === null) out.push(`usage.${k}.${f}: number or null`);
  }
  if ('weeks' in u) { // T23b (#452): optional, an older document without the trend stays valid
    if (!Array.isArray(u.weeks) || u.weeks.length > TREND_WEEKS) out.push(`usage.weeks: a list of at most ${TREND_WEEKS}`);
    else u.weeks.forEach((w, n) => {
      const at = `usage.weeks[${n}]`;
      out.push(...only(w, ['weekStart', 'tasks', 'total', 'average']).map((p) => `${at}: ${p}`));
      if (typeof w?.weekStart !== 'string' || Number.isNaN(Date.parse(w.weekStart))) out.push(`${at}.weekStart: ISO time required`);
      if (!Number.isInteger(w?.tasks) || w.tasks < 0 || w.tasks > 1e6) out.push(`${at}.tasks: integer`);
      for (const k of ['total', 'average']) {
        out.push(...only(w?.[k], ['tokens', 'pctWeek']).map((p) => `${at}.${k}: ${p}`));
        for (const f of ['tokens', 'pctWeek']) if (w?.[k]?.[f] !== null && numOrNull(w?.[k]?.[f]) === null) out.push(`${at}.${k}.${f}: number or null`);
      }
    });
  }
  if (u.metric !== null && !USAGE_METRICS.includes(u.metric)) out.push(`usage.metric: ${USAGE_METRICS.join('|')} or null`);
  if (!Array.isArray(u.top) || u.top.length > TOP_DEFAULT) return [...out, `usage.top: a list of at most ${TOP_DEFAULT}`];
  u.top.forEach((i, n) => {
    const at = `usage.top[${n}]`;
    out.push(...only(i, ['number', 'kind', 'url', 'roles', 'runs', 'value']).map((p) => `${at}: ${p}`));
    if (!Number.isInteger(i?.number) || i.number < 1) out.push(`${at}.number: positive integer`);
    if (!['issue', 'pr'].includes(i?.kind)) out.push(`${at}.kind: issue|pr`);
    if (i?.url !== null && httpsUrl(i?.url) === null) out.push(`${at}.url: https URL or null`);
    if (!Array.isArray(i?.roles) || i.roles.length > 8 || !i.roles.every((r) => ROLE_RE.test(r))) out.push(`${at}.roles: role names`);
    if (!Number.isInteger(i?.runs) || i.runs < 0) out.push(`${at}.runs: integer`);
    if (numOrNull(i?.value) === null) out.push(`${at}.value: number`);
  });
  return out;
}
