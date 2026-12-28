// Replaces the inline `node -e` of upstream release-unblock-on-push.yml (job unblock; logic 1:1 from core/train/captain.mjs > unblockOnPush).
// SMYCKA-1 (#924): after a new push removes `ship-blocked` (only after a block by the captain and a new head). Called by the unblock-on-push workflow only
// (pull_request_target; PR code is neither read nor run - only the GitHub API, the project data come from the default branch).
//   Env: GH_TOKEN (pull-requests: write, issues: write), GITHUB_REPOSITORY, PR = number from the event (always through env, never expanded into a script).
// An invalid PR number is not an error (exit 0, as upstream); an API / configuration failure is a red run.
import { unblockOnPush } from '#core/train/captain.mjs';
import { clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const n = Number(env.PR);
  if (!Number.isInteger(n) || n <= 0) { console.log('Neplatné číslo PR.'); return 0; }
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const r = await unblockOnPush(gh, ctx.cfg, n);
  console.log(`#${n}: ${r.removed ? 'ship-blocked sundán' : 'beze změny'} — ${r.reason}`);
  return 0;
}
