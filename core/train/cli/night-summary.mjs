// Ported from <upstream> scripts/release/night-summary.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — NOC-1 CLI: the morning summary of the night shift.
//   GH_TOKEN=… GITHUB_REPOSITORY=… EVENT=schedule|workflow_dispatch DRY_RUN=true|false node core/train/bin/night-summary.mjs
// Only the queue's own functions are used (core/queue, not changed here). The work queue + the project config come from the checkout (as in core/queue); the budget of paid minutes
// from the release-train data of the DEFAULT branch (`actionsBudgetUsd`). An unreadable train context = no budget line (the summary itself still runs).
import { run, inSummaryWindow } from '#core/train/night-summary.mjs';
import { estimateActionsMinutes, budgetFrom } from '#core/train/actions-minutes.mjs';
import { runMinutesWatch } from '#core/train/minutes-watch-run.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { clientOf, loadNotify, makeNotify, runUrlOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { tryContext } from './window-common.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const log = deps.log ?? console.log;
  const config = deps.workQueue ?? loadWorkQueue(deps.root);
  const now = deps.now?.() ?? new Date();
  if (env.EVENT === 'schedule' && !inSummaryWindow(now, config)) {
    log(`Mimo okno souhrnu (${config.nightShift.summary.at} + ${config.nightShift.summary.toleranceMin} min, ${config.timezone}) — druhý cron kvůli letnímu času, nic se neděje.`);
    return 0;
  }
  const client = clientOf(deps, env);
  const loaded = await tryContext(deps.loadTrainContext ?? loadTrainContext, { gh: client, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const notify = makeNotify(await loadNotify(loaded.ctx?.project, deps));
  await run({ client, config, now, dryRun: env.DRY_RUN === 'true', runUrl: runUrlOf(env), send: notify,
    budgetUsd: budgetFrom(loaded.ctx?.cfg), minutes: (c, n) => estimateActionsMinutes(c, n) });
  // T69h: monthly quota watch (variant B, own measurement); never fails the summary.
  if (loaded.ctx?.cfg) await runMinutesWatch({ client, cfg: loaded.ctx.cfg, project: loaded.ctx.project, now, dryRun: env.DRY_RUN === 'true', runUrl: runUrlOf(env), send: notify, log });
  return 0;
}
