// Ported from <upstream> scripts/release/lib/actions-minutes.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — AKCE-MINUTY-1 (#1143): estimate of the paid GitHub Actions minutes
// of the repo (only `actions: read`, github.token). From `GET /actions/runs?created>=<now − 24 h>` and `/runs/{id}/jobs` it sums the minutes of jobs on a GitHub-hosted runner
// (`GitHub Actions …`), each job rounded UP to a whole minute (like billing) × $0.006 (Linux). Self-hosted runners are not counted. Forecast = 24 h spend × days of the month.
// POUCENI(#1171): github.token has a limit of 1 000 requests / h per repo — only the last 24 h and at most `maxRuns` (150) runs are counted, otherwise `incomplete: true`.

export const USD_PER_MIN = 0.006;
export const DEFAULT_MAX_RUNS = 150;
export const DEFAULT_BUDGET_USD = 18;

/** Start of the window (now − 24 h) as ISO without milliseconds. */
export const windowStartIso = (now) => new Date(now.getTime() - 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Start of the current UTC month as ISO without milliseconds (window for the monthly quota watch, T69h). */
export const monthStartIso = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Billing multiplier of the job's OS from its runner labels (macOS ×10, Windows ×2, else ×1). Jobs without labels count ×1. */
export const OS_MULTIPLIERS = { macos: 10, windows: 2 };
export function osMultiplier(job) {
  const labels = (job?.labels ?? []).map((l) => String(l).toLowerCase());
  for (const [os, m] of Object.entries(OS_MULTIPLIERS)) if (labels.some((l) => l.includes(os))) return m;
  return 1;
}

/** Is the job on a GitHub-hosted runner? runner_name "GitHub Actions 12"; self-hosted and not started (null) are not. */
export const isHostedJob = (job) => /^GitHub Actions\b/i.test(String(job?.runner_name ?? ''));

/** Paid minutes of a job: rounded up to a whole minute, a started job at least 1; not started / not finished 0. */
export function jobMinutes(job) {
  const s = Date.parse(job?.started_at ?? '');
  const e = Date.parse(job?.completed_at ?? '');
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0;
  return Math.max(1, Math.ceil((e - s) / 60000));
}

/** Monthly forecast: the 24 h spend × days of the month. */
export function forecastUsd(spent24hUsd, now) {
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return spent24hUsd * days;
}

/** Estimate from the repo. `client` = GitHub client (call). Returns { minutes, usd, forecast, runs, incomplete }. */
export async function estimateActionsMinutes(client, now = new Date(), { maxRuns = DEFAULT_MAX_RUNS, since: sinceIso = windowStartIso(now) } = {}) {
  const runs = [];
  let incomplete = false;
  const since = encodeURIComponent(`>=${sinceIso}`);
  for (let page = 1; ; page += 1) {
    const data = await client.call('GET', `/actions/runs?created=${since}&per_page=100&page=${page}`);
    const items = data?.workflow_runs ?? [];
    runs.push(...items);
    if (runs.length >= maxRuns) { incomplete = items.length === 100 || runs.length > maxRuns; break; }
    if (items.length < 100) break;
  }
  if (runs.length > maxRuns) runs.length = maxRuns;
  let minutes = 0;
  for (const r of runs) {
    const data = await client.call('GET', `/actions/runs/${r.id}/jobs?filter=all&per_page=100`);
    for (const j of data?.jobs ?? []) if (isHostedJob(j)) minutes += jobMinutes(j) * osMultiplier(j);
  }
  const usd = minutes * USD_PER_MIN;
  return { minutes, usd, forecast: forecastUsd(usd, now), runs: runs.length, incomplete };
}

const money = (n) => `$${n.toFixed(2)}`;

/** Summary line: `💵 GitHub minuty za 24 h: $X · tempo → výhled $Y za měsíc z $B` (+ ⚠️ when the forecast exceeds the budget, + "odhad neúplný"). */
export function minutesLine(est, budgetUsd = DEFAULT_BUDGET_USD) {
  if (!est) return '';
  const warn = est.forecast > budgetUsd ? '⚠️ ' : '';
  return `${warn}💵 GitHub minuty za 24 h: ${money(est.usd)} · tempo → výhled ${money(est.forecast)} za měsíc z ${money(budgetUsd).replace('.00', '')}${est.incomplete ? ' (odhad neúplný)' : ''}`;
}

/** Budget from the release-train data › actionsBudgetUsd (default 18); invalid = default. */
export function budgetFrom(cfg) {
  const n = Number(cfg?.actionsBudgetUsd);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_BUDGET_USD;
}
