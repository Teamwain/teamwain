// scripts/e2e/live/runs.mjs - T22a (#420): start a workflow of the scratch repository, find THE run it started, wait for its jobs, and judge them.
// The judging is strict on purpose: only `success` is a pass. `skipped` (the profile gate switched the job off), a missing job, a timeout and a cancelled run are all NOT green.
import { DISPATCH_RETRY_MS, E2E_DEFAULT_BRANCH, POLL, REDISPATCH_MAX } from './constants.mjs';

const enc = encodeURIComponent;
export const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** State of one expected job from the jobs of a run. @returns {'success'|'failure'|'skipped'|'cancelled'|'missing'|'running'} */
export function classifyJob(jobs, id) {
  const job = jobs.find((j) => j.name === id || j.name.startsWith(`${id} `) || j.name.startsWith(`${id} (`));
  if (!job) return 'missing';
  if (job.status !== 'completed') return 'running';
  if (job.conclusion === 'success') return 'success';
  if (job.conclusion === 'skipped') return 'skipped';
  if (job.conclusion === 'cancelled') return 'cancelled';
  return 'failure';
}

/** Dispatch with retry: a workflow file pushed a second ago answers 404 for a short while. */
export async function dispatch(api, repo, workflow, { sleep = realSleep, now = Date.now, retryMs = DISPATCH_RETRY_MS } = {}) {
  const start = now();
  let wait = 3000;
  for (;;) {
    const r = await api.request('POST', `/repos/${repo}/actions/workflows/${enc(workflow)}/dispatches`, { ref: E2E_DEFAULT_BRANCH }, { allow: [404, 422] });
    if (r.status === 204 || r.status === 200) return;
    if (now() - start + wait > retryMs) throw new Error(`workflow ${workflow} could not be dispatched (${r.status}: ${String(r.data?.message ?? '').slice(0, 120)})`);
    await sleep(wait);
    wait = Math.min(wait * 2, 15000);
  }
}

/** The run a dispatch started (or, with `event`, the one an event started - T22c: `issues` for the bootstrap): the run of this workflow on the commit we pushed, created after `since`. */
export async function findRun(api, repo, workflow, { sha, since, deadline, skip = new Set(), event = 'workflow_dispatch', sleep = realSleep, now = Date.now }) {
  let wait = POLL.firstMs;
  while (now() < deadline) {
    const r = await api.request('GET', `/repos/${repo}/actions/workflows/${enc(workflow)}/runs?event=${enc(event)}&branch=${E2E_DEFAULT_BRANCH}&per_page=20`);
    const run = (r.data?.workflow_runs ?? []).find((x) => x.head_sha === sha && !skip.has(x.id) && Date.parse(x.created_at) >= since - 5000);
    if (run) return run;
    await sleep(wait);
    wait = Math.min(Math.round(wait * POLL.factor), POLL.maxMs);
  }
  return null;
}

/**
 * Waits for the run to finish (or the deadline) and judges the expected jobs. A run that GitHub CANCELLED before any expected job existed (superseded in the concurrency group) is not a verdict
 * about the project: the workflow is dispatched again (at most `redispatch` times, never past the deadline); a cancelled run that did start its jobs is judged as `cancelled`.
 * @returns {Promise<{ url: string|null, checks: { workflow: string, job: string, state: string, url: string|null }[] }>}
 */
export async function awaitChecks(api, repo, { workflow, jobs, event = 'workflow_dispatch' }, { sha, since, deadline, sleep = realSleep, now = Date.now, redispatch = REDISPATCH_MAX }) {
  const seen = new Set();
  let from = since;
  for (let attempt = 0; ; attempt += 1) {
    const run = await findRun(api, repo, workflow, { sha, since: from, deadline, skip: seen, event, sleep, now });
    if (!run) return { url: null, checks: jobs.map((job) => ({ workflow, job, state: 'timeout', url: null })) };
    seen.add(run.id);
    const out = await waitForRun(api, repo, run, { workflow, jobs }, { deadline, sleep, now });
    if (!out.superseded || attempt >= redispatch || event !== 'workflow_dispatch' || now() >= deadline) return { url: out.url, checks: out.checks };
    await dispatch(api, repo, workflow, { sleep, now });
    from = now();
  }
}

async function waitForRun(api, repo, run, { workflow, jobs }, { deadline, sleep, now }) {
  let wait = POLL.firstMs;
  let jobList = [];
  for (;;) {
    const j = await api.request('GET', `/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
    jobList = j.data?.jobs ?? [];
    const states = jobs.map((id) => classifyJob(jobList, id));
    const noneRunning = states.every((s) => s !== 'running');
    const info = noneRunning && states.some((s) => s === 'missing') ? await runInfo(api, repo, run.id) : null;
    const finished = noneRunning && (states.every((s) => s !== 'missing') || info.status === 'completed');
    const result = (list) => ({ url: run.html_url ?? null, checks: jobs.map((job, i) => ({ workflow, job, state: list[i], url: jobUrl(jobList, job) ?? run.html_url ?? null })) });
    if (finished) return { ...result(states), superseded: info?.conclusion === 'cancelled' && states.every((s) => s === 'missing') };
    if (now() >= deadline) return { ...result(states.map((s) => (s === 'running' || s === 'missing' ? 'timeout' : s))), superseded: false };
    await sleep(wait);
    wait = Math.min(Math.round(wait * POLL.factor), POLL.maxMs);
  }
}

const jobUrl = (jobs, id) => jobs.find((j) => j.name === id || j.name.startsWith(`${id} `))?.html_url ?? null;
/** A job that is not in the list yet may still appear (the run is not completed); once the run is completed it never will. */
async function runInfo(api, repo, id) {
  const r = await api.request('GET', `/repos/${repo}/actions/runs/${id}`);
  return { status: r.data?.status, conclusion: r.data?.conclusion ?? null };
}
