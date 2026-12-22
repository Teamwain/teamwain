// Ported from <upstream> scripts/release/batch-report.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Batch gate, step 5: summary through the `notify` adapter (always redacted by makeNotify) and into the run summary.
//   PREPARE_RESULTS='[…]' FINISH_RESULTS='[…]' MANIFEST='{…}' DEFERRED='[…]' GATES=2 T0=<epoch> STOP='{…}' node core/train/bin/batch-report.mjs --window noon
// The count of gates = finished gate jobs; minutes = from batch preparation until now. The manifest here is only a list of PR numbers (no trust decision), so no signature is needed.
import { batchParts } from '#core/messages/batch.mjs';
import { riskDetail } from '#core/risk/pr-risk.mjs';
import { parseArgs, summaryTo, runUrlOf, parseJson, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ argv, env, deps = {} }) {
  const { opt } = parseArgs(argv);
  const ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef });
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const results = [...parseJson(env.PREPARE_RESULTS, []), ...parseJson(env.FINISH_RESULTS, [])];
  // PRs of the batch without a result from finish (the gate or finish did not complete) must not be missing from the summary.
  for (const e of parseJson(env.MANIFEST, null)?.entries ?? []) {
    if (!results.some((r) => r.n === e.n)) results.push({ n: e.n, status: 'skipped', reason: 'dávka nedoběhla (brána nebo sloučení spadlo) — čeká na příští běh' });
  }
  const t0 = Number(env.T0);
  const minutes = Number.isFinite(t0) && t0 > 0 ? Math.max(0, Math.round(((deps.now ? deps.now() : Date.now()) / 1000 - t0) / 60)) : null;
  const runUrl = runUrlOf(env);
  const parts = batchParts({ window: opt('--window'), results, deferred: parseJson(env.DEFERRED, []), gates: Number(env.GATES) || 0, minutes, stop: parseJson(env.STOP, null), issue: parseJson(env.ISSUE, null), invariant: parseJson(env.INVARIANT, null), runUrl });
  const detail = [parts.detail, riskDetail(results, parseJson(env.RISK, {}))].filter(Boolean).join('\n');
  if (!parts.text) { if (detail) summaryTo(env)(detail); return 0; }
  await notify(parts.text, { detail, links: runUrl ? [runUrl] : [] });
  return 0;
}
