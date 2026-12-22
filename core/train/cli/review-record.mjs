// Ported from <upstream> scripts/release/review-record.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// SHIP-SHA-1 STEP 1: writes the commit status release-train/review-sha on the SHA of the `labeled` event. Called by the review-record workflow only (pull_request_target; PR code is
// neither read nor run — the scripts come from the default branch).
//   Env: GH_TOKEN (statuses: write), GITHUB_REPOSITORY, RELEASE_APPROVAL_HMAC_KEY, PR, SHA, LOGIN, LABEL, HEAD_REPO = values of the event payload (always through env, never expanded into a script).
// An error = a red workflow run (no record → the captain rejects the PR with "no review record"); nothing else changes.
import { recordReview } from '#core/approval/review-record.mjs';
import { clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
  const r = await recordReview(gh, { n: Number(env.PR), sha: env.SHA, login: env.LOGIN, label: env.LABEL, readyLabel: ctx.cfg.labels.ready, headRepo: env.HEAD_REPO, key: env.RELEASE_APPROVAL_HMAC_KEY });
  if (r.ok) { console.log(`#${env.PR}: review zapsáno na ${String(env.SHA).slice(0, 8)} (štítek dal ${env.LOGIN})`); return 0; }
  if (r.quiet) { console.log(`Nic k zápisu: ${r.reason}`); return 0; }
  console.log(`::error::záznam review se nezapsal: ${r.reason}`);
  return 1;
}
