// Ported from <upstream> deploy/server/release-timer/dispatch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — the server timer of the release train (TRAIN-TIMER-1).
// Calls the GitHub API `workflow_dispatch` of the captain / window workflow with `source=timer`, `dry_run=false`. No dependency but Node ≥ 20 and its built-in fetch.
//
//   node release-timer-cli.mjs captain|window|captain-event [--test] [--print]
//     captain-event  reads runs, PRs, labels and head statuses (GET only), asks captainEventDue (core/train/captain-event.mjs) and only when due sends the same dispatch as `captain`;
//                    otherwise one journal line and exit 0. A read error = nothing (fail closed, the hourly slot is the backup). See release-timer-event.mjs for the self-repair rules.
//     --test         dry_run=true, source=manual (the guard does not watch the window, nothing is merged or deployed); the duplicate check is skipped
//     --print        print what would be sent (no token, no network)
//
// Idempotence: when a run of the same workflow for the same window (day + noon / evening) already runs or waits, nothing is done (exit 0).
// VLAK-HODINY-1: an hourly captain slot is NOT dispatched while the deploy window or the merge of workflow PRs runs or waits (the group `release-train` keeps one pending run: a waiting
// captain would cancel a waiting window or vice versa); a failed check skips the slot (the event takes the missed slot when the blocker ends). The noon / evening captain is skipped while an hourly one runs.
// Exit codes: 0 = sent (204) or skipped on purpose, 1 = GitHub / network failed (HTTP ≠ 204), 2 = configuration error (token, arguments).
import { findActiveRun, findBusyRun, pragueNow, runWindow } from '#core/train/window.mjs';
import { briefOf, githubReader, readToken, TimerExit } from './release-timer-api.mjs';
import { QUEUE_ALERT_MIN, TARGETS, timerWorkflows } from './release-timer-config.mjs';
import { ageMin, evaluateEvent, sinceDay } from './release-timer-event.mjs';
import { githubAddresses } from '#core/github/host.mjs';

const MS_DAY_LOOKBACK = (now) => sinceDay(now);

/** A captain that only waits in the queue (no job in progress) 90–150 min → one message (the window 90–150 min = exactly one hourly slot, no state on disk). */
async function queueAlert(ctx, run) {
  const age = ageMin(ctx.now, run.created_at);
  if (!(age >= QUEUE_ALERT_MIN && age < QUEUE_ALERT_MIN + 60)) return;
  try {
    if ((await ctx.r.jobsOf(run.id)).some((j) => j?.status === 'in_progress')) return;
  } catch (err) { ctx.log.error(`dispatch: queue message not sent (${err.code ?? err.name})`); return; }
  await ctx.notify(`🟠 The captain has waited in the queue for ${age} min (run ${Number(run.id)}) — do nothing, it repeats by itself`, 'queue');
}

/** Idempotence for the noon / evening / window targets. Returns true when the dispatch must be skipped. */
async function alreadyServed(ctx, target) {
  const { now, train, base, r } = ctx;
  const win = runWindow(now, train, target.kind);
  if (!win) return false;
  try {
    const res = await r.fetchImpl(`${base}/runs?per_page=100&created=${encodeURIComponent(`>=${MS_DAY_LOOKBACK(now)}`)}`, { headers: r.headers });
    if (!res.ok) { ctx.log.error(`dispatch: the check of running runs failed (HTTP ${res.status}), continuing without it`); return false; }
    const list = (await res.json()).workflow_runs;
    const active = findActiveRun(list, win, train, target.kind);
    if (active) {
      ctx.log.info(`dispatch: ${ctx.targetWorkflow} already ${active.status === 'in_progress' ? 'runs' : 'waits'} for the window ${win.date} ${win.window} (run ${active.id}), nothing is started — skipped, run ${active.id} since ${pragueNow(new Date(active.created_at), train.timezone).hhmm}`);
      if (target.kind === 'captain') await queueAlert(ctx, active);
      return true;
    }
    // VLAK-HODINY-1: the noon / evening captain would wait behind a running hourly one and the window (one pending run in the group) would cancel it; better not to start it.
    const hourly = target.kind === 'captain' && win.window !== 'hourly' ? findActiveRun(list, { date: win.date, window: 'hourly' }, train, 'captain') : null;
    if (hourly) {
      ctx.log.info(`dispatch: the captain ${win.window} was skipped — the hourly captain ${hourly.status === 'in_progress' ? 'runs' : 'waits'} (run ${hourly.id}); the PR is merged in the next hourly slot`);
      return true;
    }
  } catch (err) { ctx.log.error(`dispatch: the check of running runs failed (${err.message}), continuing without it`); }
  return false;
}

