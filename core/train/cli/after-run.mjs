// Ported from <upstream> scripts/release/after-run.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the job `after` of the deploy workflow (T8-1): summary of the run →
// decision about hosting → dispatch of hosting WITHOUT waiting → notification. Runs on a hosted runner (contents: read, actions: write), without cloud identity, build or npm.
// Only for origin=window|hotfix; origin=manual = nothing happens.
//   GH_TOKEN=… GITHUB_REPOSITORY=… GITHUB_SHA=… GITHUB_REF=… GITHUB_RUN_ID=… ORIGIN=window|hotfix CONTEXT='{"window":"noon"}' TRIGGERING_ACTOR=… DRY_RUN=true|false \
//   ONLY=a,b DEPLOYED=a,b DEPLOY_RESULT=… RECORDS_RESULT=… RECORDS_MERGE=merged|waiting RECORDS_PR_URL=… SMOKE_RESULT=… ROLLBACK_RESULT=… \
//   WINDOW_MANUAL='x (důvod) · y (důvod)' WINDOW_ALERT='' WINDOW_WARNING='' RULES_DRIFT='…' RULES_DRIFT_ERROR=true|false node core/train/bin/after-run.mjs
// Exit 1 only when the work of THIS job failed (invalid origin / context, a hosting dispatch error, the halt issue after a rollback). A failed deploy is visible on its own jobs.
//
// Port: the default branch, the repo, the hosting, the deploy workflow and the group name come from the train context (`loadTrainContext`) and the deploy adapter, never from constants.
// FAIL CLOSED: an unreadable / invalid context = no hosting, no probe, no rules dry run, no wave marker. `mergeBlocked` (the checkout config differs from the default branch) =
// NOTHING is dispatched or written, EXCEPT the `release-halt` issue after a rollback: a missing brake is the dangerous direction (the issue is data-independent of the config).
import { windowMessage } from '#core/messages/window.mjs';
import { contextErrorMessage, contextErrorDetail, summaryParts, rollbackLine } from '#core/messages/after.mjs';
import { ORIGINS, HOSTING_ORIGINS, WAITING_STATUSES, waitingInGroup, holdForQueue, combineHostingDispatches, validateContext, runConclusion, failedJobLabels, decideHosting, lastSuccessfulRun, deployedSha, splitManual, rollbackOutcomeOf } from '#core/train/after.mjs';
import { dispatchWorkflow } from '#core/train/window-run.mjs';
import { decideProbe } from '#core/train/probe.mjs';
import { alertPayload, postAlert } from '#core/train/rollback-alert.mjs';
import { parseWaveLine, openWave, closeWave } from '#core/train/wave.mjs';
import { afterNames, DEFAULT_TRAIN_NAMES } from '#core/train/names.mjs';
import { groupName } from '#core/train/dispatch-deploy.mjs';
import { hostingTargets } from '#core/train/hosting.mjs';
import { clientOf, loadNotify, makeNotify, runUrlOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { loadDeploy, adapterCtx, tryContext } from './window-common.mjs';

const short = (err, n = 200) => String(err?.message ?? err).slice(0, n);
const tri = (v) => (v ? v === 'true' : undefined);

export async function main({ argv: _argv, env, deps = {} }) {
  const log = deps.log ?? console.log;
  const origin = env.ORIGIN ?? 'manual';
  const dryRun = env.DRY_RUN !== 'false';
  const jobs = { deploy: env.DEPLOY_RESULT ?? 'skipped', records: env.RECORDS_RESULT || 'skipped', smoke: env.SMOKE_RESULT || 'skipped', rollback: env.ROLLBACK_RESULT || 'skipped' };
  const runUrl = runUrlOf(env);
  if (!ORIGINS.includes(origin)) { console.error(`::error::Neznámý origin ${JSON.stringify(origin)}.`); return 1; }
  if (origin === 'manual') { log('origin=manual: souhrn a hosting řeší volající — nic nedělám.'); return 0; }

  const gh = clientOf(deps, env);
  const loaded = await tryContext(loadTrainContext, { gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const tctx = loaded.ctx ?? null;
  const notify = makeNotify(await loadNotify(tctx?.project, deps));
  const conclusion = runConclusion(jobs);
  const ctx = validateContext(env.CONTEXT, { origin, config: tctx?.cfg ?? null });
  const names = tctx ? { ...DEFAULT_TRAIN_NAMES, ...tctx.names } : DEFAULT_TRAIN_NAMES;
  let rc = 0;

  // Rollback happened (job rollback success / failure) → an issue with the label release-halt = the brake for the next windows. Created BEFORE the context check:
  // the brake must not be missing just because the summary cannot be built. An error = exit 1 + a notification.
  const rbOutcome = rollbackOutcomeOf(jobs.rollback);
  let rollbackIssue = null;
  let rollbackAlertError = '';
  if (rbOutcome !== 'none') {
    try {
      const payload = alertPayload({ docs: names.docs, outcome: rbOutcome, origin, window: ctx.value.window ?? null, reason: ctx.value.reason ?? null, runUrl,
        only: env.ONLY ?? '', failedJobs: failedJobLabels(jobs), conclusion, sha: env.GITHUB_SHA?.slice(0, 12) ?? null });
      rollbackIssue = await postAlert(gh, payload);
      log(`Rollback (${rbOutcome}): issue #${rollbackIssue} (štítek release-halt).`);
    } catch (err) {
      log(`::error::Issue release-halt se nepodařilo založit: ${err.message}`);
      rollbackAlertError = short(err);
      rc = 1;
    }
  }

  if (!ctx.ok || !tctx) {
    // Fail closed: without a valid context (or a readable train config) hosting is not started; the notification still says how the functions ended (and the rollback).
    const errors = ctx.ok ? [`konfigurace vlaku nečitelná: ${loaded.error}`] : ctx.errors;
    await notify(contextErrorMessage({ origin, rollback: rollbackLine(rbOutcome, { issueNumber: rollbackIssue }), runUrl }), { detail: contextErrorDetail({ errors, conclusion }) });
    return 1;
  }
  if (tctx.mergeBlocked) {
    // Port fix (review PR #75): like `release-halt`, the big-wave BRAKE does not depend on the config — a real window with a remainder opens the
    // marker even here (never closes it): a missing brake is worse than an extra write (POUCENI #650).
    const waveBlocked = origin === 'window' && !dryRun ? parseWaveLine(env.WINDOW_WARNING) : null;
    if (waveBlocked) {
      try { log(`Velká vlna: zbytek ${waveBlocked.rest} kroků — značka issue #${await openWave(gh, { done: waveBlocked.done, total: waveBlocked.total, runUrl, docs: names.docs })}.`); } catch (err) { log(`::error::Značku velké vlny se nepodařilo zapsat: ${err.message}`); rc = 1; }
    }
    await notify(windowMessage({ note: `🟡 Souhrn nasazení (${origin}) — konfigurace v checkoutu se liší od výchozí větve, hosting se nespouští → napište to své AI`, runUrl }), { detail: tctx.mergeBlocked });
    return rc;
  }

  const { cfg, defaultBranch } = tctx;
  const deploy = await loadDeploy(tctx, deps);
  const actx = adapterCtx(tctx, env, deps);
  const onMaster = env.GITHUB_REPOSITORY === tctx.repo && env.GITHUB_REF === `refs/heads/${defaultBranch}`;
  const fire = (g, wf, inputs) => dispatchWorkflow(g, wf, inputs, defaultBranch);
  const after = afterNames(cfg);

  // Hosting: last successful real deploy → changed files → decision → dispatch without waiting (a new hosting run waits in the deploy group until this run ends).
  // All sites go in ONE dispatch of the hosting workflow (input sites): the group keeps one waiting run only, a second dispatch would cancel the first.
  let targets = [];
  const decisions = [];
  try { targets = hostingTargets(cfg); } catch (err) {
    log(`::error::Hosting: ${err.message}`);
    decisions.push({ id: 'hosting', action: 'error', status: `❌ konfigurace hostingu neplatná: ${short(err)}` });
    rc = 1;
  }
  const runsCache = new Map();
  const compareCache = new Map();
  for (const h of targets) {
    let decision;
    try {
      let lastRun = null;
      let changedFiles = null;
      if (HOSTING_ORIGINS.includes(origin) && conclusion === 'success') {
        if (!runsCache.has(h.workflow)) runsCache.set(h.workflow, (await gh.call('GET', `/actions/workflows/${h.workflow}/runs?status=success&per_page=50`)).workflow_runs);
        lastRun = lastSuccessfulRun(runsCache.get(h.workflow), h.runName);
        if (lastRun) {
          const base = deployedSha(lastRun);
          if (!compareCache.has(base)) compareCache.set(base, ((await gh.call('GET', `/compare/${base}...${env.GITHUB_SHA ?? defaultBranch}`)).files ?? []).map((f) => f.filename));
          changedFiles = compareCache.get(base);
        }
      }
      decision = decideHosting({ hosting: h, origin, dryRun, conclusion, onMaster, lastRun, changedFiles });
    } catch (err) {
      log(`::error::Hosting ${h.id}: ${err.message}`);
      decision = { id: h.id, action: 'error', status: `❌ rozhodnutí selhalo: ${short(err)}` };
      rc = 1;
    }
    decisions.push(decision);
  }

  if (decisions.some((d) => d.action === 'dispatch')) {
    try {
      // R1: a waiting run in the deploy group (a function deploy or a hosting) would be cancelled by a new dispatch → rather skip hosting.
      const waiting = [];
      for (const wf of new Set([cfg.deploy.workflow, ...targets.map((x) => x.workflow)])) {
        for (const st of WAITING_STATUSES) waiting.push(...(await gh.call('GET', `/actions/workflows/${wf}/runs?status=${st}&per_page=20`)).workflow_runs);
      }
      const inGroup = waitingInGroup(waiting, env.GITHUB_RUN_ID);
      for (let i = 0; i < decisions.length; i++) decisions[i] = holdForQueue(decisions[i], inGroup, groupName(cfg));
      // POUCENI(#1774): hosting gets the SHA of the deployed functions (input `sha`), not the branch head — the captain may merge during a deploy.
      for (const d of combineHostingDispatches(decisions, targets.map((h) => h.id), env.GITHUB_SHA)) {
        log(`Dispatch ${d.workflow}: ${JSON.stringify(d.inputs)}`);
        try { await fire(gh, d.workflow, d.inputs); } catch (err) {
          log(`::error::Hosting ${d.ids.join(',')}: ${err.message}`);
          for (const x of decisions.filter((y) => d.ids.includes(y.id))) x.status = `❌ dispatch selhal: ${short(err)}`;
          rc = 1;
        }
      }
    } catch (err) {
      log(`::error::Hosting (fronta nasazení): ${err.message}`);
      for (const x of decisions.filter((y) => y.action === 'dispatch')) x.status = `❌ rozhodnutí / dispatch selhal: ${short(err)}`;
      rc = 1;
    }
  }
  const hosting = decisions.map((d) => ({ id: d.id, status: d.status }));

  // SEC-PROBE-2 (#758): the endpoint probe after a real deploy. Dispatched AFTER the hosting (one runner, hosting has priority). A failed dispatch = a warning only.
  const probe = decideProbe({ origin, dryRun, conclusion, onMaster, actor: env.TRIGGERING_ACTOR, workflow: after.ok ? after.names.probeWorkflow : null });
  if (probe.action === 'dispatch') {
    try { await fire(gh, after.names.probeWorkflow, {}); } catch (err) {
      log(`::warning::Zkoušku endpointů se nepodařilo spustit: ${short(err)}`);
      probe.status = `⚠️ dispatch selhal: ${short(err)}`;
    }
  }

  // DLUH-2B: a rules / index drift → a DRY RUN of the rules workflow AFTER hosting and the probe. The adapter decides and guards; an error / skip = a line in the summary only.
  const driftError = tri(env.RULES_DRIFT_ERROR);
  const rulesDry = await deploy.runRulesDry({ gh, dispatch: fire, sha: env.GITHUB_SHA, ctx: actx, origin, dryRun, onMaster, rulesDrift: env.RULES_DRIFT ?? '', driftError });
  log(`Zkouška pravidel: ${rulesDry.status}`);

  // Duration of the run = from the creation of the deploy run to now. Without the API it is only left out.
  let minutes = null;
  try {
    const run = await gh.call('GET', `/actions/runs/${env.GITHUB_RUN_ID}`);
    minutes = Math.max(0, Math.round(((deps.now?.() ?? Date.now()) - Date.parse(run.created_at)) / 60000));
  } catch (err) { log(`::warning::Doba běhu nezjištěna: ${err.message}`); }

  // VELKA-VLNA-1: the marker of a big wave. POUCENI(#650): OPENED by every real window with a remainder (even a failed one), CLOSED only by a green window without a remainder. A dry run does not change it.
  let waveMarkerError = '';
  const waveNow = origin === 'window' && !dryRun ? parseWaveLine(env.WINDOW_WARNING) : null;
  if (origin === 'window' && !dryRun && (waveNow || conclusion === 'success')) {
    try {
      if (waveNow) log(`Velká vlna: zbytek ${waveNow.rest} kroků — značka issue #${await openWave(gh, { done: waveNow.done, total: waveNow.total, runUrl, docs: names.docs })}.`);
      else { const closed = await closeWave(gh, { runUrl }); if (closed) log(`Velká vlna doběhla — značka issue #${closed} zavřena.`); }
    } catch (err) {
      log(`::error::Značku velké vlny se nepodařilo zapsat: ${err.message}`);
      waveMarkerError = short(err);
      rc = 1;
    }
  }

  // The plan of the window is counted on the server → ONLY is the real selection, WINDOW_* are its outputs (origin=window only).
  const planManual = origin === 'window' ? splitManual(env.WINDOW_MANUAL) : [];
  const text = { manualActions: (items, o) => deploy.manualActions(items, o), driftAction: (a, b, c) => deploy.driftAction(a, b, c, actx) };
  const summary = summaryParts({ origin, context: ctx.value, jobs, only: env.ONLY, deployed: env.DEPLOYED, hosting, dryRun, minutes, runUrl,
    recordsMerge: env.RECORDS_MERGE ?? '', recordsPrUrl: env.RECORDS_PR_URL ?? '', rollbackIssue, rollbackAlertError,
    alert: origin === 'window' ? env.WINDOW_ALERT ?? '' : '', warning: origin === 'window' ? env.WINDOW_WARNING ?? '' : '', planManual,
    probe: probe.status, rulesDry, rulesDrift: env.RULES_DRIFT ?? '', rulesDriftError: driftError, waveMarkerError, firstWindow: cfg.windows?.deploy?.[0], readyLabel: cfg.labels?.ready, text });
  // TG-1: only the verdict + actions go to the notification (an empty text = nothing is sent), the details only into the run summary.
  await notify(summary.text, { detail: summary.detail });
  return rc;
}
