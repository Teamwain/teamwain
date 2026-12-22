// Ported from <upstream> scripts/release/lib/gate-infra.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the gate job mark and infra steps are project data in a later step (T2c2b3 templates):
// the YAML-derived step names stay the upstream defaults here, overridable through `gateJobMark` / `infraSteps` (the project's own gate workflow).
// core/train/gate-infra.mjs — DLUH-131 (#1219): pád brány na infrastruktuře (runner ztracen, nestažená akce) není chyba PR.
//
// `classifyGateFailure(jobs)` je čistá funkce nad odpovědí `GET /actions/runs/{run_id}/attempts/{attempt}/jobs` (pole `jobs`):
//   'infra'   — padlý job brány nemá žádný krok s `failure`, nebo první padlý krok je infrastrukturní (INFRA_STEPS),
//   'pr'      — první padlý krok je cokoli jiného (typicky `check:full` s kódem z PR),
//   'unknown' — žádný padlý job brány / nečitelná odpověď. Obojí kromě 'infra' = chování jako dnes (ship-blocked).
// Víc gate jobů v jednom běhu (sloty „PR č. N“): bez `nameIncludes` → 'infra' jen když VŠECHNY padlé gate joby jsou infra;
// DLUH-173 (#1303): captain-finish s platným `GATE_SLOT` (1–8) předá `nameIncludes: 'PR č. N v pořadí /'` → posuzuje se jen vlastní slot.
// Fail closed: chyba API (i chybějící právo `actions: read`) = 'unknown'. Nic z odpovědi API se nespouští ani nevkládá do příkazu.

export const GATE_JOB_MARK = 'Brána check:full';

/** Kroky, které GitHub přidává sám (nejsou v YAML). */
export const INFRA_STEPS_IMPLICIT = Object.freeze(['Set up job', 'Complete job']);
/**
 * Kroky `uses:` v jobech brány — odvozeno z `release-ship-one.yml` (job `gate`) a `release-batch-gate.yml` (job `gate`).
 * __tests__/gate-infra.test.mjs čte YAML za běhu: každé jméno tu musí v jobu brány existovat a každý krok `uses:` jobu brány tu musí být.
 */
export const INFRA_STEPS_YAML = Object.freeze([
  'Checkout PR (hlavička, kterou připravil kapitán)',
  'Checkout dávky (commit z manifestu)',
  'Checkout APP repa (sourozenec)',
  'Cache závislostí — obnova',
  'Cache závislostí — uložení (před kódem z PR)',
]);
export const INFRA_STEPS = Object.freeze([...INFRA_STEPS_IMPLICIT, ...INFRA_STEPS_YAML]);

const NO_STEP = 'žádný krok neselhal';

/** Krátký, bezpečný text kroku do komentáře (bez značek, backticků a zalomení). */
export const safeStep = (s) => String(s ?? '').replace(/[`<>\r\n]|--/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * @param jobs pole jobů z jobs API
 * @param nameIncludes volitelný další filtr na jméno jobu (dávka: label brány, ať se nemíchají sondy)
 * @returns {{ kind: 'infra'|'pr'|'unknown', step: string }}
 */
export function gateFailureInfo(jobs, { nameIncludes = '', gateJobMark = GATE_JOB_MARK, infraSteps = INFRA_STEPS } = {}) {
  if (!Array.isArray(jobs)) return { kind: 'unknown', step: '' };
  const failed = jobs.filter((j) => typeof j?.name === 'string' && j.name.includes(gateJobMark) && (!nameIncludes || j.name.includes(nameIncludes)) && j.conclusion === 'failure');
  if (!failed.length) return { kind: 'unknown', step: '' };
  let infraStep = '';
  for (const j of failed) {
    const steps = Array.isArray(j.steps) ? j.steps : [];
    const first = steps.filter((s) => s?.conclusion === 'failure').sort((a, b) => (a.number ?? 0) - (b.number ?? 0))[0];
    if (!first) { infraStep ||= NO_STEP; continue; }
    if (!infraSteps.includes(first.name)) return { kind: 'pr', step: safeStep(first.name) };
    infraStep ||= safeStep(first.name);
  }
  return { kind: 'infra', step: infraStep };
}

export const classifyGateFailure = (jobs, opts) => gateFailureInfo(jobs, opts).kind;

/** Jobs běhu přes vložený klient (ghClient). Nikdy nevyhazuje: chyba API = 'unknown' (fail closed). */
export async function classifyRunGate(gh, { runId, attempt, nameIncludes = '', gateJobMark, infraSteps } = {}) {
  if (!/^[0-9]{1,20}$/.test(String(runId ?? '')) || !/^[0-9]{1,4}$/.test(String(attempt ?? ''))) return { kind: 'unknown', step: '' };
  try {
    const jobs = await gh.paginate(`/actions/runs/${runId}/attempts/${attempt}/jobs`, { strict: true });
    return gateFailureInfo(jobs, { nameIncludes, ...(gateJobMark ? { gateJobMark } : {}), ...(infraSteps ? { infraSteps } : {}) });
  } catch { return { kind: 'unknown', step: '' }; }
}
