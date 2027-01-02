// Ported from <upstream> scripts/release/deploy-precheck.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). SMYČKA-2 (#927): preconditions of a live manual deploy in the `guard` job (BEFORE the approval).
//   GH_TOKEN=… GITHUB_REPOSITORY=owner/repo node core/train/bin/deploy-precheck.mjs [--function <name>]
//   PRECHECK_REASON=… PRECHECK_LABEL=… RUN_URL=… node core/train/bin/deploy-precheck.mjs --notify   (the notify job)
// Ends ALWAYS with 0 and writes `reason=<reason>` to the step output (empty = preconditions met); the next workflow step stops (`if: steps.precond.outputs.reason != ''`).
// Port: the registry = the inventory of the deploy adapter; the branch prefix of the PRs with records = the adapter's `recordsBranchPrefix`; unreadable / unmerged config = a reason (fail closed, the approval is not consumed).
import { evaluatePrecheck, cleanReason, precheckMessage } from '#core/train/deploy-precheck.mjs';
import { outputsTo, summaryTo, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { loadDeploy, adapterCtx, tryContext } from './window-common.mjs';

export async function main({ argv, env, deps = {} }) {
  const gh = clientOf(deps, env);
  const load = () => tryContext(loadTrainContext, { gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  if (argv.includes('--notify')) {
    const { ctx } = await load();
    const notify = makeNotify(await loadNotify(ctx?.project, deps));
    await notify(precheckMessage({ label: env.PRECHECK_LABEL, reason: env.PRECHECK_REASON, runUrl: env.RUN_URL }), { level: 'warn' });
    return 0;
  }
  const at = argv.indexOf('--function');
  const fn = at >= 0 ? (argv[at + 1] ?? '') : undefined;
  const { ctx, error } = await load();
  let result;
  if (error || ctx.mergeBlocked) result = { ok: false, reasons: [`konfigurace výchozí větve není ověřená (${cleanReason(error ?? ctx.mergeBlocked).slice(0, 120)})`] };
  else {
    let registry;
    // Port fix (review PR #74): an adapter failure must become a reason even without `--function` (upstream had a constant prefix) — POUCENI(#927).
    let prefix = new Error('deploy adapter not loaded');
    try {
      const deploy = await loadDeploy(ctx, deps);
      prefix = deploy.recordsBranchPrefix(adapterCtx(ctx, env, deps));
      if (fn !== undefined) registry = await deploy.inventory(adapterCtx(ctx, env, deps));
    } catch (err) { const e = err instanceof Error ? err : new Error(String(err)); registry = e; if (typeof prefix !== 'string') prefix = e; }
    result = await evaluatePrecheck({ listOpenPulls: () => gh.paginate('/pulls?state=open'), registry, fn, prefix });
  }
  const reason = cleanReason(result.reasons.join('; '));
  if (result.ok) console.log('✅ předpoklady nasazení splněny (žádné otevřené PR s otisky' + (fn !== undefined ? `, ${fn} je v evidenci` : '') + ')');
  else console.log(`❌ předpoklad nesplněn — schválení se nespotřebuje: ${reason}`);
  outputsTo(env)({ reason: result.ok ? '' : reason });
  if (!result.ok) summaryTo(env)(`### Předpoklad nasazení nesplněn\n${reason}\n\nSchválení se nespotřebovalo, platí dál.`);
  return 0;
}
