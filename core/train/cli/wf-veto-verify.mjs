// Ported from <upstream> scripts/release/wf-veto-verify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the CLI part and `planVeto` / `vetoNotice`
// (the decision logic is core/approval/wf-veto-verify.mjs, T2v2). VETO-WF-R2B-ZAPOJENI (#1267): may a workflow PR be merged through veto instead of the approver's tap?
// Runs ONLY from the default branch; reads the PR through the API, never runs or reads code from a PR checkout.
//   --plan    --pr N --sha S   await_wf: `veto` → notice through the `notify` adapter with /veto_N (skipped when the daemon's signature is on the head, #1373), wait for `vetoMin`
//                              (≤ vetoMin + 5 min), decide again and dispatch the ship-workflows workflow (mode=veto). `tap` → the tap request follows.
//   --verify  --pr N --sha S   ship-workflows › verify / merge_r*: environment + gate stamp + the same decision. Outputs `ok`, `result`.
//   --recheck --pr N --sha S   decision once more right before the merge step (a /veto_N during the queue).
// Port wiring (checklist T2c2b1 item 4/7): `checkEnvironment` into `verifyVeto` through `makeCheckEnvironment`, `defaultBranch` into gatherDecision / readCarry, the dispatch ref is the default
// branch, the workflow file comes from `names.shipWorkflows`, the notice goes ONLY through the notify adapter (no channel code here). Anything unclear = `tap` (fail closed).
import { SHA_RE, workflowVetoOn, gatherDecision, signedOnHead, verifyVeto } from '#core/approval/wf-veto-verify.mjs';
import { pragueTime } from '#core/approval/b-veto.mjs';
import { epochOf } from '#core/approval/recenzent-sign.mjs';
import { gateStampOk } from '#core/approval/workflows-approval.mjs';
import { makeCheckEnvironment } from '#core/train/workflows-path.mjs';
import { parseArgs, outputsTo, clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export const PR_RE = /^[1-9][0-9]{0,8}$/;
const WAIT_SLACK_S = 300;

/** One notice line in the format of the Recenzent veto notice. */
export const vetoNotice = ({ n, sha, nb, repo }) => `🟡 Sloučím #${n} (${sha.slice(0, 8)}, workflow) vetem ≥ ${pragueTime(nb)} → 🚫 /veto_${n} · https://github.com/${repo}/pull/${n}`;

/**
 * await_wf: `veto` / `wait` → notice (unless signedOnHead), wait for nb (bounded), decide again, dispatch the ship-workflows workflow (mode=veto).
 * `gather` = gatherDecision with the project's `defaultBranch` (tests replace it to reach a decision without the daemon's signature).
 * @returns {{ decision: 'veto'|'blocked'|'tap', result: object|null, reason?: string }}
 */
export async function planVeto(gh, { n, sha, cfg, send, sleep, defaultBranch, names, now = () => new Date(), gather = (g, a) => gatherDecision(g, { ...a, defaultBranch }) }) {
  if (typeof defaultBranch !== 'string' || !defaultBranch || !names?.shipWorkflows) return { decision: 'tap', result: null, reason: 'chybí výchozí větev nebo jméno workflow (fail closed)' };
  let d = await gather(gh, { n, sha, cfg, now });
  if (d.decision === 'blocked') return { decision: 'blocked', result: { n, status: 'blocked', reason: d.reason } };
  if (d.decision !== 'veto' && d.decision !== 'wait') return { decision: 'tap', result: null, reason: d.reason };
  const stamp = await gateStampOk(gh, sha);
  if (!stamp.ok) return { decision: 'tap', result: null, reason: `razítko brány chybí (${stamp.reason})` };
  const maxWait = Number(cfg?.riskB?.vetoMin) * 60 + WAIT_SLACK_S;
  const left = d.nb - epochOf(now());
  if (d.decision === 'wait' && !(left > 0 && left <= maxWait)) return { decision: 'tap', result: null, reason: 'lhůta veta je mimo čekání kapitána' };
  // POUCENI(#1373): one /veto_N per workflow PR — the daemon announces before it signs; skip only when its signature is on THIS head (#1441: carried signature = statuses of S).
  if (!signedOnHead({ statuses: d.statuses, cfg, repo: gh.repo, n, sha: d.carriedFrom ?? sha, now: now() })) await send(vetoNotice({ n, sha, nb: d.nb, repo: gh.repo }));
  if (d.decision === 'wait') {
    await sleep((left + 5) * 1000);
    d = await gather(gh, { n, sha, cfg, now });
  }
  if (d.decision === 'blocked') return { decision: 'blocked', result: { n, status: 'blocked', reason: d.reason } };
  if (d.decision !== 'veto') return { decision: 'tap', result: null, reason: d.reason };
  // POUCENI(#1267): the dispatch carries only the PR number, the SHA and the mode — `verify` (code from the default branch) decides about the merge again.
  await gh.call('POST', `/actions/workflows/${encodeURIComponent(names.shipWorkflows)}/dispatches`, { ref: defaultBranch, inputs: { pr: String(n), sha, mode: 'veto' } });
  return { decision: 'veto', result: { n, status: 'skipped', reason: `veto: lhůta uplynula, sloučí ${names.shipWorkflows}` } };
}

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const setOutputs = outputsTo(env);
  const prRaw = opt('--pr') ?? '';
  const sha = opt('--sha') ?? '';
  const mode = ['--plan', '--verify', '--recheck'].find((m) => flag(m));
  if (!mode || !PR_RE.test(prRaw) || !SHA_RE.test(sha)) { console.error('Použití: wf-veto-verify.mjs --plan | --verify | --recheck  --pr N --sha <40 hex>'); return 2; }
  const n = Number(prRaw);
  let gh;
  let ctx = null;
  try { gh = clientOf(deps, env); ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef }); } catch (err) { console.log(`::warning::konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 100)}) — fail closed`); }
  if (mode === '--plan') {
    // Switch off (or unreadable configuration) = no further API call → await_wf behaves exactly as before #1267 (tap).
    if (!ctx || !workflowVetoOn(ctx.cfg)) { setOutputs({ decision: 'tap' }); console.log(`#${n}: ${ctx ? 'riskB.workflowVeto vypnuto' : 'konfigurace nečitelná'} → klepnutí`); return 0; }
    let r;
    try {
      const notify = makeNotify(await loadNotify(ctx.project, deps));
      const send = async (text) => { const s = await notify(text, { level: 'warn' }); if (!s?.sent) console.log('::warning::Oznámení veta neodešlo'); };
      r = await planVeto(gh, { n, sha, cfg: ctx.cfg, send, sleep: deps.sleep ?? ((ms) => new Promise((res) => setTimeout(res, ms))), defaultBranch: ctx.defaultBranch, names: ctx.names, ...(deps.planOpts ?? {}) });
    } catch (err) {
      r = { decision: 'tap', result: null, reason: `veto selhalo: ${String(err?.message ?? err).slice(0, 120)} (fail closed)` };
    }
    console.log(`#${n}: ${r.decision}${r.reason ? ` — ${r.reason}` : ''}${r.result ? ` — ${r.result.reason}` : ''}`);
    setOutputs({ decision: r.decision, ...(r.result ? { result: JSON.stringify(r.result) } : {}) });
    return 0;
  }
  let v;
  try {
    if (!ctx) throw new Error('konfigurace výchozí větve nečitelná');
    v = await verifyVeto(gh, { n, sha, cfg: ctx.cfg, recheck: mode === '--recheck', checkEnvironment: makeCheckEnvironment({ cfg: ctx.cfg, defaultBranch: ctx.defaultBranch }), defaultBranch: ctx.defaultBranch });
  } catch (err) { v = { ok: false, reason: `ověření veta selhalo: ${String(err?.message ?? err).slice(0, 120)}` }; }
  console.log(v.ok ? `#${n}: veto platí pro ${sha.slice(0, 12)} → slučuje se` : `#${n}: veto neplatí — ${v.reason}`);
  setOutputs(v.ok
    ? { ok: true, result: JSON.stringify({ n, status: 'skipped', reason: 'ověřeno vetem, před sloučením' }) }
    : { ok: false, result: JSON.stringify({ n, status: v.quiet ? 'skipped' : 'refused', reason: v.reason }) });
  return 0;
}
