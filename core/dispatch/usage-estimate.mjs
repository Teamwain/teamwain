// core/dispatch/usage-estimate.mjs — T23e (#484): the price of a task estimated from the usage ledger (split from usage-ledger.mjs for the 350-line limit).
import { t } from '#core/i18n/index.mjs';
import { USAGE_RETENTION_DAYS, windowRows } from './usage-ledger.mjs';

const DAY = 86_400_000;
const round = (v, d) => { const k = 10 ** d; return Math.round(v * k) / k; };

// ── T23e (#484): an estimate BEFORE a split idea starts - the median of what a finished task cost, from the ledger only (no number from a model) ──────────────────────────
// POUCENI(#484): no history = no number ("not measured yet"), never an invented one. Estimated rows (`estimated: true`) weigh less than exact ones. Tests: __tests__/usage-estimate.test.mjs.
/** The kind of Routine whose finished tasks are measured (`druh` of `cfg.routines`, the same word `runsOf` / the ledger carry) and the default role name when no config is given. */
export const ESTIMATE_DRUH = 'implementator';
export const ESTIMATE_ROLE = ESTIMATE_DRUH;
/** The model the estimate is counted for (a case-insensitive part of the model name in the ledger). */
export const ESTIMATE_MODEL = 'sonnet';
/** Fewer finished tasks than this = no estimate. */
export const ESTIMATE_MIN_TASKS = 5;
/** Weight of a task whose spend is only an estimate (an exact one weighs 1). */
export const ESTIMATE_WEIGHT = 0.5;
/** An idea is split into at most this many tasks (the role prompt limit); the estimate lists 1..N. */
export const ESTIMATE_MAX_TASKS = 5;

/** The role names (keys of `cfg.routines`, as written into the usage rows) the estimate counts: enabled or not, every Routine of `ESTIMATE_DRUH` of `ESTIMATE_MODEL`; none = the default `ESTIMATE_ROLE`. */
export function estimateRolesOf(cfg) {
  const keys = Object.entries(cfg?.routines ?? {}).filter(([, r]) => r?.druh === ESTIMATE_DRUH && String(r.model ?? '').toLowerCase().includes(ESTIMATE_MODEL)).map(([k]) => k);
  return keys.length ? keys : [ESTIMATE_ROLE];
}

function weightedMedian(items) { // items: { v, w }
  const s = [...items].sort((a, b) => a.v - b.v);
  const half = s.reduce((x, i) => x + i.w, 0) / 2;
  let acc = 0;
  for (const i of s) { acc += i.w; if (acc >= half) return i.v; }
  return s.at(-1).v;
}

/**
 * What one task costs: the weighted median over the tasks (issues) of the last `days` days whose rows of one of `roles` / `model` carry `pctWeek`.
 * A task = the sum of its rows (all rounds); its `sessions` = the number of distinct runs. Fewer than `minTasks` = `null` (nothing is made up).
 * `model` matches as a case-insensitive part of the stored model name (`sonnet` matches `claude-sonnet-5-5`); a row without a model never matches a given model.
 * @returns {{ tasks: number, pct: number, sessions: number, estimated: boolean }|null}
 */
export function estimatePerTask(rows, { now = new Date(), days = USAGE_RETENTION_DAYS, roles = [ESTIMATE_ROLE], model = ESTIMATE_MODEL, minTasks = ESTIMATE_MIN_TASKS } = {}) {
  const from = +now - days * DAY;
  const byIssue = new Map();
  for (const r of windowRows(rows, from, +now + 1)) {
    if (r.issue === null || r.pctWeek === null || !roles.includes(r.role)) continue;
    if (model && !(r.model ?? '').toLowerCase().includes(String(model).toLowerCase())) continue;
    byIssue.set(r.issue, [...(byIssue.get(r.issue) ?? []), r]);
  }
  const tasks = [...byIssue.values()].map((rs) => ({
    pct: rs.reduce((s, r) => s + r.pctWeek, 0), sessions: new Set(rs.map((r) => r.run ?? `${r.ts}`)).size, estimated: rs.every((r) => r.estimated), w: rs.every((r) => r.estimated) ? ESTIMATE_WEIGHT : 1,
  }));
  if (tasks.length < minTasks) return null;
  const med = (k) => weightedMedian(tasks.map((x) => ({ v: x[k], w: x.w })));
  return { tasks: tasks.length, pct: round(med('pct'), 2), sessions: Math.max(1, Math.round(med('sessions'))), estimated: tasks.some((x) => x.estimated) };
}

/** The estimate for `k` tasks of one idea (k * the median per task, sessions at least k); `null` per-task = `null`. */
export const estimateFor = (per, k) => (per ? { sessions: Math.max(k, Math.round(per.sessions * k)), pct: round(per.pct * k, 1) } : null);

/** The lines of the estimate comment for 1..`ESTIMATE_MAX_TASKS` tasks (or the one "not measured yet" line). `vars` of `dispatch.estimate.*`. */
export function estimateLines(per, lang = 'en') {
  if (!per) return [t('dispatch.estimate.none', {}, lang)];
  return Array.from({ length: ESTIMATE_MAX_TASKS }, (_, i) => {
    const e = estimateFor(per, i + 1);
    return t('dispatch.estimate.line', { k: i + 1, sessions: e.sessions, pct: e.pct, basis: t(per.estimated ? 'dispatch.estimate.basisEstimated' : 'dispatch.estimate.basis', { tasks: per.tasks, days: USAGE_RETENTION_DAYS }, lang) }, lang);
  });
}
