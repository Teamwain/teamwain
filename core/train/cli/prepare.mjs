// Ported from <upstream> scripts/release/captain-prepare.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Captain, step 1 of 3 for ONE PR (runs on a hosted runner; code from the PR is NOT run): ready from draft → [docs-skip] title → update from the default branch → output `sha`.
//   node core/train/bin/captain-prepare.mjs --pr 123 [--workflows] [--github-output]
// Outputs: proceed, sha, master (default-branch SHA the gate merges locally), resolved, result (JSON { n, status, reason }).
// Env: GH_TOKEN, CAPTAIN_WORKFLOWS_TOKEN (--workflows only), VERIFIED_SHA (output of job verify, REQUIRED: without it the PR is not prepared), DOCS_VERIFY_TOKEN (read of generators).
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preparePr, blockPr } from '#core/train/captain.mjs';
import { deferPr, DEFER_SETUP_REASON } from '#core/train/captain-defer.mjs';
import { commentResolved } from '#core/train/captain.mjs';
import { githubConflictResolver, fileList, makeGit, authEnv } from '#core/merge/conflict-resolve.mjs';
import { gitRemote } from '#core/github/host.mjs';
import { mergeTreeMatches } from '#core/merge/head-derivation.mjs';
import { localMergeCheck } from '#core/train/workflows-path.mjs';
import { rejectReviewPr } from '#core/approval/review-record.mjs';
import { REVIEW_CHANGED_REASON } from '#core/messages/skip-reasons.mjs';
import { parseArgs, outputsTo, runUrlOf, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const setOutputs = outputsTo(env);
  const n = Number(opt('--pr'));
  const runUrl = runUrlOf(env);
  const skipOut = (reason) => setOutputs({ proceed: false, sha: '', resolved: '', result: JSON.stringify({ n: Number.isInteger(n) && n > 0 ? n : null, status: 'skipped', reason }) });
  if (!Number.isInteger(n) || n <= 0) { skipOut('v plánu pro tohle místo není PR'); console.log('Žádný PR pro tohle místo.'); return 0; }
  const ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef });
  const { cfg, defaultBranch } = ctx;
  const workflows = flag('--workflows');
  const wfToken = env.CAPTAIN_WORKFLOWS_TOKEN;
  if (workflows && !wfToken) {
    const detail = `v environmentu ${ctx.names.environment} chybí secret ${ctx.names.secret}`;
    console.log(`#${n}: ${DEFER_SETUP_REASON} — ${detail}`);
    await deferPr(clientOf(deps, env), n, runUrl, { how: 'workflows-setup', detail, names: ctx.names, defaultBranch });
    setOutputs({ proceed: false, sha: '', resolved: '', result: JSON.stringify({ n, status: 'deferred', reason: DEFER_SETUP_REASON }) });
    return 0;
  }
  const token = workflows ? wfToken : env.GH_TOKEN;
  const gh = clientOf(deps, env, { token });
  const resolveConflict = deps.resolveConflict ?? githubConflictResolver({ repo: gh.repo, token, allowlist: ctx.allowlist, appToken: env.DOCS_VERIFY_TOKEN, workflowsAllowed: workflows });
  const verifiedSha = /^[0-9a-f]{40}$/.test(env.VERIFIED_SHA ?? '') ? env.VERIFIED_SHA : null;
  // Re-review N1: the tree of the merge commit after update-branch is verified in a clone WITHOUT checkout (objects only; the token goes into the fetch header only).
  const withObjectsClone = deps.withObjectsClone ?? ((ref, fn) => {
    const dir = mkdtempSync(join(env.RUNNER_TEMP ?? tmpdir(), 'captain-tree-'));
    try {
      const git = makeGit(dir, authEnv(token));
      git(['init', '-q']);
      git(['remote', 'add', 'origin', gitRemote(gh.repo)]);
      git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', `+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`, `+refs/heads/${ref}:refs/remotes/origin/pr`]);
      return fn(git);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  const verifyMergeTree = async ({ v, m, e, ref }) => withObjectsClone(ref, (git) => mergeTreeMatches(git, { v, m, e }));
  const checkLocalMerge = async ({ head, master, ref }) => withObjectsClone(ref, (git) => localMergeCheck(git, { head, master }));
  const r = await preparePr(gh, cfg, n, { resolveConflict, workflowsAllowed: workflows, verifiedSha, verifyMergeTree, checkLocalMerge, names: ctx.names, ...(deps.prepareOpts ?? {}) });
  if (!r.ok && r.reviewChanged) {
    console.log(`#${n}: změněno po review — ${r.reason}`);
    await rejectReviewPr(gh, cfg, n, { reason: r.reason, sha: r.sha, runUrl, kind: 'changed' });
    setOutputs({ proceed: false, sha: '', resolved: '', result: JSON.stringify({ n, status: 'skipped', reason: `${REVIEW_CHANGED_REASON}: ${r.reason}` }) });
    return 0;
  }
  if (!r.ok && r.deferred) {
    console.log(`#${n}: ${r.reason}`);
    const d = await deferPr(gh, n, runUrl, { how: r.how, files: r.files, detail: r.detail, names: ctx.names, defaultBranch });
    console.log(d.commented ? `#${n}: komentář s postupem přidán` : `#${n}: komentář už v PR je`);
    setOutputs({ proceed: false, sha: '', resolved: '', result: JSON.stringify({ n, status: 'deferred', reason: r.reason }) });
    return 0;
  }
  if (!r.ok) {
    console.log(`#${n}: ${r.reason}`);
    if (!r.quiet) await blockPr(gh, cfg, n, r.reason, runUrl, { lang: pickLanguage({ config: ctx.project }) });
    setOutputs({ proceed: false, sha: '', resolved: '', result: JSON.stringify({ n, status: r.quiet ? 'skipped' : 'blocked', reason: r.reason }) });
    return 0;
  }
  const resolved = r.resolved ? r.resolved.files.map((f) => f.path) : [];
  if (r.resolved) {
    console.log(`#${n}: konflikt vyřešen automaticky (${fileList(r.resolved.files)}), commit ${r.resolved.sha.slice(0, 8)}`);
    await commentResolved(gh, n, { sha: r.resolved.sha, files: r.resolved.files, runUrl });
  }
  console.log(`#${n}: připraveno, hlavička ${r.sha.slice(0, 8)}${r.mergeMaster ? ` (bez update-branch: výchozí větev přináší workflow, brána sloučí lokálně s ${r.mergeMaster.slice(0, 8)})` : ''}`);
  setOutputs({ proceed: true, sha: r.sha, master: r.mergeMaster ?? '', resolved: resolved.length ? JSON.stringify(resolved) : '', result: JSON.stringify({ n, status: 'skipped', reason: 'čeká na bránu', ...(resolved.length ? { resolved } : {}) }) });
  return 0;
}
