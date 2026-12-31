// Ported from <upstream> scripts/release/captain-report.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Captain summary through the `notify` adapter (and the run summary).
//   RESULTS='[…]' DEFERRED='[…]' node core/train/bin/captain-report.mjs --window noon|evening|morning|hourly [--target 13:30] [--dry-run]
//   RESULT='{…}' [CLOSED=true] node core/train/bin/captain-report.mjs --ship-workflows --pr 1
// PLAN_RISK, PLAN_TITLES, PLAN_ORDER, PLAN_WORKFLOWS: outputs of the plan (see plan.mjs). Port: sending ONLY through the adapter (`makeNotify` redacts every text first).
import { captainParts } from '#core/messages/captain.mjs';
import { shipWorkflowsMessage } from '#core/messages/window.mjs';
import { riskDetail } from '#core/risk/pr-risk.mjs';
import { readDispatchInputs } from '#core/train/dispatch-inputs.mjs';
import { parseArgs, summaryTo, runUrlOf, parseJson, clientOf, loadNotify, makeNotify, announceSettled } from './common.mjs';
import { loadTrainContext } from './context.mjs';

/** The final results of a workflow merge. Any other result settles the request only when its status was really closed: by a refusal (`closed` in the result) or by the job `close` (env CLOSED); a tap that closed nothing leaves it open. */
export const SHIP_FINAL = Object.freeze(['merged', 'deferred', 'blocked']);

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef });
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const runUrl = runUrlOf(env);
  if (flag('--ship-workflows')) {
    const result = parseJson(env.RESULT, null);
    await notify(shipWorkflowsMessage({ pr: Number(opt('--pr')) || null, result, runUrl }), { links: runUrl ? [runUrl] : [] });
    // The code of the button is read from the event file, never from `env:` or the arguments (both are in the log).
    if (SHIP_FINAL.includes(result?.status) || result?.closed === true || env.CLOSED === 'true') await announceSettled({ kind: 'workflows', nonce: readDispatchInputs(env.GITHUB_EVENT_PATH ?? '').nonce, ctx, env, deps });
    return 0;
  }
  const results = parseJson(env.RESULTS, []).map((r) => (typeof r === 'string' ? parseJson(r, null) : r)).filter((r) => r && r.n);
  const deferred = parseJson(env.DEFERRED, []);
  const dryRun = flag('--dry-run');
  // A PR from the plan without a result (dry-run, or the slot did not finish) must not be missing in the summary.
  for (const n of parseJson(env.PLAN_ORDER, [])) if (!results.some((r) => r.n === n)) results.push({ n, status: 'skipped', reason: dryRun ? 'dry-run — by se zpracovalo' : 'nezpracováno (běh skončil dřív)' });
  for (const n of parseJson(env.PLAN_WORKFLOWS, [])) if (!results.some((r) => r.n === n)) results.push({ n, status: 'skipped', reason: dryRun ? 'dry-run — šlo by na schválení (workflow)' : 'nezpracováno (cesta „workflow“ nedoběhla)' });
  // TG-1 (rule 5): the PR code (`#N CODE`) only from a title the result already carries, or from the plan (PLAN_TITLES — no API call).
  const titles = parseJson(env.PLAN_TITLES, {});
  for (const r of results.filter((x) => !x.title)) r.title = titles?.[r.n];
  const parts = captainParts({ window: opt('--window'), target: opt('--target'), results, deferred, runUrl, dryRun });
  const detail = [parts.detail, riskDetail(results, parseJson(env.PLAN_RISK, {}))].filter(Boolean).join('\n');
  // An empty captain run (nothing merged, waiting or blocked) sends no message.
  if (!parts.text) { if (detail) summaryTo(env)(detail); return 0; }
  const tag = dryRun ? '[DRY-RUN — nic se nesloučilo]\n' : '';
  await notify(`${tag}${parts.text}`, { detail: dryRun ? `${tag}${detail}` : detail, links: runUrl ? [runUrl] : [] });
  return 0;
}
