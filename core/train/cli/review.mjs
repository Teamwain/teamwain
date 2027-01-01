// Ported from <upstream> scripts/release/captain-review.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// SHIP-SHA-1: job `verify` of the captain. BEFORE preparation (update-branch) it checks that the PR head is exactly the reviewed SHA (or derived from it by a clean
// default-branch merge), that the label was given by an actor from trust.actors and that the risk over the verified SHA matches the plan (core/approval/review-verify.mjs).
//   per PR:  GH_TOKEN=… RELEASE_APPROVAL_HMAC_KEY=… PLAN_RISK='{"7":"A"}' node core/train/bin/captain-review.mjs --pr 123 --github-output
//   batch:   … ORDER='[501,502]' … --batch --github-output
// Port wiring (checklist T2c2b1): allowlist + stavPaths, runtimeSa, defaultBranch, riskConfig, cfg.riskB = normalizeRiskB(...) and an explicit `vetoOk: undefined` on the workflows path (T2v1).
// 🔴 Security: no checkout of PR code (the clone has objects only, no work tree and no hooks), the HMAC key is read once and removed from the environment before git runs.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deferPr, DEFER_REVIEW_SETUP_REASON } from '#core/train/captain-defer.mjs';
import { makeGit, authEnv } from '#core/merge/conflict-resolve.mjs';
import { gitRemote } from '#core/github/host.mjs';
import { rejectReviewPr, REVIEW_KEY_NAME } from '#core/approval/review-record.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { fetchObjects } from '#core/github/review-clone.mjs';
import { bApprovalChainOk } from '#core/approval/b-approval.mjs';
import { REVIEW_CHANGED_REASON, REVIEW_MISSING_REASON } from '#core/messages/skip-reasons.mjs';
import { makeVetoOk, pragueTime } from '#core/approval/b-veto.mjs';
import { parseArgs, outputsTo, runUrlOf, parseJson, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const setOutputs = outputsTo(env);
  const batch = flag('--batch');
  const prs = (batch ? parseJson(env.ORDER, []) : [Number(opt('--pr'))]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const planRisk = parseJson(env.PLAN_RISK, {});
  const runUrl = runUrlOf(env);
  // POUCENI(#615): the HMAC key leaves the environment before git starts (PR objects are data, not code, but the key must not be within their reach).
  const key = env[REVIEW_KEY_NAME];
  const wfPath = env.WORKFLOWS_PATH === 'true';
  const accepted = [];
  const verified = {};
  const results = [];
  const emit = () => {
    if (!flag('--github-output')) return;
    if (batch) setOutputs({ proceed: accepted.length > 0, order: JSON.stringify(accepted), verified: JSON.stringify(verified), results: JSON.stringify(results) });
    else setOutputs({ proceed: accepted.length > 0, sha: verified[prs[0]] ?? '', result: results.length ? JSON.stringify(results[0]) : '' });
  };
  const crash = (n, err) => ({ n, status: 'skipped', reason: `${batch ? 'dávka nedoběhla' : 'nezpracováno (běh skončil dřív)'}: kontrola review na SHA selhala (${String(err?.message ?? err).slice(0, 120)})` });
  if (prs.length === 0) { console.log('Žádný PR k ověření.'); emit(); return 0; }
  const gh = clientOf(deps, env);
  let ctx;
  try { ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef }); } catch (err) {
    // Configuration of the default branch unreadable: nothing passes, no label is removed (fail closed).
    console.log(`::error::konfigurace výchozí větve nejde přečíst (${String(err.message).slice(0, 160)})`);
    for (const n of prs) results.push(crash(n, err));
    emit();
    return 0;
  }
  const { defaultBranch } = ctx;
  // SHIP-B-1: the workflows path has its own tap (wfa), which is also the B approval — tapping twice makes no sense.
  const cfg = wfPath ? { ...ctx.cfg, riskB: { ...ctx.cfg.riskB, requireTap: false } } : ctx.cfg;
  if (!key || String(key).length < 32) {
    const detail = `v environmentu ${ctx.names.environment} chybí secret ${ctx.names.hmacSecret}`;
    console.log(`${DEFER_REVIEW_SETUP_REASON} — ${detail}`);
    for (const n of prs) {
      try { await deferPr(gh, n, runUrl, { how: 'review-setup', detail, names: ctx.names, defaultBranch }); } catch (err) { console.log(`::warning::#${n}: komentář se nepodařilo přidat (${String(err.message).slice(0, 80)})`); }
      results.push({ n, status: 'deferred', reason: DEFER_REVIEW_SETUP_REASON });
    }
    emit();
    return 0;
  }
  delete env[REVIEW_KEY_NAME];
  const dir = deps.git ? null : mkdtempSync(join(env.RUNNER_TEMP ?? tmpdir(), 'captain-review-'));
  try {
    let git = deps.git;
    if (!git) {
      git = makeGit(dir, authEnv(env.GH_TOKEN));
      git(['init', '-q']);
      git(['remote', 'add', 'origin', gitRemote(gh.repo)]);
      git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', `+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`]);
    }
    // VETO-B2-4 (#1009): vetoOk only in mode `veto`; on the workflows path EXPLICITLY undefined (T2v1: it has its own tap, `reviewPr` must not install the verifier).
    const vetoOk = wfPath ? undefined : makeVetoOk({ gh, cfg, runtimeSa: ctx.runtimeSa, riskConfig: ctx.riskConfig, defaultBranch, log: (m) => console.log(m) });
    for (const n of prs) {
      try {
        const o = await (deps.reviewPr ?? reviewPr)({ gh, git, cfg, defaultBranch, key, planRisk, riskConfig: ctx.riskConfig, runtimeSa: ctx.runtimeSa, allowlist: ctx.allowlist, stavPaths: ctx.stavPaths, fetchObjects: (deps.fetchObjects ?? fetchObjects)(git, n), tapOk: (num, chain) => bApprovalChainOk(gh, { key, n: num, chain }), vetoOk }, n);
        if (o.kind === 'accept') {
          console.log(`#${n}: hlava ${o.sha.slice(0, 8)} ${o.via === 'reviewed' ? 'je zrevidované SHA' : `je odvozená od zrevidovaného ${o.reviewed.slice(0, 8)} (${o.steps} merge výchozí větve)`}, štítek dal ${o.by}, riziko ${o.risk.level}${o.tapped ? ' (odklepnuto)' : ''}`);
          if (o.vetoed) console.log(`#${n}: přijato vetem (podpis t=${o.vetoed.t}, lhůta do ${pragueTime(o.vetoed.nb)} uplynula)`);
          accepted.push(n);
          verified[n] = o.sha;
        } else if (o.kind === 'reject') {
          const prefix = o.rejectKind === 'missing' ? REVIEW_MISSING_REASON : REVIEW_CHANGED_REASON;
          console.log(`#${n}: ${prefix} — ${o.reason}`);
          await rejectReviewPr(gh, cfg, n, { reason: o.reason, sha: o.sha, runUrl, kind: o.rejectKind });
          results.push({ n, status: 'skipped', title: o.title, reason: `${prefix}: ${o.reason}` });
        } else {
          console.log(`#${n}: ${o.reason}`);
          results.push({ n, status: 'skipped', reason: o.reason });
        }
      } catch (err) {
        console.log(`::warning::#${n}: kontrola review selhala, PR se v tomto běhu přeskočí a štítek zůstane (${String(err.message).slice(0, 160)})`);
        results.push(crash(n, err));
      }
    }
  } catch (err) {
    // The common start failed (clone, fetch of the default branch): nothing passes, no label is removed.
    console.log(`::error::${String(err.message).slice(0, 200)}`);
    accepted.length = 0;
    for (const k of Object.keys(verified)) delete verified[k];
    const done = new Set(results.map((r) => r.n));
    for (const n of prs.filter((x) => !done.has(x))) results.push(crash(n, err));
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  emit();
  return 0;
}
