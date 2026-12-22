// Ported from <upstream> scripts/release/lib/batch-plan.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Plan of the BATCH gate, pure functions (no network, no disk). Generalised: the bot regen PR check is `isRegenPr(pull, cfg.regenBranches)` in cli/plan-lib.mjs (no second copy); the gate job names accept any runner label.
import { planWindow } from './train.mjs';

const WORKFLOWS_PREFIX = '.github/workflows/';

// POUCENI(#1833): a bot PR of regenerated docs never enters the batch (isRegenPr in cli/plan-lib.mjs, branch names = cfg.regenBranches); test batch-regen.test.mjs

/** Mění PR něco v `.github/workflows/`? (podle seznamu změněných souborů z API) */
export const touchesWorkflows = (files) => files.some((f) => f.startsWith(WORKFLOWS_PREFIX));

/**
 * @param prs  [{ number, title, files, draft?, labels? }] — už vyfiltrované na `ready-to-ship`
 * @param opts  { waveRemainder } jako planWindow (VELKA-VLNA-1); { size } = KAPITAN-PLOVOUCI: strop dávky místo `limits.maxPerWindow` (bez `size` přesně dnešek)
 * @returns { order, deferred } jako planWindow; `order` je po [shared] přečíslované (rank 1..n)
 */
export function planBatch(prs, cfg, opts = {}) {
  const wf = prs.filter((pr) => touchesWorkflows(pr.files ?? []));
  const rest = prs.filter((pr) => !touchesWorkflows(pr.files ?? []));
  const { size, ...windowOpts } = opts;
  const windowCfg = Number.isInteger(size) && size >= 0 ? { ...cfg, limits: { ...cfg.limits, maxPerWindow: size } } : cfg;
  const { order, deferred } = planWindow(rest, windowCfg, windowOpts);
  const deferredWf = wf.map((pr) => ({ ...pr, kind: 'workflows', reason: 'PR mění .github/workflows — do dávky nikdy, slučuje se ručně (kapitán nemá právo workflows)' }));
  // [shared] na konec: planWindow ho řadí poslední, ale hotfix ho může předběhnout. Stabilní přesun, pak přečíslování.
  const sorted = [...order.filter((p) => p.kind !== 'shared'), ...order.filter((p) => p.kind === 'shared')].map((p, i) => ({ ...p, rank: i + 1 }));
  return { order: sorted, deferred: [...deferred, ...deferredWf] };
}

// ── Plovoucí velikost dávky (KAPITAN-PLOVOUCI) ─────────────────────────────────────────────────────────────────────────────
// Místo pevného stropu `limits.maxPerWindow` se velikost dávky odvodí z fronty a z historie pádů bran (ostré běhy kapitána za posledních
// `historyHours`). Čisté funkce (`gateSamples`, `validateAdaptive`, `adaptiveBatchSize`, `batchSizeLine`) bez sítě a času ze systému;
// IO `loadGateSamples` je v lib/gate-samples.mjs (vložený klient `gh`, `now` se předává). Chyba čtení historie = `null` → pevný strop (dnešek).
//
// Vzorec: p̂ = (pády + priorFailRate·priorWeight) / (otestovaná PR + priorWeight);
//         nByHistory = floor(ln(greenTarget) / ln(1 − p̂)) (min 1; p̂ ≥ 1 → 1; p̂ ≤ 0 → hardMax);
//         size = max(1, min(fronta, nByHistory, hardMax)). Žádný pevný strop kromě pojistky `hardMax`.

// Přesné názvy jobů (ověřeno na běhu kapitána 16. 11. 2026): slot `… / PR č. K v pořadí / Brána check:full (RUNNER)` = 1 PR,
// dávka `… / Brána check:full (RUNNER) — celá dávka (N PR)` = N PR; sondy `… — prefix k z n` se nepočítají (nejsou nezávislé).
// Generalised: the runner label in parentheses is any (upstream: `(RUNNER)`).
const SLOT_GATE = /Brána check:full( \([^)]*\))?$/;
const BATCH_GATE = /Brána check:full( \([^)]*\))? — celá dávka \((\d+) PR\)$/;
const DECIDED = new Set(['success', 'failure']);

