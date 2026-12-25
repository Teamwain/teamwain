// Ported from <upstream> scripts/release/captain-finish.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Captain, step 3 of 3 for ONE PR (hosted, WITHOUT PR code): gate green and head unchanged → squash merge with `sha`; otherwise ship-blocked + comment.
//   GATE_RESULT=success|failure|cancelled|skipped node core/train/bin/captain-finish.mjs --pr 123 --sha <gated sha> [--workflows] [--up-to-date] [--master S] [--test-merge M --tested-tree T] [--regates-left K] [--regate-note]
// Output `result` (JSON { n, status: merged|blocked|…, reason, resolved? }). RESOLVED = files the captain resolved a conflict in (goes into the summary).
// Port wiring (checklist T2c2b1): `vetoStillOpen` right before PUT …/merge, `allowlist` + `names` + `defaultBranch` into mergePr, configuration from the default branch only.
// 🛑 The merge is NEVER attempted when: the default branch is unknown / its configuration cannot be read (the context throws), the checkout configuration differs from the default
// branch (`ctx.mergeBlocked`), or the tap/veto data is unreadable (`riskB` of an unreadable file = tap with requireTap, see loadTrainContext).
// Deferred (docs/rozhodnuti/T2c2b2-kapitan-cli.md): the label sync of merged issues (`syncMergedPr`, ops) — an injectable `deps.afterMerge`, none by default.
import { blockPr, mergePr, gateVerdict } from '#core/train/captain.mjs';
import { deferPr, DEFER_SETUP_REASON } from '#core/train/captain-defer.mjs';
import { countGateCancels, gateCancelNote, countGateInfra, gateInfraNote } from '#core/gate/gate-status.mjs';
import { classifyRunGate } from '#core/train/gate-infra.mjs';
import { vetoStillOpen, parseResolvedStrict } from '#core/approval/b-veto-merge.mjs';
import { checkTestMerge, regateNote } from '#core/train/wf-priority.mjs';
import { parseArgs, outputsTo, runUrlOf, parseJson, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const setOutputs = outputsTo(env);
  const n = Number(opt('--pr'));
  const sha = opt('--sha');
  const runUrl = runUrlOf(env);
  const result = (o) => setOutputs({ result: JSON.stringify(o) });
  if (flag('--regate-note')) {
    const ctx0 = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef });
    await makeNotify(await loadNotify(ctx0.project, deps))(regateNote(n), { level: 'warn' });
    return 0;
  }
  if (!Number.isInteger(n) || n <= 0 || !/^[0-9a-f]{40}$/.test(sha ?? '')) { console.log('Nic ke sloučení.'); result({ n: n || null, status: 'skipped', reason: 'nic ke sloučení' }); return 0; }
  const resolved = (() => { const v = parseJson(env.RESOLVED, []); return Array.isArray(v) ? v.map(String) : []; })();
  const extra = resolved.length ? { resolved } : {};
  const gh0 = clientOf(deps, env);
  let ctx;
  try { ctx = await loadTrainContext({ gh: gh0, env, root: deps.root, readRef: deps.readRef }); } catch (err) {
    // Fail closed: without the configuration of the default branch nothing is merged (no PUT, no label change).
    const reason = `nesloučeno: konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 120)})`;
    console.log(`#${n}: ${reason}`);
    result({ n, status: 'skipped', reason, ...extra });
    return 0;
  }
  const { cfg, defaultBranch, names } = ctx;
  if (ctx.mergeBlocked) {
    const reason = `nesloučeno: ${ctx.mergeBlocked}`;
    console.log(`#${n}: ${reason}`);
    result({ n, status: 'skipped', reason, ...extra });
    return 0;
  }
  const workflows = flag('--workflows');
  if (workflows && !env.CAPTAIN_WORKFLOWS_TOKEN) {
    const detail = `v environmentu ${names.environment} chybí secret ${names.secret}`;
    console.log(`#${n}: ${DEFER_SETUP_REASON} — ${detail}`);
    await deferPr(gh0, n, runUrl, { how: 'workflows-setup', detail, names, defaultBranch });
    result({ n, status: 'deferred', reason: DEFER_SETUP_REASON, ...extra });
    return 0;
  }
  const gh = workflows ? clientOf(deps, env, { token: env.CAPTAIN_WORKFLOWS_TOKEN }) : gh0;
  // DLUH-1A (#1083, point 17): only `failure` is the PR's fault; a cancelled / skipped gate changes no label (gateVerdict). Review #1086 point 3: the second `cancelled` on the same head = ship-blocked.
  const gateResult = env.GATE_RESULT;
  let priorCancels = 0;
  if (gateResult === 'cancelled') { try { priorCancels = countGateCancels(await gh.paginate(`/issues/${n}/comments`), sha); } catch { /* unreadable = first cancel */ } }
  // DLUH-131 (#1219): `failure` from infrastructure = once again, block only the second time. Fail closed: an API error or unreadable comments = block as before.
  let infra = false;
  let infraStep = '';
  let priorInfra = 0;
  if (gateResult === 'failure') {
    const slot = /^[1-8]$/.test(String(env.GATE_SLOT ?? '')) ? env.GATE_SLOT : '';
    const c = await classifyRunGate(gh, { runId: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, ...(slot ? { nameIncludes: `PR č. ${slot} v pořadí /` } : {}) });
    if (c.kind === 'infra') {
      try { priorInfra = countGateInfra(await gh.paginate(`/issues/${n}/comments`, { strict: true }), sha); infra = true; infraStep = c.step; } catch { /* unreadable comments = block */ }
    }
  }
  const verdict = gateVerdict(gateResult, { priorCancels, infra, priorInfra, infraStep });
  if (verdict.action === 'block') {
    await blockPr(gh, cfg, n, verdict.reason, runUrl, { sha, lang: pickLanguage({ config: ctx.project }) });
    result({ n, status: 'blocked', reason: verdict.reason, ...extra });
    return 0;
  }
  if (verdict.action === 'skip') {
    console.log(`#${n}: ${verdict.reason}`);
    if (gateResult === 'cancelled') { try { await gh.call('POST', `/issues/${n}/comments`, { body: gateCancelNote(sha, runUrl) }); } catch (err) { console.log(`#${n}: značka zrušené brány nezapsána (${String(err?.message ?? err).slice(0, 120)})`); } }
    if (verdict.infra) { try { await gh.call('POST', `/issues/${n}/comments`, { body: gateInfraNote(sha, runUrl, infraStep) }); } catch (err) { console.log(`#${n}: značka infra pádu brány nezapsána (${String(err?.message ?? err).slice(0, 120)})`); } }
    result({ n, status: 'skipped', reason: verdict.reason, ...extra });
    return 0;
  }
  const testedMaster = opt('--master') || null;
  // VETO-B2-5 (#1010): veto right before the merge — only the path without `--workflows` (that one has its own tap). `resolved` strictly: unreadable RESOLVED = unreadable.
  const resolvedStrict = parseResolvedStrict(env.RESOLVED);
  const vetoCheck = workflows ? null : ({ n: pr, sha: head }) => vetoStillOpen(gh, { n: pr, sha: head, cfg, repo: gh.repo, resolved: resolvedStrict, defaultBranch });
  const testMerge = opt('--test-merge') || null;
  if (testMerge) {
    // #1265: re-gate — the gate tested GitHub's test merge; merged only when it is exactly [testedMaster, sha] with the tree from the gate.
    let tm;
    try { tm = checkTestMerge(await gh.call('GET', `/commits/${testMerge}`), { master: testedMaster, head: sha }); } catch (err) { tm = { ok: false, reason: String(err?.message ?? err).slice(0, 120) }; }
    const want = opt('--tested-tree');
    if (tm.ok && (tm.tree !== want || tm.tree !== env.GATE_TREE)) tm = { ok: false, reason: `strom z brány (${String(env.GATE_TREE).slice(0, 8)}) není strom testovacího sloučení (${tm.tree.slice(0, 8)})` };
    if (!tm.ok) {
      const reason = `odloženo (workflow; přebrana neověřena: ${tm.reason})`;
      console.log(`#${n}: ${reason}`);
      await deferPr(gh, n, runUrl, { how: 'workflows-stale', names, defaultBranch });
      result({ n, status: 'deferred', reason, ...extra });
      return 0;
    }
  }
  const regatesLeft = opt('--regates-left') == null ? null : Number(opt('--regates-left'));
  const r = await mergePr(gh, n, sha, { requireUpToDate: flag('--up-to-date'), workflowsAllowed: workflows, testedMaster, gateMaster: env.GATE_MASTER || null, regatesLeft, requireCurrentMaster: true, vetoCheck, names, allowlist: ctx.allowlist, defaultBranch });
  if (!r.ok && r.regate) {
    console.log(`#${n}: ${r.reason} (výchozí větev ${r.master.slice(0, 8)}, testovací sloučení ${r.testMerge.slice(0, 8)})`);
    setOutputs({ result: JSON.stringify({ n, status: 'regate', reason: r.reason, ...extra }), regate: 'true', master: r.master, test_merge: r.testMerge, tree: r.tree });
    return 0;
  }
  if (!r.ok && r.deferred) {
    console.log(`#${n}: ${r.reason}`);
    await deferPr(gh, n, runUrl, { how: r.how, detail: r.detail, names, defaultBranch });
    result({ n, status: 'deferred', reason: r.reason, ...extra });
    return 0;
  }
  if (!r.ok) {
    console.log(`#${n}: ${r.reason}`);
    if (!r.quiet) await blockPr(gh, cfg, n, r.reason, runUrl, { sha, lang: pickLanguage({ config: ctx.project }) });
    result({ n, status: r.quiet ? 'skipped' : 'blocked', reason: r.reason, ...extra });
    return 0;
  }
  console.log(`#${n}: sloučeno (${r.commit.slice(0, 8)})`);
  result({ n, status: 'merged', reason: r.commit.slice(0, 8), ...extra });
  // POUCENI(#1112): a merge with the run token does not start the label sync, so the captain aligns the issue labels itself, AFTER the result is written; its failure never changes the merge.
  if (!workflows && typeof deps.afterMerge === 'function') {
    let lines;
    try { lines = await deps.afterMerge({ gh, n, merged: r.pull, log: (m) => console.log(`🎯 ${m}`) }); } catch (e) { lines = [`⚠️ štítky #${n}: ${String(e?.message ?? e).slice(0, 200)}`]; }
    for (const line of lines ?? []) console.log(line);
  }
  return 0;
}
