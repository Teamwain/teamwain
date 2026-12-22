// Ported from <upstream> scripts/release/lib/window-run.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — helpers of the deploy window (pure parts + dispatch / wait over an injected GitHub client).
// Port generalisation: the ref and the branch of the dispatch is the project's DEFAULT BRANCH (upstream `master` hard-coded), passed in by the caller from the train context.
// NOT ported here: `lastSuccessfulRun`, `hostingChanged` (upstream re-exports them from after.mjs) — the hosting decision is T2c3b.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Does the workflow declare the input `name:`? (An undeclared input would be rejected by the workflow_dispatch API with 422.) */
export const declaresInput = (yamlText, name) => new RegExp(`^      ${name}:`, 'm').test(yamlText);

/** Dispatch inputs as strings (the API wants strings). */
export function deployInputs({ only, cfg, workflowText }) {
  if (!/^[A-Za-z0-9_,]+$/.test(only)) throw new Error('Neplatný seznam funkcí z plánu.');
  const inputs = { codebase: 'all', only, dry_run: 'false', include_critical: String(cfg.deploy.includeCritical) };
  if (declaresInput(workflowText, 'mode')) inputs.mode = cfg.deploy.mode;
  if (declaresInput(workflowText, 'auto')) inputs.auto = 'true';
  return inputs;
}

/** A usable default branch name for the API path / query (the caller got it from the validated train context); anything else throws (fail closed: no dispatch). */
export function requireBranch(branch) {
  if (typeof branch !== 'string' || !/^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]+(?<![./])$/.test(branch)) throw new Error('chybí platná výchozí větev (defaultBranch) — nic se nedispatchuje');
  return branch;
}

/**
 * Path of the run listing for pairing a dispatch: filter `created` (from t0 − 60 s) + 100 per page, so the target run never falls on page 2.
 * POUCENI(#1575): the cause of V27 is unverified — paging was ruled out by the data of 21 Nov (the run appeared 4 s after the dispatch); the filter is harmless, the diagnostics is in findDispatchedRunWithin.
 */
export function dispatchRunsPath(workflow, t0Ms, branch, lookbackMs = 60_000) {
  const since = new Date(t0Ms - lookbackMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `/actions/workflows/${workflow}/runs?event=workflow_dispatch&branch=${encodeURIComponent(requireBranch(branch))}&per_page=100&created=${encodeURIComponent(`>=${since}`)}`;
}

/** Which run came from our dispatch: the oldest workflow_dispatch run created after `t0` (with a small clock tolerance). */
export function findDispatchedRun(runs, t0Ms, skewMs = 15_000) {
  return runs.filter((r) => r.event === 'workflow_dispatch' && Date.parse(r.created_at) >= t0Ms - skewMs)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] ?? null;
}

/** Dispatch of a workflow on the default branch. `gh` is injected: a test never starts a real workflow. */
export async function dispatchWorkflow(gh, workflow, inputs, branch) {
  const r = await gh.raw('POST', `/actions/workflows/${workflow}/dispatches`, { ref: requireBranch(branch), inputs });
  if (r.status !== 204) throw new Error(`dispatch ${workflow} selhal (HTTP ${r.status}: ${JSON.stringify(r.data)?.slice(0, 300)})`);
}

/**
 * Finds the run after a dispatch and waits for its end. @returns { run, conclusion, minutes }
 * Since T8-2 neither the window nor the hotfix calls it (they do not wait, see dispatch-deploy.mjs); it stays for the rollback (#45), which builds on it.
 */
export async function waitForDispatchedRun(gh, workflow, t0Ms, { branch, findMs = 5 * 60_000, waitMs = 90 * 60_000, pollMs = 30_000, sleepFn = sleep, now = Date.now } = {}) {
  let run = null;
  const tFind = now();
  while (!run && now() - tFind < findMs) {
    const data = await gh.call('GET', dispatchRunsPath(workflow, t0Ms, branch));
    run = findDispatchedRun(data.workflow_runs, t0Ms);
    if (!run) await sleepFn(pollMs / 3);
  }
  if (!run) return { run: null, conclusion: 'nenalezen', minutes: 0 };
  while (run.status !== 'completed' && now() - t0Ms < waitMs) {
    await sleepFn(pollMs);
    run = await gh.call('GET', `/actions/runs/${run.id}`);
  }
  const conclusion = run.status === 'completed' ? run.conclusion : 'timeout';
  return { run, conclusion, minutes: Math.round((now() - t0Ms) / 60000) };
}

export async function failedJobs(gh, runId) {
  const jobs = await gh.paginate(`/actions/runs/${runId}/jobs`);
  return jobs.filter((j) => j.conclusion === 'failure').map((j) => j.name);
}