/** Vzorky bran z jobů jednoho běhu: [{ prs, failed }]. Cancelled / skipped / timed_out a sondy se vynechají. */
export function gateSamples(jobs) {
  const out = [];
  for (const job of jobs ?? []) {
    if (!DECIDED.has(job?.conclusion)) continue;
    const name = String(job.name ?? '');
    const batch = name.match(BATCH_GATE);
    const prs = batch ? Number(batch[2]) : (SLOT_GATE.test(name) ? 1 : 0);
    if (prs >= 1) out.push({ prs, failed: job.conclusion === 'failure' });
  }
  return out;
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** Platná konfigurace `limits.batchAdaptive`, jinak null + důvod. `enabled` musí být přesně true. */
export function validateAdaptive(adaptive) {
  if (!adaptive || adaptive.enabled !== true) return { cfg: null, why: 'plovoucí velikost vypnutá nebo nenastavená' };
  const { greenTarget, priorFailRate, priorWeight, historyRuns, historyHours, hardMax } = adaptive;
  const ok = finite(greenTarget) && greenTarget > 0 && greenTarget < 1
    && finite(priorFailRate) && priorFailRate >= 0 && priorFailRate < 1
    && finite(priorWeight) && priorWeight >= 0
    && Number.isInteger(historyRuns) && historyRuns >= 1
    && finite(historyHours) && historyHours > 0
    && Number.isInteger(hardMax) && hardMax >= 1;
  return ok ? { cfg: { greenTarget, priorFailRate, priorWeight, historyRuns, historyHours, hardMax }, why: '' } : { cfg: null, why: 'neplatná konfigurace limits.batchAdaptive' };
}

/**
 * @param queue    počet PR, která by šla do dávky (fronta po filtrech plánu)
 * @param samples  [{ prs, failed }] | null (null = historie nečitelná)
 * @param cfg      platná konfigurace z validateAdaptive
 * @param fallback pevný strop (`limits.maxPerWindow`) pro nečitelnou historii
 * @returns { size, reason, stats }
 */
export function adaptiveBatchSize({ queue, samples, cfg, fallback }) {
  const q = Math.max(0, Math.floor(queue));
  if (samples === null || samples === undefined) return { size: Math.min(q, fallback), reason: 'historie nečitelná — pevný strop', stats: null };
  const tested = samples.reduce((s, x) => s + x.prs, 0);
  const fails = samples.filter((x) => x.failed).length;
  const p = (fails + cfg.priorFailRate * cfg.priorWeight) / (tested + cfg.priorWeight);
  let byHistory;
  if (!(p > 0)) byHistory = cfg.hardMax;
  else if (p >= 1) byHistory = 1;
  else byHistory = Math.max(1, Math.floor(Math.log(cfg.greenTarget) / Math.log(1 - p)));
  const size = Math.max(q === 0 ? 0 : 1, Math.min(q, byHistory, cfg.hardMax));
  return { size, reason: '', stats: { p, tested, fails, byHistory, queue: q, hardMax: cfg.hardMax, greenTarget: cfg.greenTarget } };
}

/** Řádek plánu o velikosti dávky (nebo důvod fallbacku). */
export function batchSizeLine({ result, queue, fallbackWhy = '' }) {
  if (!result) return `⚠️ Dávka: plovoucí velikost se nepoužije (${fallbackWhy}) — pevný strop`;
  if (!result.stats) return `⚠️ Dávka: ${result.size} z fronty ${queue} (${result.reason})`;
  const s = result.stats;
  return `Dávka: ${result.size} z fronty ${queue} (selhání p̂ = ${(s.p * 100).toFixed(1)} % z ${s.tested} PR / ${s.fails} pádů, cíl zelené ≥ ${Math.round(s.greenTarget * 100)} %, pojistka ${s.hardMax})`;
}

// ── Brake on a red default branch (MASTER-RED-BRZDA-1) ─────────────────────────────────────────────────────────────────────
// POUCENI(#2108): a red default branch made every batch fail and the captain halved it for nothing (~26 min per probe) and gave 3 PRs a false ship-blocked.
// Signal = the check run of the master-health gate job on the CURRENT sha of the default branch (not the master-red issue, it can be open for another reason).
// Unknown / uncertain state (no run, running, cancelled, another sha, API error) = no brake. Test: __tests__/master-red-brake.test.mjs.
// Port: the check name is project data (`cfg.masterGateCheck`); the default is the name of the teamwain caller template (`health` job + reusable job name).

export const MASTER_GATE_CHECK = 'health / Gate check:full (default branch)';

/** @param report { sha, runs } check runs of the commit `sha`; @param masterSha current sha of the default branch. @returns 'red' | 'green' | 'unknown' — red only for exactly this sha. */
export function masterRedState(masterSha, report, gateCheck = MASTER_GATE_CHECK) {
  if (!masterSha || report?.sha !== masterSha || !Array.isArray(report.runs)) return 'unknown';
  const mine = report.runs.filter((r) => r?.name === gateCheck);
  if (!mine.length) return 'unknown';
  // The watcher runs on one sha more than once (push + dispatch after the captain; filter=latest does not merge them) → the newest run decides.
  const latest = mine.reduce((a, b) => (Date.parse(b.started_at ?? 0) > Date.parse(a.started_at ?? 0) ? b : a));
  if (latest.status !== 'completed') return 'unknown';
  if (latest.conclusion === 'failure') return 'red';
  return latest.conclusion === 'success' ? 'green' : 'unknown';
}

/** Red default branch → only PRs with the hotfix label go on (the rest is deferred with a reason); otherwise unchanged. @returns { kept, deferred } */
export function applyMasterRedBrake(prs, cfg, state) {
  if (state !== 'red') return { kept: prs, deferred: [] };
  const hot = (pr) => (pr.labels ?? []).includes(cfg.labels.hotfix);
  return {
    kept: prs.filter(hot),
    deferred: prs.filter((pr) => !hot(pr)).map((pr) => ({ ...pr, kind: 'master-red', reason: 'master červený — čeká na opravu (hotfix)' })),
  };
}
