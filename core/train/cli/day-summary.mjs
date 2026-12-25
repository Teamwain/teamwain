// Ported from <upstream> scripts/release/day-summary.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — TG-MENE-1 CLI: the daily summary of the train.
//   GH_TOKEN=… GITHUB_REPOSITORY=… EVENT=schedule|workflow_dispatch DRY_RUN=true|false node core/train/bin/day-summary.mjs
// Reads only the GitHub API; the time zone, the default branch and the workflow names come from the release-train data of the DEFAULT branch (cli/context.mjs). An unreadable context = an error
// (exit 1): better no summary than one with a guessed zone. A failure of the channel never fails the command.
import { run, inDayWindow, DAY_SUMMARY_AT, DAY_SUMMARY_TOLERANCE_MIN } from '#core/train/day-summary.mjs';
import { groupWorkflows } from '#core/train/dispatch-deploy.mjs';
import { dayNames } from '#core/train/names.mjs';
import { clientOf, loadNotify, makeNotify, runUrlOf, summaryTo } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const log = deps.log ?? console.log;
  const now = deps.now?.() ?? new Date();
  const client = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh: client, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const timezone = ctx.cfg.timezone ?? ctx.project.project.timezone;
  if (typeof timezone !== 'string' || !timezone) throw new Error('chybí timezone (release-train data ani project.timezone)');
  if (env.EVENT === 'schedule' && !inDayWindow(now, timezone)) {
    log(`Mimo okno denního shrnutí (${DAY_SUMMARY_AT} + ${DAY_SUMMARY_TOLERANCE_MIN} min, ${timezone}) — druhý cron kvůli letnímu času, nic se neděje.`);
    return 0;
  }
  const day = dayNames(ctx.cfg);
  if (!day.ok) throw new Error(`release-train: ${day.reason}`);
  const dryRun = env.DRY_RUN === 'true';
  const channel = makeNotify(await loadNotify(ctx.project, deps));
  // Upstream semantics: the TEXT is the message, the DETAIL is only for the log / the run summary, an empty text sends nothing. `makeNotify` would send a message that has only a detail
  // (and append the detail to a real message), so the detail is logged here and only a non-empty text of a live run goes to the channel.
  const notify = async (text, { detail = '' } = {}) => {
    if (detail) { log(`${dryRun ? '[DRY-RUN] ' : ''}${detail}`); summaryTo(env)(`${dryRun ? '[DRY-RUN] ' : ''}${detail}`); }
    return dryRun || !text ? { sent: false } : channel(text);
  };
  await run({ client, now, timezone, defaultBranch: ctx.defaultBranch, deployWorkflows: groupWorkflows(ctx.cfg), evalWorkflow: day.names.evalWorkflow,
    dryRun, runUrl: runUrlOf(env), send: notify });
  return 0;
}
