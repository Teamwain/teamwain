// Ported from <upstream> scripts/release/batch-decide.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Batch gate, step 3: after the gate decides what next (hosted, reads job outputs only).
//   MANIFEST='{…}' G0_RESULT=failure G0_KIND=code G0_TREE=… [P1_RESULT=… …] node core/train/bin/batch-decide.mjs --upto 0 --github-output
// Port: the manifest shape is validated first (invalid = state abort, nothing is merged).
// Outputs: state (probe|done|abort), probe, sha, tree, merge, culprit. No state is stored, it is replayed from the gate results (batch-bisect.mjs).
import { bisect, outcomesFromEnv } from '#core/train/batch-bisect.mjs';
import { prefixOf } from '#core/train/batch-manifest.mjs';
import { parseArgs, outputsTo, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { readManifest } from './batch-common.mjs';

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const upto = Number(opt('--upto', '0'));
  const setOutputs = outputsTo(env);
  const emit = (o) => { console.log(JSON.stringify(o)); if (flag('--github-output')) setOutputs({ probe: '', sha: '', tree: '', merge: '', culprit: '', ...o }); };
  let ctx;
  try { ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef }); } catch (err) { emit({ state: 'abort', reason: `konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 120)})` }); return 0; }
  const m = readManifest(env);
  if (!m.ok) { emit({ state: 'abort', reason: `manifest: ${m.reason}` }); return 0; }
  const manifest = m.manifest;
  const r = bisect(manifest.entries.length, outcomesFromEnv(env, upto));
  if (r.state === 'probe') {
    const p = prefixOf(manifest, r.prefix);
    console.log(`Další brána: prefix ${r.prefix} (PR ${manifest.entries.slice(0, r.prefix).map((e) => `#${e.n}`).join(', ')})`);
    emit({ state: 'probe', probe: r.prefix, sha: p.commit, tree: p.tree });
  } else {
    console.log(r.state === 'done' ? `Rozhodnuto: sloučit prefix ${r.merge}${r.culprit ? `, viník = PR č. ${r.culprit} (#${manifest.entries[r.culprit - 1].n})` : ''}` : `Přerušeno: ${r.reason}`);
    emit({ state: r.state, merge: r.merge ?? '', culprit: r.culprit ?? '' });
  }
  return 0;
}