/** VLAK-HODINY-1: the hourly slot waits while the window or the merge of workflow PRs runs. Returns true when the slot must be skipped. */
async function hourlyBlocked(ctx) {
  for (const wf of ctx.wf.blockers) {
    let busy;
    try {
      const res = await ctx.r.fetchImpl(`${ctx.api}/repos/${ctx.repo}/actions/workflows/${wf}/runs?per_page=100&created=${encodeURIComponent(`>=${MS_DAY_LOOKBACK(ctx.now)}`)}`, { headers: ctx.r.headers });
      if (!res.ok) { ctx.log.error(`dispatch: the hourly captain was skipped — the check of ${wf} failed (HTTP ${res.status})`); return true; }
      busy = findBusyRun((await res.json()).workflow_runs);
    } catch (err) { ctx.log.error(`dispatch: the hourly captain was skipped — the check of ${wf} failed (${err.message})`); return true; }
    if (busy) { ctx.log.info(`dispatch: the hourly captain was skipped — ${wf} ${busy.status === 'in_progress' ? 'runs' : 'waits'} (run ${busy.id}), the next slot is in an hour`); return true; }
  }
  return false;
}

/**
 * @param {{ argv: string[], env?: object, project: object, values: object, train: object, notify?: Function, fetchImpl?: Function, log?: { info, error } }} o
 *   `project` = validated teamwain.config.json, `values` = timerValues(project), `train` = the release-train data, `notify(text, what, { silent })` = the notify channel (a failure never throws)
 * @returns {Promise<number>} the exit code
 */
export async function runTimer({ argv, env = {}, project, values, train, notify = async () => {}, fetchImpl = fetch, log = { info: console.log, error: console.error } }) {
  const name = argv.find((a) => !a.startsWith('--'));
  const target = TARGETS[name];
  const testMode = argv.includes('--test');
  try {
    if (!target) throw new TimerExit(2, `the first argument must be ${Object.keys(TARGETS).join(' | ')}`);
    const wf = timerWorkflows(train);
    const repo = env.GITHUB_REPOSITORY || project.project.repo;
    const api = (env.GITHUB_API_URL || githubAddresses().api).replace(/\/$/, '');
    const ref = env.TEAMWAIN_RELEASE_REF || project.project.defaultBranch;
    const targetWorkflow = target.nameKey === 'windowWorkflow' ? wf.window : wf.captain;
    const base = `${api}/repos/${repo}/actions/workflows/${targetWorkflow}`;
    const body = { ref, inputs: testMode ? { dry_run: 'true', source: 'manual' } : { dry_run: 'false', source: 'timer' } };
    const now = env.TEAMWAIN_RELEASE_NOW ? new Date(env.TEAMWAIN_RELEASE_NOW) : new Date();
    if (Number.isNaN(now.getTime())) throw new TimerExit(2, `TEAMWAIN_RELEASE_NOW is not a valid date: ${env.TEAMWAIN_RELEASE_NOW}`);
    if (argv.includes('--print')) { log.info(`POST ${base}/dispatches\n${JSON.stringify(body)}`); return 0; }
    const tokenFile = env.TEAMWAIN_RELEASE_TOKEN_FILE || values.tokenFile;
    const token = readToken(tokenFile, { warn: log.error });
    const r = { ...githubReader({ api, repo, token, fetchImpl }), fetchImpl };
    const brief = briefOf(token);
    const say = (text, what, opts) => notify(text, what, opts).then((res) => log.info(res?.sent ? `dispatch: notify — ${text.split('\n')[0]}` : `dispatch: notify (${what}) not sent`), (err) => log.error(`dispatch: message (${what}) not sent (${err?.code ?? err?.name})`));
    const ctx = { r, api, repo, base, train, wf, workflows: wf, targetWorkflow, now, values, notify: say, brief, log };
    if (target.event) {
      const d = await evaluateEvent(ctx);
      if (!d.due) { log.info(`dispatch: captain on event — nothing (${d.reason})`); return 0; }
      log.info(`dispatch: captain on event — ${d.reason}`);
    } else if (!testMode) {
      if (await alreadyServed(ctx, target)) return 0;
      if (target.kind === 'captain' && runWindow(now, train, 'captain')?.window === 'hourly' && await hourlyBlocked(ctx)) return 0;
    }
    let res;
    try {
      res = await fetchImpl(`${base}/dispatches`, { method: 'POST', headers: { ...r.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (err) { throw new TimerExit(1, `${targetWorkflow}: network failed (${err.message})`); }
    if (res.status !== 204) throw new TimerExit(1, `${targetWorkflow}: GitHub answered HTTP ${res.status} (expected 204): ${brief(await res.text())}`);
    log.info(`dispatch: ${targetWorkflow} sent (HTTP 204, ref=${ref}, ${testMode ? 'test dry_run=true source=manual' : 'dry_run=false source=timer'})`);
    return 0;
  } catch (err) {
    if (err instanceof TimerExit) { log.error(`dispatch: ${err.message}`); return err.code; }
    throw err;
  }
}
