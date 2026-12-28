// Replaces the inline `node -e` of upstream release-unblock-on-push.yml (job ready; logic 1:1 from core/train/ready-on-push.mjs).
// READY-PO-PUSHI-1 (#1642): after a push that is not derived from the approved head removes `ready-to-ship`. Called by the unblock-on-push workflow only
// (pull_request_target; PR code is neither read nor run - only the GitHub API, the project data come from the default branch).
//   Env: GH_TOKEN (pull-requests: write, issues: write), GITHUB_REPOSITORY, PR, SENDER (= github.event.sender.login), BEFORE (= github.event.before); all from the event, always through env.
// An invalid PR number is not an error (exit 0, as upstream); an API / configuration failure is a red run.
import { readyOnPush } from '#core/train/ready-on-push.mjs';
import { clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const n = Number(env.PR);
  if (!Number.isInteger(n) || n <= 0) { console.log('Neplatné číslo PR.'); return 0; }
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const r = await readyOnPush(gh, ctx.cfg, n, { sender: env.SENDER ?? '', before: env.BEFORE ?? '', defaultBranch: ctx.defaultBranch, captainWorkflow: ctx.names.captainWorkflow });
  console.log(`#${n}: ${r.removed ? 'ready-to-ship sundán' : 'beze změny'} — ${r.reason}`);
  return 0;
}
