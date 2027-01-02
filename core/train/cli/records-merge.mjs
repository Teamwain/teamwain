// Ported from <upstream> scripts/release/records-merge.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) (the CLI part; the logic lives in the deploy adapter).
// AUTO-1 path A: after a deploy opens the PR with fingerprints, the core asks the DEPLOY ADAPTER to merge it (`adapter.mergeRecords`, contract core/adapters/contract.mjs).
//   GH_TOKEN=… GITHUB_REPOSITORY=… PR_NUMBER=412 RECORDS_EXPECTED_SHA=<40-char sha> [RECORDS_BUILD_SA_ADD=<function name(s)>] node core/train/bin/records-merge.mjs
// The record format is the adapter's data: `deploy-none` answers `none` (nothing to merge, the batch / window goes on without records), `deploy-firebase` verifies that the PR is pure data.
// A failed merge is NOT a deploy failure: exit 0, output `merge=waiting` + `pr_url` (the notification says "PR with records waits for a manual merge"). Outputs: merge=merged|waiting|none, pr_url.
// The gate stamp (kind records) is written by the core AFTER the adapter's guard, right before the merge. Port: the documentation-anchor check of upstream (git grep over *.md) is project-specific and NOT
// wired (`deps.docsBlocked` is the hook): without it Docs Verify is never stamped (fail closed — the PR waits for a human where the ruleset requires Docs Verify).
import { loadAdapters } from '#core/adapters/load.mjs';
import { stampGate } from '#core/gate/gate-status.mjs';
import { projectRoot } from '#core/config/index.mjs';
import { outputsTo, summaryTo, runUrlOf, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

const NO_ANCHOR_CHECK = 'kontrola kotev dokumentace není v Teamwain zapojena (fail closed)';

export async function main({ env, deps = {} }) {
  const out = outputsTo(env);
  const summary = summaryTo(env);
  const number = Number.parseInt(env.PR_NUMBER ?? '', 10);
  let result;
  if (!Number.isInteger(number) || number <= 0) result = { status: 'waiting', reasons: ['PR_NUMBER chybí nebo není číslo'], url: '' };
  else {
    try {
      const gh = clientOf(deps, env);
      const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
      // Port (review PR #72): like every other merging CLI — a checkout config different from the default branch = wait, nothing merged.
      if (ctx.mergeBlocked) throw new Error(ctx.mergeBlocked);
      const adapter = deps.deploy ?? (await loadAdapters(ctx.project, deps.adaptersDir ? { dir: deps.adaptersDir } : undefined)).deploy;
      const targetUrl = runUrlOf(env);
      const stamp = async (sha) => {
        const files = (await gh.paginate(`/pulls/${number}/files`)).map((f) => f.filename);
        const blocked = deps.docsBlocked ? await deps.docsBlocked(files) : NO_ANCHOR_CHECK;
        return stampGate(gh, { sha, result: 'success', kind: 'records', source: 'records', targetUrl, docsVerifyBlocked: blocked || '' });
      };
      // RECORDS-AUTO-1: only the name(s) from RECORDS_BUILD_SA_ADD may be added to the build-account file; RECORDS_EXPECTED_SHA = the head this run pushed (missing = the adapter's guard rejects).
      result = await adapter.mergeRecords({ gh, number, ctx: { root: deps.root ?? projectRoot(env), config: ctx.project }, stamp, rebase: true, buildSa: { add: env.RECORDS_BUILD_SA_ADD ?? '' }, expectedHeadSha: env.RECORDS_EXPECTED_SHA ?? '' });
    } catch (err) {
      result = { status: 'waiting', reasons: [String(err.message).slice(0, 200)], url: '' };
    }
  }
  out({ merge: result.status, pr_url: result.url });
  if (result.status === 'merged') { console.log(`PR s otisky sloučen: ${result.url}`); summary(`PR s otisky sloučen automaticky: ${result.url}`); }
  else if (result.status === 'none') console.log('Žádné otisky ke sloučení (deploy adaptér je nevede).');
  else {
    console.log(`::warning::PR s otisky čeká na ruční sloučení: ${result.url || '(PR nezaložen)'}`);
    for (const r of result.reasons) console.log(`::warning::  • ${r}`);
    summary(`⚠️ PR s otisky čeká na ruční sloučení: ${result.url || '(PR nezaložen)'}\n${result.reasons.map((r) => `- ${r}`).join('\n')}`);
  }
  return 0;
}
