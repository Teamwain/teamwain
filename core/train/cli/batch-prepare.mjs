// Ported from <upstream> scripts/release/batch-prepare.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Batch gate, step 1: builds the batch (hosted, PR CODE IS NOT RUN).
//   GH_TOKEN=… GITHUB_REPOSITORY=… ORDER='[501,502]' RUN=<run_id> VERIFIED='{"501":"<sha>"}' node core/train/bin/batch-prepare.mjs --github-output
// Every PR of the plan goes through the same preparation as in the serial flow (ready from draft, [docs-skip], scope gate — readyPr), then a temporary branch
// `release/batch-<run>` is built from the default branch and the PRs in order (batch-build.mjs) and a manifest is made. A PR with a real conflict: ship-blocked + comment, out of the batch.
// Outputs: proceed, manifest (JSON), kind (docs|code), results (JSON), base, t0, push_wf.
// VERIFIED (SHIP-SHA-1, output of job `verify`, REQUIRED per PR): a PR without a verified head is out of the batch; another head = label down. PRE_RESULTS: results of PRs `verify` dropped.
// Port: a checkout config different from the default branch = no batch and nothing written (fail closed, before the first write to a PR). `defaultBranch` / `allowlist` from the
// default-branch context; generators of the project come from `deps.generators` (the core knows none: a conflict that needs generation fails closed). WF_PUSH / push_wf: bundle for a PR that the default branch brought a workflow to.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readyPr, blockPr } from '#core/train/captain.mjs';
import { deferPr } from '#core/train/captain-defer.mjs';
import { makeGit, authEnv, noGenerators } from '#core/merge/conflict-resolve.mjs';
import { gitRemote } from '#core/github/host.mjs';
import { buildBatch } from '#core/train/batch-build.mjs';
import { buildManifest } from '#core/train/batch-manifest.mjs';
import { classifyFiles, loadGateRisk } from '#core/gate/gate-risk.mjs';
import { rejectReviewPr } from '#core/approval/review-record.mjs';
import { REVIEW_CHANGED_REASON } from '#core/messages/skip-reasons.mjs';
import { parseArgs, outputsTo, runUrlOf, parseJson, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';

// Refusal of a push because of the missing `workflows` right (#438): "refusing to allow … to create or update workflow … without `workflows` permission".
const wfRefused = (text) => /workflow/i.test(text) && /permission|refusing/i.test(text);

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const t0 = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
  const run = env.RUN || env.GITHUB_RUN_ID;
  const runUrl = runUrlOf(env);
  const out = (o) => { if (flag('--github-output')) outputsTo(env)(o); };
  const order = parseJson(env.ORDER, []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const verified = parseJson(env.VERIFIED, {});
  const pre = parseJson(env.PRE_RESULTS, []);
  const results = Array.isArray(pre) ? pre : [];
  const none = (rs) => out({ proceed: false, manifest: '', kind: 'code', results: JSON.stringify(rs), base: '', t0, push_wf: false });
  if (!run || order.length === 0) { console.log('Prázdná dávka.'); none(results); return 0; }
  const gh = clientOf(deps, env);
  let ctx;
  try { ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef }); } catch (err) {
    console.log(`::error::dávka se nespustí: konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 120)})`);
    none([...results, ...order.map((n) => ({ n, status: 'skipped', reason: 'dávka se nespustila (konfigurace výchozí větve nejde přečíst) — čeká na příští běh' }))]);
    return 0;
  }
  const { cfg, defaultBranch, names } = ctx;
  // Fail closed BEFORE the first write to a PR: a checkout config that differs from the default branch = no batch.
  if (ctx.mergeBlocked) {
    const why = `konfigurace v checkoutu se liší od větve ${defaultBranch}: ${ctx.mergeBlocked}`;
    console.log(`::error::dávka se nespustí: ${why}`);
    none([...results, ...order.map((n) => ({ n, status: 'skipped', reason: `dávka se nespustila (${why}) — čeká na příští běh` }))]);
    return 0;
  }
  const wfPush = env.WF_PUSH === 'true';
  const token = env.GH_TOKEN;

  // 1) The same preparation as in the serial flow (no update-branch: merging the prefixes in the batch replaces it).
  const prs = [];
  for (const n of order) {
    // SHIP-SHA-1: a PR without a head verified by job `verify` is out BEFORE `readyPr` (which writes to the PR).
    if (!/^[0-9a-f]{40}$/.test(verified[n] ?? '')) {
      const reason = 'nezpracováno (běh skončil dřív): chybí ověřená hlava z jobu verify (SHIP-SHA-1, fail closed)';
      console.log(`#${n}: ${reason}`);
      results.push({ n, status: 'skipped', reason });
      continue;
    }
    const r = await readyPr(gh, cfg, n, { verifiedSha: verified[n], runUrl });
    if (r.reviewChanged) {
      console.log(`#${n}: změněno po review — ${r.reason}`);
      await rejectReviewPr(gh, cfg, n, { reason: r.reason, sha: r.sha, runUrl, kind: 'changed' });
      results.push({ n, status: 'skipped', title: r.title, reason: `${REVIEW_CHANGED_REASON}: ${r.reason}` });
      continue;
    }
    if (!r.ok) {
      console.log(`#${n}: ${r.reason}`);
      if (!r.quiet) await blockPr(gh, cfg, n, r.reason, runUrl, { lang: pickLanguage({ config: ctx.project }) });
      results.push({ n, status: r.quiet ? 'skipped' : 'blocked', reason: r.reason });
      continue;
    }
    if (r.pull.base.ref !== defaultBranch) { results.push({ n, status: 'skipped', reason: `základ není výchozí větev ${defaultBranch} (${r.pull.base.ref})` }); continue; }
    prs.push({ n, ref: r.pull.head.ref, head: r.pull.head.sha, title: r.title });
  }
  if (prs.length === 0) { console.log('Žádné PR k sestavení dávky.'); none(results); return 0; }

  // 2) Leftovers of a cancelled run (concurrency holds a single run, so another release/batch-* branch is old).
  const stale = await gh.raw('GET', '/git/matching-refs/heads/release/batch-');
  for (const ref of Array.isArray(stale.data) ? stale.data : []) {
    if (ref.ref === `refs/heads/release/batch-${run}`) continue;
    await gh.raw('DELETE', `/git/${ref.ref}`);
    console.log(`uklizena stará větev dávky ${ref.ref}`);
  }

  // 3) Clone (git only, no hooks) and the build.
  const dir = mkdtempSync(join(env.RUNNER_TEMP ?? tmpdir(), 'captain-batch-'));
  const work = join(dir, 'project');
  try {
    mkdirSync(work, { recursive: true });
    const git = deps.git ?? makeGit(work, authEnv(token));
    if (!deps.git) {
      git(['init', '-q']);
      git(['remote', 'add', 'origin', gitRemote(gh.repo)]);
      const refspecs = [...new Set([defaultBranch, ...prs.map((p) => p.ref)])].map((r) => `+refs/heads/${r}:refs/remotes/origin/${r}`);
      git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', ...refspecs]);
    }
    const base = git(['rev-parse', `refs/remotes/origin/${defaultBranch}`]).stdout.trim();
    const built = await buildBatch({ git, workdir: deps.git ? (deps.workdir ?? work) : work, baseSha: base, prs, generators: deps.generators ?? noGenerators, allowlist: ctx.allowlist, allowWf: wfPush });
    for (const x of built.excluded) {
      console.log(`#${x.n}: ${x.reason}`);
      if (x.status === 'blocked') await blockPr(gh, cfg, x.n, x.reason, runUrl, { lang: pickLanguage({ config: ctx.project }) });
      else if (x.status === 'deferred') await deferPr(gh, x.n, runUrl, { how: x.how, files: x.files ?? [], names, defaultBranch });
      results.push({ n: x.n, status: x.status, reason: x.reason });
    }
    if (built.entries.length === 0) { console.log('V dávce nezbylo žádné PR.'); none(results); return 0; }
    const risk = deps.gateRisk ?? loadGateRisk(deps.root ?? undefined);
    const kind = classifyFiles(git(['diff', '--no-renames', '--name-only', '-z', base, built.tip]).stdout.split('\0').filter(Boolean), risk).kind;
    const manifest = buildManifest({ run, base, entries: built.entries, kind });
    built.entries.forEach((e, i) => { if (e.needsWf) manifest.entries[i].needsWf = true; }); // #1262: syncHead in finish with the workflows token
    let pushWf = built.entries.some((e) => e.needsWf);
    if (!pushWf) {
      const push = git(['push', '-q', 'origin', `+${built.tip}:refs/heads/${manifest.branch}`], { allowFail: true });
      const msg = (push.stderr + push.stdout).trim();
      if (push.code !== 0 && !(wfPush && wfRefused(msg))) throw new Error(`push větve dávky odmítnut: ${msg.split('\n').slice(-2).join(' ').slice(0, 200)}`);
      pushWf = push.code !== 0;
    }
    if (pushWf) {
      // A bundle only with the new objects of the batch: the prerequisites are the base and the PR heads (push_wf fetches them), so nothing is missing in a partial clone.
      const bdir = env.BUNDLE_DIR;
      if (!bdir) throw new Error('dávka potřebuje push_wf, ale chybí BUNDLE_DIR');
      mkdirSync(bdir, { recursive: true });
      git(['update-ref', 'refs/heads/batch', built.tip]);
      git(['bundle', 'create', '-q', join(bdir, 'batch.bundle'), 'refs/heads/batch', `^${base}`, ...[...new Set(built.entries.map((e) => `^${e.head}`))]]);
      console.log(`Dávka ${manifest.branch}: výchozí větev přinesla workflow (${built.entries.filter((e) => e.needsWf).map((e) => `#${e.n}`).join(', ') || 'push odmítnut'}) → push_wf (bundle, token s právem workflows)`);
    }
    console.log(`Dávka ${manifest.branch}: ${built.entries.length} PR (${built.entries.map((e) => `#${e.n}`).join(', ')}), strom ${manifest.tree.slice(0, 8)}, třída ${kind}`);
    for (const e of built.entries) if (e.resolved) console.log(`#${e.n}: konflikt vyřešen automaticky (${e.resolved.join(', ')})`);
    out({ proceed: true, manifest: JSON.stringify(manifest), kind, results: JSON.stringify(results), base, t0, push_wf: pushWf });
  } catch (err) {
    // An error while building = no batch, nothing is merged; the PRs keep their label for the next run.
    console.log(`::error::sestavení dávky selhalo: ${String(err.message).slice(0, 300)}`);
    none([...results, ...prs.map((p) => ({ n: p.n, status: 'skipped', reason: `sestavení dávky selhalo (${String(err.message).slice(0, 120)}) — čeká na příští běh` }))]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return 0;
}
