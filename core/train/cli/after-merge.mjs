// Ported from <upstream> scripts/release/after-merge.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — VLAK-PUSH-1 CLI: after the captain merged, start the checks of the default branch.
//   RESULTS='["{\"n\":1,\"status\":\"merged\"}", ...]' BATCH_RESULT=skipped GH_TOKEN=… GITHUB_REPOSITORY=owner/repo [DEFERRED=… PLAN_ORDER=… GITHUB_RUN_ID=…] node core/train/bin/after-merge.mjs [--dry-run] [--github-output]
// Outputs: summary → $GITHUB_STEP_SUMMARY, `dispatched` (JSON array of workflow files) → $GITHUB_OUTPUT. ALWAYS exit 0 (a dispatch error is a warning; it never fails the captain).
// Fail closed: the default branch, the workflow list and the captain workflow come from the train context; without it NOTHING is dispatched (a warning).
import { appendFileSync } from 'node:fs';
import { planAfterMerge, progressSince, planContinue, dispatchContinue, dispatchAll, summaryText } from '#core/train/after-merge.mjs';
import { afterNames, DEFAULT_TRAIN_NAMES } from '#core/train/names.mjs';
import { parseArgs, clientOf, outputsTo, parseJson } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { tryContext } from './window-common.mjs';

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const log = deps.log ?? console.log;
  const dry = flag('--dry-run') || env.DRY === 'true';
  const gh = clientOf(deps, env);
  const loaded = await tryContext(loadTrainContext, { gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const results = parseJson(env.RESULTS, []);
  let outcome = { dispatched: [], warnings: [] };
  let text;
  let plan = { run: false, why: 'dry-run — nic se nespouští' };
  const names = loaded.ctx ? afterNames(loaded.ctx.cfg) : { ok: false, reason: loaded.error };
  if (!loaded.ctx || !names.ok || loaded.ctx.mergeBlocked) {
    // Nothing is dispatched on an unreadable context or a checkout config that differs from the default branch (the hourly slot stays the backup).
    text = `⚠️ po sloučení se nic nespouští — ${loaded.ctx ? names.ok ? loaded.ctx.mergeBlocked : names.reason : loaded.error}`;
  } else {
    const { defaultBranch, names: tn } = loaded.ctx;
    plan = planAfterMerge({ results, batchResult: env.BATCH_RESULT, dry, workflows: names.names.afterMergeWorkflows });
    if (plan.run) { try { outcome = await dispatchAll(gh, plan.workflows, defaultBranch); } catch (err) { outcome.warnings.push(err.message); } }
    // KAPITAN-PLOVOUCI: continue after the cap (at most once per run; an error = ⚠️ in the summary).
    let contLine = dry ? '' : 'Pokračování po stropu: ne.';
    if (!dry) {
      try {
        const progress = await progressSince(gh, env.GITHUB_RUN_ID, parseJson(env.PLAN_ORDER, []), defaultBranch);
        const cont = planContinue({ deferred: parseJson(env.DEFERRED, []), batchResult: env.BATCH_RESULT, dry, progress });
        if (cont.dispatch) {
          const sent = await dispatchContinue(gh, { workflow: (tn ?? DEFAULT_TRAIN_NAMES).captainWorkflow, ref: defaultBranch });
          contLine = sent.ok ? `Pokračování po stropu: spuštěn další běh kapitána (source=timer) — ${cont.why}.` : `⚠️ pokračování po stropu selhalo — ${sent.warning}`;
        } else contLine = `Pokračování po stropu: ne (${cont.why}).`;
      } catch (err) { contLine = `⚠️ pokračování po stropu: ${err.message}`; }
    }
    text = [summaryText(plan, outcome), contLine].filter(Boolean).join('\n');
  }
  log(text);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Po sloučení\n\n${text.replace(/\n/g, '\n\n')}\n`);
  if (flag('--github-output')) outputsTo(env)({ dispatched: JSON.stringify(outcome.dispatched) });
  return 0;
}
