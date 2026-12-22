// Ported from <upstream> scripts/release/captain-workflows.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// The captain's "workflow" path (CAPTAIN-WF-1). Run token only (github.token); code from the PR is NOT run and CAPTAIN_WORKFLOWS_TOKEN is NEVER given to it.
//   --route --pr N   job `route`: verifies the environment (exists + default branch only; otherwise deferred with a procedure) and decides who needs the workflows identity.
//                    Outputs `proceed`, `prepare` and `finish` (default | workflows), `result`.
// Port: names (environment, secret) and `defaultBranch` come from the default-branch configuration and go into routeWorkflowsPr / deferPr.
import { deferPr } from '#core/train/captain-defer.mjs';
import { routeWorkflowsPr } from '#core/train/workflows-path.mjs';
import { parseArgs, outputsTo, runUrlOf, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const setOutputs = outputsTo(env);
  if (!flag('--route')) { console.error('Použití: captain-workflows.mjs --route --pr N'); return 2; }
  const n = Number(opt('--pr'));
  if (!Number.isInteger(n) || n <= 0) { console.error('--route potřebuje --pr N'); return 2; }
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
  const { names, defaultBranch } = ctx;
  const runUrl = runUrlOf(env);
  const r = await routeWorkflowsPr(gh, n, { names, defaultBranch });
  if (!r.proceed) {
    console.log(`#${n}: ${r.reason}`);
    if (!r.quiet) await deferPr(gh, n, runUrl, { how: 'workflows-setup', detail: r.reason, names, defaultBranch });
    setOutputs({ proceed: false, prepare: '', finish: '', result: JSON.stringify({ n, status: r.quiet ? 'skipped' : 'deferred', reason: r.quiet ? r.reason : `odloženo (workflow; ${r.reason})` }) });
    return 0;
  }
  for (const w of r.warnings) console.log(`::warning::${w}`);
  console.log(`#${n}: PR mění workflow: ${r.needs.prChanges ? 'ano' : 'ne'}, výchozí větev přináší změnu workflow: ${r.needs.masterBrings ? 'ano' : 'ne'} → prepare: ${r.prepare}, finish: ${r.finish}`);
  setOutputs({ proceed: true, prepare: r.prepare, finish: r.finish, result: JSON.stringify({ n, status: 'skipped', reason: 'před přípravou PR' }) });
  return 0;
}
