// Ported from <upstream> scripts/release/window-guard.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Decides whether this run of the workflow counts (logic: core/train/window-guard.mjs).
// Reads the clock and the job environment; goes to the network only with a warning to the notification channel when a valid cron came late. The release-train data come from the DEFAULT BRANCH (cli/context.mjs).
//   KIND=captain|deploy EVENT=schedule|workflow_dispatch DRY_RUN=true|false ENABLED=true|… [ENABLED_VARIABLE=<its name>] MORNING_ENABLED=true|… SOURCE=manual|timer \
//   SCHEDULE='30 11 * * *' [SCHEDULE_TIMEZONE=Europe/Prague, missing = UTC] RUN_CREATED_AT=2026-10-09T09:41:00Z [RUNS_FILE= BUSY_CHECK=ok BUSY_FILE= BRAKE_CHECK=ok BRAKE_ISSUES=] node core/train/bin/window-guard.mjs --github-output
// Outputs: `go`, `event`, `window` (noon|evening|wHHMM|morning|hourly|manual), `target`, `late`, `tap`, `reason`.
import { readFileSync } from 'node:fs';
import { decideAll, LABEL } from '#core/train/window-guard.mjs';
import { CAPTAIN_VARIABLE, partIsOn, switchOf } from '#core/config/takeover.mjs';
import { parseArgs, outputsTo, summaryTo, clientOf, loadNotify, makeNotify, runUrlOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

const readJson = (file, pick) => { try { return pick(JSON.parse(readFileSync(file, 'utf8'))); } catch { return null; } };
/** Runs of a workflow from the API (list runs) saved by a bash step; no file / broken JSON = null (the dedupe is skipped). */
const loadRuns = (file) => (file ? readJson(file, (j) => j.workflow_runs ?? []) : null);
/** Blockers (deploy window, workflow merge) that did not finish (NDJSON from a bash step); null = unreadable. */
const loadBusy = (file) => { try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return null; } };
/** Open `platform-brake` issues from a bash step; null = unreadable. */
const loadBrake = (file) => readJson(file, (list) => (Array.isArray(list) ? list : null));

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const kind = env.KIND;
  const dry = env.DRY_RUN === 'true';
  // T94j: a taken-over project runs live only by its own switch and only a part that is in the settings of the default branch; an old caller that still reads the common switch counts as off
  const part = kind === 'deploy' ? 'deploy' : 'merge';
  const variable = switchOf(ctx.project, part);
  const enabled = env.ENABLED === 'true' && (env.ENABLED_VARIABLE || CAPTAIN_VARIABLE) === variable && partIsOn(ctx.project, part);
  const input = {
    kind, event: env.EVENT, source: env.SOURCE || 'manual', dry, enabled, variable, morningEnabled: env.MORNING_ENABLED === 'true',
    schedule: env.SCHEDULE, scheduleZone: env.SCHEDULE_TIMEZONE, createdAt: env.RUN_CREATED_AT, now: deps.now ?? new Date(), runs: loadRuns(env.RUNS_FILE),
    busy: { busyCheck: env.BUSY_CHECK, busy: env.BUSY_CHECK ? loadBusy(env.BUSY_FILE) : null },
    brake: { brakeCheck: env.BRAKE_CHECK, issues: env.BRAKE_CHECK ? loadBrake(env.BRAKE_ISSUES) : null },
  };
  const d = decideAll(input, ctx.cfg);
  console.log(`${d.go ? '✅' : '⏭️'} ${kind}: ${d.reason}`);
  if (d.late) {
    console.log(`::warning::${kind}: ${d.reason}`);
    const url = runUrlOf(env);
    // TG-1: one line with the verdict and the action + the run link; the reason (lateness, plan) only in the run summary.
    summaryTo(env)(`### ${LABEL[kind]}\n${d.reason}`);
    const notify = makeNotify(await loadNotify(ctx.project, deps));
    await notify([`🟡 ${LABEL[kind]} se nespustil včas (${d.timer ? 'časovač serveru spustil běh mimo okno' : 'GitHub cron přišel pozdě'}), běh se přeskočil → spusťte ručně: Actions → Run workflow (dry_run=false)`, url].filter(Boolean).join('\n'), { detail: d.reason, level: 'warn' });
  } else if (!d.go) console.log(`::${d.blocked && d.window !== 'hourly' ? 'warning' : 'notice'}::${kind}: ${d.reason}`);
  if (flag('--github-output')) { const { timer, ...out } = d; outputsTo(env)(out); }
  return 0;
}
