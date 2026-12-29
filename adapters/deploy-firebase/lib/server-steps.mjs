// Ported from <upstream> scripts/deploy/lib/server-steps.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Selection of steps from a plan that carries `steps` (planDeploy output) - a PURE function, no disk and no network.
// Rules (the same as the runbook, enforced by code):
//   - a plan with an error (a change in a frozen function, registry != code) = no step
//   - `only` may name only functions the plan really deploys (NEW/MOVED/CHANGED); a typo or an unchanged function is an error
//   - critical steps are NOT deployed without `includeCritical` - they return in `skipped`
//   - batches <= batchSize and single critical steps stay as planDeploy made them; the filter only removes names
import { STATUS } from './plan.mjs';
import { onlyArg } from './fast-steps.mjs';

export { onlyArg };

const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);

/**
 * @param plan             planDeploy output (`{ rows, steps, errors, exitCode }`)
 * @param codebase         `'all'` or a codebase name
 * @param only             array of names, or null = all from the plan
 * @param includeCritical  false = critical steps are skipped
 * @returns `{ steps, skipped, errors }`
 */
export function selectSteps({ plan, codebase = 'all', only = null, includeCritical = false }) {
  const errors = [];
  if (plan.errors?.length) errors.push(...plan.errors);
  if (plan.exitCode) errors.push(`the plan ended with exit ${plan.exitCode}`);
  if (errors.length) return { steps: [], skipped: [], errors };

  const inScope = (r) => codebase === 'all' || r.codebase === codebase;
  const deployable = plan.rows.filter((r) => DEPLOYABLE.has(r.status) && inScope(r));
  const wanted = only ? new Set(only) : null;

  if (wanted) {
    const known = new Map(deployable.map((r) => [r.name, r]));
    for (const n of wanted) {
      if (known.has(n)) continue;
      const row = plan.rows.find((r) => r.name === n);
      errors.push(!row ? `${n}: neither in the code nor in the plan`
        : !inScope(row) ? `${n}: belongs to codebase '${row.codebase}', not '${codebase}'`
          : `${n}: the plan says ${row.status} - only NEW/MOVED/CHANGED are deployed`);
    }
    if (errors.length) return { steps: [], skipped: [], errors };
  }

  const steps = [];
  const skipped = [];
  for (const s of plan.steps) {
    if (codebase !== 'all' && s.codebase !== codebase) continue;
    const names = wanted ? s.names.filter((n) => wanted.has(n)) : s.names;
    if (!names.length) continue;
    if (s.kind === 'critical' && !includeCritical) { skipped.push({ kind: s.kind, codebase: s.codebase, names }); continue; }
    steps.push({ kind: s.kind, codebase: s.codebase, names, only: onlyArg(s.codebase, names) });
  }
  return { steps, skipped, errors };
}
