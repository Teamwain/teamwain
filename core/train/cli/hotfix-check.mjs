// Ported from <upstream> scripts/release/hotfix-check.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Checks before a hotfix (the hotfix workflow). Deploys NOTHING.
//   ONLY="a,b" REASON="why" node core/train/bin/hotfix-check.mjs [--github-output]
// The same checks as the window, for a hand-given list: the shape of the names, at most `deploy.hotfixMaxFunctions`, the reason, the function in the inventory, none frozen,
// the build account (the deploy adapter's `unitProblems`; a missing / broken list = stop). The rest (status NEW / MOVED / CHANGED, actAs, frozen in the plan, smoke, rollback) is checked by the deploy workflow.
// Outputs: `only` (cleaned list), `count`. Exit 1 = rejected.
import { hotfixProblems } from '#core/train/hotfix.mjs';
import { parseArgs, outputsTo, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { loadDeploy, adapterCtx } from './window-common.mjs';

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const names = (env.ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const reason = (env.REASON ?? '').trim();
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const deploy = await loadDeploy(ctx, deps);
  const problems = await hotfixProblems({ adapter: deploy, names, reason, maxFunctions: ctx.cfg.deploy.hotfixMaxFunctions, ctx: adapterCtx(ctx, env, deps) });
  if (ctx.mergeBlocked) problems.push(`${ctx.mergeBlocked} — hotfix se nespouští`);
  if (problems.length) { for (const p of problems) console.error(`::error::${p}`); return 1; }
  console.log(`Hotfix schválen ke spuštění: ${names.length} funkcí (${names.join(', ')}). Důvod: ${reason}`);
  if (flag('--github-output')) outputsTo(env)({ only: names.join(','), count: names.length });
  return 0;
}
