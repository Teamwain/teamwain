// Ported from <upstream> scripts/release/day-summary.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — TG-MENE-1: the daily summary of the train (library part; the CLI is cli/day-summary.mjs).
// One message per day at DAY_SUMMARY_AT in the project time zone (merged PRs, deploy runs, the open master-red issue, optional eval runs); nothing happened = no message (only the run summary).
// Data come from the GitHub API only, for "today" in the configured time zone. Never merges, deploys or writes. Port: the notification channel is the injected `send` (notify adapter), the time zone,
// the default branch and the workflow names are arguments (release-train data of the DEFAULT branch), not a fixed time zone, branch or deploy workflow name.
import { prRef } from '#core/messages/pr-ref.mjs';
import { minutesInZone, toMin } from '#core/queue/prompt-issue.mjs';
import { RED_LABEL } from '#core/train/master-health.mjs';

export const DAY_SUMMARY_AT = '21:30';
export const DAY_SUMMARY_TOLERANCE_MIN = 30;
const MAX_PRS = 10;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);

/** Is it DAY_SUMMARY_AT … +tolerance in the project time zone? (two crons because of UTC; the one outside the window ends without work). */
export function inDayWindow(now, timezone) {
  const t = minutesInZone(now, timezone);
  return t !== null && t >= toMin(DAY_SUMMARY_AT) && t < toMin(DAY_SUMMARY_AT) + DAY_SUMMARY_TOLERANCE_MIN;
}

/** Calendar date `YYYY-MM-DD` of `now` in the given time zone (the port of upstream `pragueDate`; sv-SE formats ISO-like). */
export const dateInZone = (now, timezone) => new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const czDate = (now, timezone) => { const [, m, d] = dateInZone(now, timezone).split('-'); return `${Number(d)}. ${Number(m)}.`; };
const runsOf = (runs) => ({ ok: runs.filter((r) => r.conclusion === 'success').length, failed: runs.filter((r) => FAILED.has(r.conclusion)).length });

/**
 * The summary of the day → { text, detail }. text '' = send nothing. Input: merged [{ number, title }], deploys / evals [{ conclusion }], redIssue { number } | null.
 * A PR title goes out only through prRef (`#N CODE`). The first line = the verdict (✅ / 🟡 / 🔴), then one action per line.
 */
export function dayParts({ now = new Date(), timezone, merged = [], deploys = [], evals = [], redIssue = null, runUrl = '' }) {
  const dep = runsOf(deploys), ev = runsOf(evals);
  if (!merged.length && !deploys.length && !evals.length && !redIssue) return { text: '', detail: 'Denní shrnutí: dnes se nic nedělo.' };
  const actions = [];
  if (redIssue) actions.push(`🔴 Master je červený (issue #${redIssue.number}) → opraví Opravář, nic nedělejte`);
  if (dep.failed) actions.push(`🟡 Nasazení selhalo ${dep.failed}× → otevřete v Actions červený běh a nechte to opravit`);
  if (ev.failed) actions.push(`🟡 Agent Eval live selhal ${ev.failed}× → otevřete v Actions červený běh a nechte to opravit`);
  const verdict = redIssue ? '🔴' : actions.length ? '🟡' : '✅';
  const lines = [`${verdict} Den ${czDate(now, timezone)} — sloučeno ${merged.length} · nasazeno ${dep.ok} oken`];
  if (merged.length) lines.push(`PR: ${merged.slice(0, MAX_PRS).map((p) => prRef(p.number, p.title)).join(', ')}${merged.length > MAX_PRS ? ` a ${merged.length - MAX_PRS} dalších` : ''}`);
  lines.push(...actions);
  const text = [...lines, ...(runUrl ? [runUrl] : [])].join('\n');
  const detail = `Denní shrnutí ${dateInZone(now, timezone)}: sloučeno ${merged.length}, nasazení ✅ ${dep.ok} / ❌ ${dep.failed}, Agent Eval ✅ ${ev.ok} / ❌ ${ev.failed}, master-red ${redIssue ? `#${redIssue.number}` : 'ne'}`;
  return { text, detail };
}

/**
 * Today's data (in the time zone) from the GitHub API. `defaultBranch` = the base of the merged PRs, `deployWorkflows` = file names of the deploy / hosting workflows, `evalWorkflow` = optional file name
 * (null = no eval line). A read error throws — better no summary than a false one.
 */
export async function collectDay(client, { now = new Date(), timezone, defaultBranch, deployWorkflows = [], evalWorkflow = null } = {}) {
  const today = dateInZone(now, timezone);
  const isToday = (iso) => Boolean(iso) && dateInZone(new Date(iso), timezone) === today;
  const since = new Date(now.getTime() - 48 * 3600000).toISOString().slice(0, 10);
  const pulls = await client.call('GET', `/pulls?state=closed&base=${encodeURIComponent(defaultBranch)}&sort=updated&direction=desc&per_page=100`);
  const merged = pulls.filter((p) => isToday(p.merged_at)).map((p) => ({ number: p.number, title: p.title }));
  const runs = async (wf) => (await client.call('GET', `/actions/workflows/${encodeURIComponent(wf)}/runs?per_page=100&created=%3E%3D${since}`)).workflow_runs.filter((r) => r.status === 'completed' && isToday(r.created_at));
  const deploys = (await Promise.all(deployWorkflows.map(runs))).flat();
  const evals = evalWorkflow ? await runs(evalWorkflow) : [];
  const red = (await client.call('GET', `/issues?state=open&labels=${encodeURIComponent(RED_LABEL)}&per_page=20`)).filter((i) => !i.pull_request);
  return { merged, deploys, evals, redIssue: red.length ? { number: Math.min(...red.map((i) => i.number)) } : null };
}

export async function run({ client, now = new Date(), timezone, defaultBranch, deployWorkflows, evalWorkflow, dryRun = false, runUrl = '', send } = {}) {
  const parts = dayParts({ ...(await collectDay(client, { now, timezone, defaultBranch, deployWorkflows, evalWorkflow })), now, timezone, runUrl });
  // A dry run sends nothing to the channel, only the log and the run summary (the text goes into the detail).
  await send(dryRun ? '' : parts.text, { digest: true, detail: dryRun ? `${parts.text}\n${parts.detail}` : parts.detail });
  return parts;
}
