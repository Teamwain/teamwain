// Ported from <upstream> scripts/release/rollback-gate.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Job `rollback-gate` of the deploy workflow (#355): will a rollback / a drill run in this run? The rollback ITSELF is #45.
// Runs without write permission, without a deploy identity and without npm packages. Logic: core/train/rollback-gate.mjs.
//   ROLLBACK_ENABLED=… ORIGIN=window|hotfix|manual DRY_RUN=true|false ONLY=a CONTEXT='{"rollback":true}' node core/train/bin/rollback-gate.mjs [--github-output]
// --github-output: writes `rollback=true|false` and `drill=true|false`. Exit 1 = an invalid drill (the deploy does not start).
// Port: the release-train data (the `wHHMM` windows of the context) are read from the default branch when a token is available; without them a `wHHMM` window does not validate and the rollback stays OFF (the safe direction).
import { rollbackGate } from '#core/train/rollback-gate.mjs';
import { parseArgs, outputsTo, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { tryContext } from './window-common.mjs';

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  let config = null;
  if (deps.readRef || env.GH_TOKEN) config = (await tryContext(loadTrainContext, { gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo })).ctx?.cfg ?? null;
  const r = rollbackGate({ enabledVar: env.ROLLBACK_ENABLED, origin: env.ORIGIN, dryRun: env.DRY_RUN, only: env.ONLY ?? '', context: env.CONTEXT, config });
  for (const n of r.notes) console.log(`::notice::${n}`);
  for (const e of r.errors) console.log(`::error::${e}`);
  console.log(`rollback=${r.rollback} drill=${r.drill}`);
  if (flag('--github-output')) outputsTo(env)({ rollback: r.rollback, drill: r.drill });
  return r.errors.length ? 1 : 0;
}
