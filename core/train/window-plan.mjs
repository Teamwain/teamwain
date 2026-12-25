// Ported from <upstream> scripts/release/lib/window-plan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the generic part: the step budget of a window (VELKA-VLNA-1).
// Port generalisation: which functions the server may deploy, the runtime accounts, the build-account list and the step builder are the `deploy` adapter's job
// (`adapter.windowPlan`, see adapters/deploy-firebase/lib/window-plan.mjs); the core only splits the steps by the window budget and reads the result. Nothing about a project here.

/** Above how many steps a deploy is "large" (a local deploy warns). The window does not warn since VELKA-VLNA-1, it splits. */
export const LARGE_DEPLOY_STEPS = 12;
/** Estimated deploy minutes: steps × 2.5 min + 8 min (install, build, sign-in, smoke). */
export const estimateDeployMinutes = (stepCount) => Math.round(stepCount * 2.5 + 8);

/**
 * Selection of steps within the window budget (VELKA-VLNA-1). Steps are ordered critical first, the rest in the builder order; taken while the estimate
 * (`estimateDeployMinutes`) does not exceed `budgetMin`. At least one step always goes (otherwise a wave would never move). The DEPLOY order stays the builder
 * order; this only decides WHICH steps. `budgetMin` null / invalid = unlimited (hotfix, secret rotation, older calls).
 * POUCENI(#592): the budget is in estimated minutes, not in a function count; the deploy job has a 150 min timeout and a big wave exceeded it without splitting.
 * @returns { kept: step[], deferred: step[] } — `kept` in the original order
 */
export function splitByBudget(steps, budgetMin) {
  if (!(Number(budgetMin) > 0) || steps.length <= 1) return { kept: steps, deferred: [] };
  const ordered = [...steps.filter((s) => s.kind === 'critical'), ...steps.filter((s) => s.kind !== 'critical')];
  let n = 0;
  while (n < ordered.length && (n === 0 || estimateDeployMinutes(n + 1) <= budgetMin)) n += 1;
  const keep = new Set(ordered.slice(0, n));
  return { kept: steps.filter((s) => keep.has(s)), deferred: steps.filter((s) => !keep.has(s)) };
}

/** Nothing to deploy and no error: the plan of a project without deployment (adapter `none`) or without a change. */
export const emptyWindowPlan = (errors = []) => ({ go: false, only: [], steps: [], manual: [], errors, total: 0, deferredNames: [], deferredSteps: 0, stepsAll: 0 });

/**
 * The window plan from the deploy adapter, checked: the adapter result is data from a project, so its shape is verified here and a bad one STOPs the window
 * (go = false + an error), never deploys. `plan` = `{ rows, toDeploy, errors }` of `adapter.planWindow`.
 * @returns { go, only: string[], steps, manual: [{ name, reason }], errors: string[], total, deferredNames: string[], deferredSteps: number, stepsAll: number }
 */
export async function planWindowDeploy({ adapter, plan, ctx = {}, budgetMin = null, includeCritical = true }) {
  let r;
  try { r = await adapter.windowPlan({ plan, ctx, budgetMin, includeCritical }); } catch (err) { return emptyWindowPlan([`windowPlan adaptéru selhal: ${String(err?.message ?? err).slice(0, 200)}`]); }
  const strings = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string');
  const ok = r && typeof r.go === 'boolean' && strings(r.only) && Array.isArray(r.steps) && Array.isArray(r.manual) && r.manual.every((m) => typeof m?.name === 'string' && typeof m?.reason === 'string')
    && strings(r.errors) && strings(r.deferredNames) && Number.isInteger(r.total) && Number.isInteger(r.deferredSteps) && Number.isInteger(r.stepsAll);
  if (!ok) return emptyWindowPlan(['windowPlan adaptéru vrátil neplatný tvar (fail closed)']);
  // Fail closed on a contradiction: an error, or nothing selected, never goes.
  if (r.errors.length || r.only.length === 0) return { ...r, go: false, only: r.errors.length ? [] : r.only };
  return r;
}
