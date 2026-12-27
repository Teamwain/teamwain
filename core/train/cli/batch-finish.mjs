// Ported from <upstream> scripts/release/batch-finish.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Batch gate, step 4: merge after the gate (hosted, write token, WITHOUT PR code).
//   GH_TOKEN=… GITHUB_REPOSITORY=… MANIFEST='{…}' G0_RESULT=… G0_KIND=… G0_TREE=… [P1_… P2_… P3_…] node core/train/bin/batch-finish.mjs --github-output
// The decision is replayed from the gate results (batch-bisect.mjs), then finishBatch merges the tested prefix. Outputs: result (JSON array), stop, issue, invariant, gates.
// A STOP after the first merge or a tree mismatch = an alert through the notify adapter and the issue `master-red`; nothing is reverted automatically.
// #1262: CAPTAIN_WORKFLOWS_TOKEN = a second client ONLY for the PATCH of the PR branch of `needsWf` entries; everything else GH_TOKEN. PUSH_WF = result of job push_wf; failed = nothing is merged.
// Port (docs/rozhodnuti/T2c2c-davky.md): the manifest shape is validated FIRST (invalid = nothing is merged); `defaultBranch`, `names`, `allowlist` come from the default-branch context;
// the veto is re-read right before each merge (`vetoStillOpen` through `mergePr`); the label sync of merged issues is the injectable `deps.afterMerge` (none by default, as in finish.mjs).
import { appendFileSync } from 'node:fs';
import { stampGate } from '#core/gate/gate-status.mjs';
import { bisect, outcomesFromEnv } from '#core/train/batch-bisect.mjs';
import { verifyTests } from '#core/train/batch-manifest.mjs';
import { finishBatch, deleteBatchBranch, gateInfraDecision } from '#core/train/batch-finish.mjs';
import { vetoStillOpen } from '#core/approval/b-veto-merge.mjs';
import { parseArgs, outputsTo, runUrlOf, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { readManifest } from './batch-common.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const runUrl = runUrlOf(env);
  const emit = (o) => { if (flag('--github-output')) outputsTo(env)(o); };
  const nothing = (kind, reason) => { console.log(`Nic ke sloučení (${reason}).`); emit({ result: '[]', stop: JSON.stringify({ kind, reason, partial: false }), issue: '', invariant: '', gates: 0 }); return 0; };
  const gh = clientOf(deps, env);
  let ctx;
  try { ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef }); } catch (err) { return nothing('context', `konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 120)})`); }
  if (ctx.mergeBlocked) return nothing('context', ctx.mergeBlocked);
  const m = readManifest(env);
  if (!m.ok) return nothing('manifest', `manifest neplatný: ${m.reason}`);
  const { manifest } = m;
  const { cfg, defaultBranch, names } = ctx;
  const outcomes = outcomesFromEnv(env);
  const gates = outcomes.filter((o) => o.result !== 'skipped').length;
  // DLUH-131 (#1219): a red gate of the whole batch from infrastructure = once again without a culprit and without bisecting; the second time on the same heads the usual behaviour.
  const infraDecision = outcomes[0]?.result === 'failure' ? await gateInfraDecision({ gh, manifest, ids: { runId: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT }, runUrl }) : null;
  const pushWfFailed = ['failure', 'cancelled'].includes(env.PUSH_WF);
  const d = infraDecision ? { state: 'infra' } : bisect(manifest.entries.length, outcomes);
  let decision;
  if (pushWfFailed) decision = { merge: 0, abort: `push větve dávky tokenem s právem workflows (job push_wf) skončil „${env.PUSH_WF}“` };
  else if (infraDecision) decision = infraDecision;
  else if (d.state === 'probe') decision = { merge: 0, abort: 'půlení nedoběhlo (chybí výsledek další brány)' };
  else if (d.state === 'abort') decision = { merge: 0, abort: d.reason };
  else {
    const vt = verifyTests(manifest, d.tests);
    decision = vt.ok ? { merge: d.merge, culprit: d.culprit, undecided: d.undecided, probes: Math.max(0, d.tests.length - 1) } : { merge: 0, abort: vt.reason };
  }
  const kind = d.tests?.find((t) => t.prefix === decision.merge && t.result === 'success')?.kind ?? 'code';
  console.log(`Rozhodnutí: sloučit prefix ${decision.merge}${decision.culprit ? `, viník č. ${decision.culprit}` : ''}${decision.abort ? `, přerušeno: ${decision.abort}` : ''} (bran: ${gates}, třída razítka: ${kind})`);

  // The gate stamp on the PR head (description "dávka <tree>") is written HERE (write token), not in the gate with PR code.
  const stampFn = deps.stampFn ?? (async ({ sha, tree }) => {
    const r = await stampGate(gh, { sha, result: 'success', kind, source: 'batch', tree, targetUrl: runUrl, docsVerify: 'if-absent' });
    return { ok: r.ok && r.wrote.some((w) => w.startsWith('brana/check-full=success')), reason: r.notes.join('; ') };
  });
  // VETO-B2-5 (#1010): the veto before each merge of the batch (`resolved` from the manifest; missing = no conflict).
  const vetoCheck = ({ n, sha, resolved }) => vetoStillOpen(gh, { n, sha, cfg, repo: gh.repo, resolved, defaultBranch });
  const ghWf = env.CAPTAIN_WORKFLOWS_TOKEN && manifest.entries.some((e) => e.needsWf === true) ? clientOf(deps, env, { token: env.CAPTAIN_WORKFLOWS_TOKEN }) : null;
  // PRs read BEFORE the merge (a GET after it may still return merged:false) for the label sync hook.
  const prePulls = new Map();
  if (typeof deps.afterMerge === 'function') for (const e of manifest.entries) { try { prePulls.set(e.n, await gh.call('GET', `/pulls/${e.n}`)); } catch { /* the hook reads it itself */ } }
  const r = await finishBatch({ gh, cfg, manifest, decision, stampFn, defaultBranch, names, allowlist: ctx.allowlist, runUrl, vetoCheck, ghWf, lang: pickLanguage({ config: ctx.project }), ...(deps.finishOpts ?? {}) });
  for (const x of r.results) console.log(`#${x.n}: ${x.status} — ${x.reason}`);
  if (r.invariant) console.log(r.invariant.ok ? `✅ invariant: strom výchozí větve = strom otestované dávky${r.invariant.moved ? ` (${r.invariant.note})` : ` (${r.invariant.actual.slice(0, 8)})`}` : `🔴 INVARIANT PORUŠEN: ${r.invariant.reason}`);
  if (r.stop) console.log(`${r.stop.partial ? '🔴' : '🟠'} STOP (${r.stop.kind}): ${r.stop.reason}`);

  // POUCENI(#1432): a merge with the run token does not start the label sync, so it runs here, after the result (its failure never changes the merge).
  const labelLines = [];
  if (typeof deps.afterMerge === 'function') {
    for (const x of r.results.filter((y) => y.status === 'merged')) {
      try { labelLines.push(...((await deps.afterMerge({ gh, n: x.n, merged: prePulls.get(x.n) ? { ...prePulls.get(x.n), merged: true, merge_commit_sha: x.reason } : null, log: (s) => console.log(`🎯 ${s}`) })) ?? [])); } catch (e) { labelLines.push(`⚠️ štítky #${x.n}: ${String(e?.message ?? e).slice(0, 200)}`); }
    }
  }
  for (const line of labelLines) console.log(line);
  try { if (env.GITHUB_STEP_SUMMARY && labelLines.length) appendFileSync(env.GITHUB_STEP_SUMMARY, `${labelLines.join('\n')}\n`); } catch { /* the summary is only information */ }

  // The batch branch is deleted unless it stays for analysis (default branch on an intermediate tree / a broken invariant).
  if (!r.stop?.partial) await deleteBatchBranch(gh, manifest);
  // POUCENI(#1483): a stopped batch = ONE message; the 🔴 line is sent by the batch summary (batch-report), here only the cause to the log and the run summary.
  if (r.stop?.partial) {
    await makeNotify(await loadNotify(ctx.project, deps))('', { detail: `🔴 Dávka zastavena: ${r.stop.kind === 'invariant' ? 'výchozí větev ≠ otestovaný strom dávky' : 'výchozí větev stojí na neotestovaném mezistromu'}${r.issue ? ` (issue #${r.issue.number})` : ''} — ${String(r.stop.reason ?? '')}\n${runUrl}` });
  }
  emit({ result: JSON.stringify(r.results), stop: r.stop ? JSON.stringify(r.stop) : '', issue: r.issue ? JSON.stringify(r.issue) : '', invariant: r.invariant ? JSON.stringify(r.invariant) : '', gates });
  return 0;
}
