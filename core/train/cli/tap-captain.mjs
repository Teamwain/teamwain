// Ported from <upstream> scripts/release/tap-captain.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// SMYČKA-2 (#927, cut 3): b-tap workflow › captain. After a tap that approved something (output of job tap `approved=true`) it starts the captain from the default branch,
// only when nothing waits in the release-train group (core/train/tap-captain.mjs). A failed dispatch is NOT a red run (the approval is written, the next captain merges): exit 0, a 🟡 line through `notify`.
//   GH_TOKEN=… GITHUB_REPOSITORY=… APPROVED=true node core/train/bin/tap-captain.mjs
import { captainAfterTap, captainTapMessage } from '#core/train/tap-captain.mjs';
import { summaryTo, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const gh = clientOf(deps, env);
  let ctx;
  try { ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef }); } catch (err) {
    // A failure of the dispatch side is never a red run (the approval is written, the next captain merges).
    console.log(`kapitán po klepnutí: failed — konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 80)})`);
    return 0;
  }
  let result;
  try {
    result = await captainAfterTap(gh, { approved: env.APPROVED === 'true', names: ctx.names, defaultBranch: ctx.defaultBranch }, deps.queue ?? {});
  } catch (err) {
    result = { status: 'failed', reason: String(err?.message ?? err).slice(0, 80) };
  }
  console.log(`kapitán po klepnutí: ${result.status} — ${result.reason}`);
  summaryTo(env)(`### Kapitán po klepnutí\n${result.status}: ${result.reason}`);
  const text = captainTapMessage(result);
  if (text) await makeNotify(await loadNotify(ctx.project, deps))(text, { level: 'warn' });
  return 0;
}
