// Ported from <upstream> scripts/release/after-merge.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — VLAK-PUSH-1: after the captain merged, run the checks of the default branch.
// Library part (pure planning + dispatch through an injected client); the CLI is cli/after-merge.mjs.
// POUCENI(#567): a push made with GITHUB_TOKEN does not start `on: push` workflows; `workflow_dispatch` is allowed for GITHUB_TOKEN → after a merge the needed workflows are dispatched by hand.
// Port: the list of workflows (`names.afterMergeWorkflows`), the captain workflow (`names.captainWorkflow`) and the branch (`defaultBranch`) are DATA of the project, not constants.
// A dispatch error = a warning in the summary, the command always ends 0 (it never fails the captain).

const parse = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };

/** Job outputs (`toJSON(needs.*.outputs.result)`): an array of strings with a JSON object / array of objects / null → flat array of objects with `n`. */
export function parseResults(raw) {
  const list = Array.isArray(raw) ? raw : parse(raw, []);
  const out = [];
  for (const item of list) {
    const v = typeof item === 'string' ? parse(item, null) : item;
    for (const r of Array.isArray(v) ? v : [v]) if (r && typeof r === 'object' && r.n) out.push(r);
  }
  return out;
}

/** Plan: what to start. 0 merged → nothing; ≥ 1 (or a batch success / failure) → the whole list; dry run → nothing. */
export function planAfterMerge({ results = [], batchResult = '', dry = false, workflows = [] } = {}) {
  const merged = parseResults(results).filter((r) => r.status === 'merged').map((r) => r.n);
  // After a batch halving with a red gate the finish step may merge a green prefix → `failure` counts as "possibly merged".
  const viaBatch = ['success', 'failure'].includes(batchResult);
  if (dry) return { run: false, merged, viaBatch, workflows: [], why: 'dry-run — nic se nespouští' };
  if (!merged.length && !viaBatch) return { run: false, merged, viaBatch, workflows: [], why: 'nic nesloučeno — nic se nespouští' };
  return { run: true, merged, viaBatch, workflows: [...workflows], why: merged.length ? `sloučeno: ${merged.map((n) => `#${n}`).join(', ')}` : 'dávka doběhla (počet sloučených PR neznámý)' };
}

/** PR number from a squash commit subject (`… (#123)`), otherwise null. */
const prFromSubject = (msg) => Number(String(msg ?? '').split('\n')[0].match(/\(#(\d+)\)\s*$/)?.[1]) || null;

/** Did this run merge anything? On the branch there is, since the run's `created_at`, a commit whose subject ends with `(#N)` for N of the plan. A read error = false. */
export async function progressSince(gh, runId, order, branch) {
  try {
    const wanted = new Set((Array.isArray(order) ? order : []).map(Number));
    if (!runId || wanted.size === 0 || !branch) return false;
    const run = await gh.call('GET', `/actions/runs/${runId}`);
    if (!run?.created_at) return false;
    const commits = await gh.call('GET', `/commits?sha=${encodeURIComponent(branch)}&since=${encodeURIComponent(run.created_at)}&per_page=100`);
    return (Array.isArray(commits) ? commits : []).some((c) => wanted.has(prFromSubject(c?.commit?.message)));
  } catch {
    return false;
  }
}

/** Continue with a new captain run? Never in a dry run; never without `progress`; otherwise when a PR was deferred only for the cap (`cap`) or the batch ended `failure`. */
export function planContinue({ deferred = [], batchResult = '', dry = false, progress = false } = {}) {
  if (dry) return { dispatch: false, why: 'dry-run — bez pokračování' };
  if (!progress) return { dispatch: false, why: 'běh nic nesloučil — bez pokračování' };
  const list = Array.isArray(deferred) ? deferred : parse(deferred, []);
  const capped = (Array.isArray(list) ? list : []).filter((d) => d && d.cap === true);
  if (capped.length) return { dispatch: true, why: `po stropu zbývá ${capped.length} PR (${capped.map((d) => `#${d.number}`).join(', ')})` };
  if (batchResult === 'failure') return { dispatch: true, why: 'dávka skončila failure — po půlení mohou PR čekat' };
  return { dispatch: false, why: 'nic nečeká na pokračování' };
}

const failure = (wf, r) => `${wf}: HTTP ${r.status} ${typeof r.data === 'string' ? r.data : JSON.stringify(r.data)?.slice(0, 200)}`;

/** One dispatch of the captain workflow as an impulse (source=timer, real). An error = a warning, never an exception. */
export async function dispatchContinue(gh, { workflow, ref }) {
  try {
    const r = await gh.raw('POST', `/actions/workflows/${workflow}/dispatches`, { ref, inputs: { source: 'timer', dry_run: 'false' } });
    return r.status === 204 ? { ok: true } : { ok: false, warning: failure(workflow, r) };
  } catch (err) {
    return { ok: false, warning: `${workflow}: ${err.message}` };
  }
}

/** Dispatches every workflow at `ref`; an error of one does not stop the others. */
export async function dispatchAll(gh, workflows, ref) {
  const dispatched = [];
  const warnings = [];
  for (const wf of workflows) {
    try {
      const r = await gh.raw('POST', `/actions/workflows/${wf}/dispatches`, { ref });
      if (r.status === 204) dispatched.push(wf);
      else warnings.push(failure(wf, r));
    } catch (err) {
      warnings.push(`${wf}: ${err.message}`);
    }
  }
  return { dispatched, warnings };
}

export function summaryText(plan, { dispatched = [], warnings = [] } = {}) {
  if (!plan.run) return `Po sloučení nespuštěno nic (${plan.why}).`;
  const lines = [`Po sloučení spuštěno: ${dispatched.length ? dispatched.join(', ') : 'nic'} (${plan.why}).`];
  for (const w of warnings) lines.push(`⚠️ dispatch selhal — ${w}`);
  return lines.join('\n');
}
