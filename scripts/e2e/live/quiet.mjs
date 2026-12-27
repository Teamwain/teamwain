// scripts/e2e/live/quiet.mjs - T28a (#465): "a new repository from the template is QUIET": right after the first commit (the push that stands for "Use this template") there is no red run and no new issue
// (before: master-health opened the issue "master-red" and four workflows were red, so a beginner saw "broken" before doing anything). The caller waits at most BEGINNER_QUIET_MS and judges only what
// GitHub itself reports: runs of the pushed commit (red = failure / timed_out / startup_failure; cancelled and skipped are not red) and issues created since the push (a pull request is not an issue).
import { BEGINNER_QUIET, BEGINNER_QUIET_MS, BEGINNER_QUIET_SETTLE_MS, POLL } from './constants.mjs';

const RED = new Set(['failure', 'timed_out', 'startup_failure']);
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{ request: Function }} api
 * @param {{ sha: string, since: number, sleep?: Function, now?: () => number, windowMs?: number, settleMs?: number }} o `since` = the clock (ms) of the push
 * @returns {Promise<{ state: 'success'|'failure', check: { workflow: string, job: string, state: string, url: string|null }, problems: string[] }>}
 */
export async function awaitQuiet(api, repo, { sha, since, sleep = realSleep, now = Date.now, windowMs = BEGINNER_QUIET_MS, settleMs = BEGINNER_QUIET_SETTLE_MS }) {
  const end = now() + windowMs;
  let settledSince = null;
  let wait = POLL.firstMs;
  const problems = [];
  let url = null;
  for (;;) {
    const runs = (await api.request('GET', `/repos/${repo}/actions/runs?head_sha=${encodeURIComponent(sha)}&per_page=100`)).data?.workflow_runs ?? [];
    const issues = ((await api.request('GET', `/repos/${repo}/issues?state=all&since=${new Date(since - 5000).toISOString()}&per_page=100`)).data ?? [])
      .filter((i) => !i.pull_request && Date.parse(i.created_at) >= since - 5000);
    problems.length = 0;
    for (const r of runs) if (RED.has(r.conclusion)) { problems.push(`red run "${r.name}" (${r.conclusion})`); url ??= r.html_url ?? null; }
    for (const i of issues) { problems.push(`a new issue "${String(i.title).slice(0, 80)}"`); url ??= i.html_url ?? null; }
    if (problems.length) break; // one red run or one issue is enough: there is nothing to wait for
    const busy = runs.some((r) => r.status !== 'completed');
    if (runs.length && !busy) { settledSince ??= now(); if (now() - settledSince >= settleMs) break; } else settledSince = null;
    if (now() >= end) break;
    await sleep(wait);
    wait = Math.min(Math.round(wait * POLL.factor), POLL.maxMs);
  }
  const state = problems.length ? 'failure' : 'success';
  return { state, problems: [...problems], check: { ...BEGINNER_QUIET, state, url } };
}
