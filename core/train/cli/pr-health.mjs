// Ported from <upstream> scripts/release/pr-health.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — the conflict watcher (AE).
//   GH_TOKEN=… GITHUB_REPOSITORY=… [DRY_RUN=true] node core/train/bin/pr-health.mjs
// A PR labelled ready-to-ship in conflict with the default branch → needs-rebase, − ready-to-ship, back to draft, one comment per state of the branch.
// Port: labels / ignore lists come from the PR-repair data (`files.prRepair`) and the release-train data of the DEFAULT branch (train context); the branch is `defaultBranch`.
// Fail closed: an unreadable context or PR-repair data = nothing is changed (exit 1). `mergeBlocked` = nothing is written (a PR must not move labels by a config of its own checkout).
import { prHealthConfig, run } from '#core/train/pr-health.mjs';
import { clientOf, loadNotify, makeNotify, runUrlOf } from './common.mjs';
import { loadTrainContext, makeRefReader } from './context.mjs';
import { loadDeploy, adapterCtx } from './window-common.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const log = deps.log ?? console.log;
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  if (ctx.mergeBlocked) { log(`pr-health: ${ctx.mergeBlocked} — nic se nemění.`); return 0; }
  const path = ctx.project.files.prRepair;
  if (!path) throw new Error('files.prRepair není nastaveno');
  const read = deps.readRef ?? makeRefReader(gh, ctx.defaultBranch);
  const cfg = prHealthConfig(JSON.parse(await read(path)), ctx.cfg);
  // The records branch prefix of the deploy adapter (bot PRs with deploy records are never orphans); an unreadable adapter = null = no orphan is touched (fail closed).
  let botPrefixes = null;
  try { botPrefixes = [await (await loadDeploy(ctx, deps)).recordsBranchPrefix(adapterCtx(ctx, env, deps))].filter(Boolean); } catch (err) { log(`pr-health: deploy adapter nečitelný (${String(err?.message ?? err).slice(0, 100)}) — sirotci se nechají být`); }
  const r = await run({ gh, cfg, branch: ctx.defaultBranch, send: (text, opts) => notify(text, opts), runUrl: runUrlOf(env), dryRun: env.DRY_RUN === 'true', log, allowlist: ctx.allowlist, botPrefixes, ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(deps.now ? { now: deps.now } : {}) });
  log(JSON.stringify({ master: r.masterSha.slice(0, 8), checked: r.checked, moved: r.moved, allowlisted: r.allowlisted, drafted: r.drafted, skipped: r.skipped, errors: r.errors }));
  // An error at one PR does not stop the others, but it must be visible: the run ends red.
  return r.errors.length ? 1 : 0;
}
