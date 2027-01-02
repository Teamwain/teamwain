// Ported from <upstream> scripts/release/window-run.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). The deploy window: check of the deploy group → dispatch of the deploy workflow with origin=window, EMPTY `only` and context →
// check that the run appeared → END (T8-2 "fire and forget", T8-3 the plan on the server). The plan of the window is counted by the deploy job on the server; the summary, hosting and the notification are the `after` job (T2c3b).
// It has NO deploy identity, no build and no code from a PR. A real dispatch only through the injected client (`deps.makeGh`); the dispatch ref is the project's DEFAULT BRANCH from the train context.
//   GH_TOKEN=… GITHUB_REPOSITORY=… WINDOW=noon|evening|wHHMM|morning SOURCE=manual|timer|schedule [ROLLBACK_ENABLED=true] node core/train/bin/window-run.mjs [--dry-run]
// Exit 0 = dispatched, or knowingly not started (group busy, an unmerged PR with records, the brake release-halt, `mergeBlocked`: the config of the checkout differs from the default branch = NOTHING is started).
// Exit 1 when the dispatch failed, the run did not appear within 5 min or was cancelled in the queue.
import { appendFileSync } from 'node:fs';
import { windowMessage, windowLabel } from '#core/messages/window.mjs';
import { fireDeploy, withOrigin, withRollback, windowContext, windowDeployInputs, busyNote, groupName, groupNote } from '#core/train/dispatch-deploy.mjs';
import { rollbackEnabled, findHalt } from '#core/train/rollback-alert.mjs';
import { openRecordsPrs } from '#core/train/deploy-precheck.mjs';
import { parseArgs, summaryTo, runUrlOf, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { loadDeploy, adapterCtx, readDeployWorkflow } from './window-common.mjs';

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const dry = flag('--dry-run');
  const window = env.WINDOW ?? null;
  const source = env.SOURCE || null;
  const runUrl = runUrlOf(env);
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const tag = (t) => (dry ? `[DRY-RUN]\n${t}` : t);
  const L = `Okno ${windowLabel(window)}`;
  // TG-1: the window message = one line with the verdict and one action + the run link; the details (queue, run links) only in the run summary.
  const skipMsg = (verdict, detail = '') => notify(tag(windowMessage({ window, note: verdict, runUrl })), { detail });
  const { cfg } = ctx;

  // Nothing is started on a config of the checkout that differs from the default branch (no `mergeBlocked` in upstream: there the config was a local file).
  if (ctx.mergeBlocked) {
    await skipMsg(`🟡 ${L} nespuštěno — konfigurace v checkoutu se liší od výchozí větve → napište to své AI`, ctx.mergeBlocked);
    return 0;
  }
  // An unmerged PR with records from the last deploy: the deploy workflow would refuse a new run (the records would be stale), so it is not started needlessly.
  const deploy = await loadDeploy(ctx, deps);
  const prefix = deploy.recordsBranchPrefix(adapterCtx(ctx, env, deps));
  const recordsPr = openRecordsPrs(await gh.paginate('/pulls?state=open'), prefix)[0];
  if (recordsPr !== undefined) {
    await skipMsg(`🟡 ${L} přeskočeno — čeká neslitý PR s otisky #${recordsPr} → dejte mu štítek ${cfg.labels.ready} (kapitán ho sloučí)`);
    return 0;
  }
  // #355: the brake after a rollback — an open `release-halt` issue = production was rolled back; checked BEFORE the dispatch. Only with ROLLBACK_ENABLED.
  const rollbackOn = rollbackEnabled(env);
  if (rollbackOn) {
    const halt = await findHalt(gh);
    if (halt) {
      await skipMsg(`🔴 ${L} přeskočeno — po rollbacku čeká issue #${halt.number} (release-halt) → nechte opravit příčinu a pak issue zavřete`);
      return 0;
    }
  }
  const workflowText = await readDeployWorkflow({ gh, ctx, deps });
  const base = windowDeployInputs({ cfg, workflowText, dry });
  const inputs = withRollback(withOrigin(base, { origin: 'window', context: windowContext({ window, source, runUrl }), workflowText, config: cfg }), { enabled: rollbackOn, config: cfg });
  console.log(`Dispatch ${cfg.deploy.workflow}: ${JSON.stringify(inputs)}`);
  const r = await fireDeploy(gh, cfg, inputs, { defaultBranch: ctx.defaultBranch, allowUnconfirmed: true, ...(deps.fireOpts ?? {}) });
  if (r.status === 'busy') {
    // R1: a waiting run would be cancelled by a new dispatch (and its summary with it). A knowing non-start, not an error.
    await skipMsg(`🟡 ${L} nespuštěno — ve frontě ${groupName(cfg)} čeká jiné nasazení → spusťte okno znovu, až doběhne`, busyNote(r.busy, groupName(cfg)));
    return 0;
  }
  if (r.status === 'unconfirmed') {
    // OKNO-DETEKCE-1: a run of the same workflow exists after the dispatch, but is unconfirmed → 🟠 (the next window checks), not 🔴.
    await skipMsg(`🟠 ${L} — běh nasazení zatím nevidím — zkontroluju v dalším okně`, `Běh ${cfg.deploy.workflow} po dispatchi nepotvrzen (existuje jiný běh po dispatchi) — zkontrolujte Actions.`);
    return 0;
  }
  if (r.status === 'not-found') {
    await skipMsg(`🔴 ${L} — dispatch odeslán, ale běh nasazení do 5 min nevznikl → podívejte se v Actions, co se stalo`, `Běh ${cfg.deploy.workflow} nevznikl do 5 min — zkontrolujte Actions.`);
    return 1;
  }
  console.log(`Běh nasazení: ${r.run.html_url} — plán okna, souhrn a hosting řeší deploy workflow (job after).`);
  summaryTo(env)(`Běh nasazení${dry ? ' (dry-run)' : ''}: ${r.run.html_url}\nPlán okna počítá server, souhrn a hosting pošle job after.`);
  const met = groupNote(r, L, groupName(cfg));
  if (met) await skipMsg(met.text, met.detail);
  return met?.code ?? 0;
}
