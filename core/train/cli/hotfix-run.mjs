// Ported from <upstream> scripts/release/hotfix-run.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). A hotfix outside the windows: check of the deploy group → dispatch of the deploy workflow with `only`, origin=hotfix and context {reason, runUrl}
// → check that the run appeared → END (T8-2). The result is sent by the `after` job (R5, T2c3b). Runs after hotfix-check (no deploy identity, no code from a PR). A real dispatch only through the injected client.
//   GH_TOKEN=… GITHUB_REPOSITORY=… ONLY=a,b REASON="…" DRY_RUN=true|false MODE=batch|fast INCLUDE_CRITICAL=true|false [ROLLBACK_ENABLED=true] node core/train/bin/hotfix-run.mjs
// Exit 0 = dispatched, or knowingly not started because the deploy group is busy (R1). Exit 1 = invalid input, `mergeBlocked`, dispatch failed, the run did not appear within 5 min or was cancelled in the queue.
import { appendFileSync } from 'node:fs';
import { declaresInput } from '#core/train/window-run.mjs';
import { fireDeploy, withOrigin, withRollback, hotfixContext, busyNote, groupName, groupNote } from '#core/train/dispatch-deploy.mjs';
import { rollbackEnabled } from '#core/train/rollback-alert.mjs';
import { runUrlOf, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { readDeployWorkflow } from './window-common.mjs';

export async function main({ env, deps = {} }) {
  const only = env.ONLY ?? '';
  if (!/^[A-Za-z0-9_,]+$/.test(only) || !only) { console.error('::error::Neplatný seznam funkcí.'); return 1; }
  const dry = env.DRY_RUN !== 'false';
  const mode = env.MODE === 'fast' ? 'fast' : 'batch';
  const runUrl = runUrlOf(env);
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  if (ctx.mergeBlocked) { console.error(`::error::${ctx.mergeBlocked} — hotfix se nespouští`); return 1; }
  const { cfg } = ctx;
  const wf = await readDeployWorkflow({ gh, ctx, deps });
  const base = { codebase: 'all', only, dry_run: String(dry), include_critical: String(env.INCLUDE_CRITICAL === 'true') };
  if (declaresInput(wf, 'mode')) base.mode = mode;
  let inputs;
  try {
    inputs = withOrigin(base, { origin: 'hotfix', context: hotfixContext({ reason: env.REASON, runUrl }), workflowText: wf, config: cfg });
    // #355: ROLLBACK_ENABLED=true → context.rollback=true (a live run only). The release-halt brake is NOT checked by a hotfix — it is the way to a fix.
    inputs = withRollback(inputs, { enabled: rollbackEnabled(env), config: cfg });
  } catch (err) {
    console.error(`::error::${err.message}`);
    return 1;
  }
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const head = `🔥 HOTFIX${dry ? ' (dry-run)' : ''}: ${only.split(',').length} funkcí`;
  const msg = (line) => [...(dry ? ['[DRY-RUN]'] : []), line, runUrl].filter(Boolean).join('\n');
  console.log(`Hotfix dispatch ${cfg.deploy.workflow}: ${JSON.stringify(inputs)}`);
  const r = await fireDeploy(gh, cfg, inputs, { defaultBranch: ctx.defaultBranch, ...(deps.fireOpts ?? {}) });
  if (r.status === 'busy') {
    // R1/R5: a running window or another deploy — a new dispatch would wait and could cancel the waiting run. Knowingly not started.
    await notify(msg(`🟡 Hotfix nespuštěn — ve frontě ${groupName(cfg)} čeká jiné nasazení → spusťte hotfix znovu, až doběhne`), { detail: [head, busyNote(r.busy, groupName(cfg)), `Funkce: ${only}`, `Důvod: ${env.REASON ?? ''}`].join('\n') });
    return 0;
  }
  if (r.status === 'not-found') {
    await notify(msg('🔴 Hotfix — dispatch odeslán, ale běh nasazení do 5 min nevznikl → podívejte se v Actions, co se stalo'), { detail: `${head}\nFunkce: ${only}\nBěh ${cfg.deploy.workflow} nevznikl do 5 min — zkontrolujte Actions.` });
    return 1;
  }
  console.log(`Běh nasazení: ${r.run.html_url} — výsledek pošle job after.`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `Běh nasazení (${only}${dry ? ', dry-run' : ''}): ${r.run.html_url}\nVýsledek pošle job after.\n`);
  const met = groupNote(r, 'Hotfix', groupName(cfg));
  if (met) await notify(msg(met.text), { detail: `${head}\nFunkce: ${only}\n${met.detail}` });
  return met?.code ?? 0;
}
