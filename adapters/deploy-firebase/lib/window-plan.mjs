// Ported from <upstream> scripts/release/lib/window-plan.mjs (planWindowDeploy, loadBuildMigrated) and lib/hotfix.mjs (the unit part) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// What the SERVER may deploy in a window (the contract's `windowPlan`) and why a hotfix of a unit must not go (`unitProblems`). PURE over project data; nothing is executed (no deploy CLI, no network).
// Rules (as upstream, #308):
//   a plan error                                  -> STOP of the whole window (go = false)
//   a function missing from the map / the registry, or frozen with a change -> STOP
//   first move of the runtime account / wide rights / no actAs / build account not in the list (new function) -> NOT deployed, listed in `manual`
//   otherwise                                     -> deployed (account groups, <= batchSize functions per command, critical <= criticalBatchSize)
//   more steps than the window budget             -> only a part (critical first), the rest `deferred` to the next window (VELKA-VLNA-1)
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { splitByBudget, emptyWindowPlan } from '#core/train/window-plan.mjs';
import { buildFastSteps } from './fast-steps.mjs';
import { serverDeployBlocker, buildAccountReason } from './server-blocker.mjs';
import { stepInputErrors, toDeployStep } from './build-steps.mjs';
import { readData, resolveOptions } from './options.mjs';

const DEPLOYABLE = new Set([UNIT_STATUS.new, UNIT_STATUS.moved, UNIT_STATUS.changed]);

/**
 * @param buildMigrated Set of names with the dedicated build account; `null` = the check is off (explicit option only)
 * @returns the contract's WindowDeployPlan
 */
export function planWindowDeploy({ plan, map, registry, buildMigrated = null, budgetMin = null, includeCritical = true, opts }) {
  if (plan.errors?.length || plan.exitCode) {
    return emptyWindowPlan([...(plan.errors ?? []), ...(plan.exitCode ? [`plán skončil s exit ${plan.exitCode}`] : [])]);
  }
  // Data of the plan / registry / map must be sane before any step is built (the same hardening as the step builder, T2e2 review).
  const bad = stepInputErrors({ plan, registry, map });
  if (bad.length) return emptyWindowPlan(bad);
  const reg = new Map(registry.functions.map((f) => [f.name, f]));
  const errors = [];
  const manual = [];
  const candidates = [];
  for (const row of plan.rows.filter((r) => DEPLOYABLE.has(r.status))) {
    const m = map.functions?.[row.name];
    const f = reg.get(row.name);
    if (!m || !f) { errors.push(`${row.name}: chybí v mapě runtime SA nebo v evidenci`); continue; }
    if (f.class === 'frozen') { errors.push(`${row.name}: zamčená funkce (frozen) má změnu — rozhodne člověk`); continue; }
    const blocker = serverDeployBlocker(row.name, { map, buildMigrated });
    if (blocker) { manual.push({ name: row.name, reason: blocker }); continue; }
    candidates.push(row.name);
  }
  if (errors.length) return { ...emptyWindowPlan(errors), manual };
  if (!candidates.length) return { ...emptyWindowPlan(), manual };

  const built = buildFastSteps({ plan, map, registry, only: candidates, eventCanary: opts.eventCanary, includeCritical, includeAdmin: false,
    actAsOnly: true, buildMigrated, maxPerCommand: opts.batchSize, maxCritical: opts.criticalBatchSize });
  if (built.errors.length) return { ...emptyWindowPlan(built.errors), manual };
  // Anything fast-steps still skips is an error (a skipped change must never look deployed) — except critical functions when `deploy.includeCritical` is off (upstream: they simply stay undeployed).
  const unexpected = built.skipped.filter((k) => includeCritical || k.reason !== 'critical without includeCritical');
  if (unexpected.length) return { ...emptyWindowPlan(unexpected.map((k) => `${k.names.join(', ')}: ${k.reason}`)), manual };
  const { kept, deferred } = splitByBudget(built.steps, budgetMin);
  const steps = kept.map((s, i) => toDeployStep(s, opts, i + 1));
  const only = steps.flatMap((s) => s.names);
  return { go: only.length > 0, only, steps, manual, errors: [], total: only.length,
    deferredNames: deferred.flatMap((s) => s.names), deferredSteps: deferred.length, stepsAll: built.steps.length };
}

/** `files.*` of the call context -> the contract's `windowPlan`; never throws (an unreadable file is an error of the plan = STOP, fail closed). */
export function windowPlanFor({ plan, ctx = {}, budgetMin = null, includeCritical = true }) {
  try {
    const opts = resolveOptions(ctx);
    const registry = readData(ctx, 'functionsRegistry');
    const map = readData(ctx, 'runtimeSa');
    if (!registry || !map) return emptyWindowPlan(['window plan needs files.functionsRegistry and files.runtimeSa (fail closed)']);
    const mig = readData(ctx, 'buildMigrated');
    if (mig && (!Array.isArray(mig.functions) || mig.functions.length === 0)) return emptyWindowPlan(['files.buildMigrated: the functions array is missing or empty (fail closed)']);
    // Upstream stops the window without the build-account list: leaving the key out must not switch the check off.
    if (!mig && opts.buildAccountCheck !== false) return emptyWindowPlan(['files.buildMigrated is not configured - set it, or turn the check off explicitly (adapterOptions.deploy-firebase.buildAccountCheck: false)']);
    return planWindowDeploy({ plan: plan ?? { rows: [], toDeploy: [], errors: [] }, map, registry, buildMigrated: mig ? new Set(mig.functions) : null, budgetMin, includeCritical, opts });
  } catch (err) {
    return emptyWindowPlan([String(err?.message ?? err).slice(0, 300)]);
  }
}

/**
 * Hotfix problems of units the core already found in the inventory (not frozen): runtime-account map and the build account (the shared `buildAccountReason`, no copy of the rule).
 * A missing / broken build-account list = a problem (fail closed: without it a function that fails on the build account would be deployed).
 */
export function unitProblemsFor({ names, ctx = {} }) {
  const problems = [];
  let map = null;
  let mig = null;
  let migError = null;
  try { map = readData(ctx, 'runtimeSa'); } catch (err) { problems.push(`${String(err.message).slice(0, 200)} — runtime accounts cannot be verified, the hotfix stops (fail closed).`); }
  // Port fix (review PR #74): upstream hotfix-check loads the runtime SA map unconditionally (missing file = exit 1); unconfigured = stop too.
  if (map === null && !problems.length) problems.push('files.runtimeSa is not configured — runtime accounts cannot be verified, the hotfix stops (fail closed).');
  try {
    mig = readData(ctx, 'buildMigrated');
    if (!mig) { if (resolveOptions(ctx).buildAccountCheck !== false) migError = 'files.buildMigrated is not configured'; }
    else if (!Array.isArray(mig.functions) || mig.functions.length === 0) migError = 'files.buildMigrated: empty or missing functions list';
  } catch (err) { migError = String(err.message).slice(0, 200); }
  if (migError) problems.push(`${migError} - build accounts cannot be verified, the hotfix stops (fail closed).`);
  const set = mig && Array.isArray(mig.functions) && mig.functions.length ? new Set(mig.functions) : null;
  for (const n of names) {
    if (map && !map.functions?.[n]) problems.push(`${n}: chybí v mapě runtime SA`);
    const build = migError ? null : buildAccountReason(n, set);
    if (build) problems.push(`${n}: hotfix ji nenasadí — ${build}`);
  }
  return problems;
}
