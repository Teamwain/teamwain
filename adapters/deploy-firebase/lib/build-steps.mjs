// Deploy steps as DATA (T2e2): the contract's DeployStep list, built from the window plan. Nothing is executed here - no `firebase`,
// no `gcloud`, no network. Every step is an argv array (no shell): function names and the project id are separate or comma-joined
// arguments, so shell metacharacters stay literal.
import { buildFastSteps } from './fast-steps.mjs';
import { serverDeployBlocker } from './server-blocker.mjs';
import { UNIT_STATUS } from '#core/adapters/contract.mjs';

// Review of PR #41: upstream names came from TS exports and a CI-checked registry; here they are project data that ends up in argv
// (`--only functions:<codebase>:<name>`) and in step descriptions. A `,`, `:`, space or newline would smuggle another function past the
// blocker, so names, codebases and accounts are checked here (fail closed).
export const FUNCTION_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
export const CODEBASE_RE = /^[a-z0-9_-]{1,63}$/;
export const ACCOUNT_RE = /^[a-z][a-z0-9-]{0,62}$/;
const KNOWN_STATUS = new Set(Object.values(UNIT_STATUS));
const DEPLOYABLE = [UNIT_STATUS.new, UNIT_STATUS.moved, UNIT_STATUS.changed];

/** Data errors of the plan rows, registry and map that would make a step unsafe; [] = fine. */
export function stepInputErrors({ plan, registry, map }) {
  const errors = [];
  const reg = new Map();
  // Verifier of PR #41: a name twice in the registry would let the last entry pick the class/codebase (upstream CI refuses it).
  for (const f of registry.functions ?? []) { if (reg.has(f?.name)) errors.push(`files.functionsRegistry: ${f?.name} is in the registry twice`); reg.set(f?.name, f); }
  const seen = new Set();
  for (const r of plan.rows ?? []) {
    const n = r?.name;
    if (typeof n !== 'string' || !FUNCTION_NAME_RE.test(n)) { errors.push(`plan row ${JSON.stringify(n)}: not a function name`); continue; }
    if (seen.has(n)) errors.push(`${n}: twice in the plan`);
    seen.add(n);
    if (!KNOWN_STATUS.has(r.status)) errors.push(`${n}: unknown status ${JSON.stringify(r.status)} (a change must never disappear silently)`);
    if (!DEPLOYABLE.includes(r.status)) continue;
    const f = reg.get(n);
    const cb = r.codebase ?? f?.codebase;
    if (typeof cb !== 'string' || !CODEBASE_RE.test(cb)) errors.push(`${n}: codebase ${JSON.stringify(cb)} is not a codebase name`);
    else if (f && f.codebase !== cb) errors.push(`${n}: plan codebase '${cb}' differs from the registry '${f.codebase}'`);
    const m = map.functions?.[n];
    if (m && (typeof m.target !== 'string' || !ACCOUNT_RE.test(m.target))) errors.push(`${n}: account ${JSON.stringify(m?.target)} is not an account name`);
    if (m && (typeof m.current !== 'string' || !ACCOUNT_RE.test(m.current))) errors.push(`${n}: current account ${JSON.stringify(m?.current)} is not an account name`);
  }
  const deployable = new Set((plan.rows ?? []).filter((r) => DEPLOYABLE.includes(r?.status)).map((r) => r.name));
  for (const n of plan.toDeploy ?? []) if (!deployable.has(n)) errors.push(`${n}: in toDeploy but not a NEW/MOVED/CHANGED row of the plan`);
  if (Array.isArray(plan.toDeploy)) { const td = new Set(plan.toDeploy); for (const n of deployable) if (!td.has(n)) errors.push(`${n}: a NEW/MOVED/CHANGED row missing from toDeploy`); }
  return errors;
}

export const DEPLOY_CLI = 'firebase';

/** argv of one batch: the project comes from the options, never from a name; env carries the discovery timeout. */
export function deployArgv(opts, only) {
  return [DEPLOY_CLI, 'deploy', '--project', opts.projectId, '--only', only];
}

/** A fast-steps step -> DeployStep (`id`, `description`, `command`) plus the metadata the core and the verification need. */
export function toDeployStep(s, opts, seq) {
  return {
    id: `deploy-${String(seq).padStart(3, '0')}-${s.phase}`,
    description: `${s.phase} ${s.codebase}/${s.account}: ${s.names.join(', ')} (${s.part}/${s.parts})`,
    command: deployArgv(opts, s.only),
    env: { FUNCTIONS_DISCOVERY_TIMEOUT: String(opts.discoveryTimeout) },
    kind: s.kind, phase: s.phase, codebase: s.codebase, account: s.account, names: s.names,
    group: s.group, part: s.part, parts: s.parts, groupLast: s.groupLast, groupNames: s.groupNames,
  };
}

/**
 * @param plan          WindowPlan `{ rows, toDeploy, errors }` of the adapter's planWindow
 * @param registry      files.functionsRegistry (parsed)
 * @param map           files.runtimeSa (parsed)
 * @param buildMigrated Set of names with the dedicated build account, or null
 * @returns an array of DeployStep with `errors` and `skipped` as properties (like `unchecked` of httpChecks). Fail closed: any error
 *          (a plan error, a blocked function, a missing mapping) = no step at all.
 */
export function buildDeploySteps({ plan, registry, map, buildMigrated = null, opts }) {
  const out = (steps, errors, skipped = []) => Object.assign(steps, { errors, skipped });
  if (!registry || !map) return out([], ['deploy steps need files.functionsRegistry and files.runtimeSa (fail closed)']);
  const bad = stepInputErrors({ plan, registry, map });
  if (bad.length) return out([], bad);
  const deployable = (plan.rows ?? []).filter((r) => DEPLOYABLE.includes(r.status));
  const blocked = [];
  for (const r of deployable) {
    const reason = serverDeployBlocker(r.name, { map, buildMigrated });
    if (reason) blocked.push(`${r.name}: ${reason}`);
  }
  if (blocked.length) return out([], blocked);
  const built = buildFastSteps({ plan, map, registry, eventCanary: opts.eventCanary, includeCritical: true, includeAdmin: false,
    actAsOnly: true, buildMigrated, maxPerCommand: opts.batchSize, maxCritical: opts.criticalBatchSize });
  if (built.errors.length) return out([], built.errors);
  // Anything fast-steps still skips (it should not after the blocker pass) is an error too: a skipped change must never look deployed.
  if (built.skipped.length) return out([], built.skipped.map((k) => `${k.names.join(', ')}: ${k.reason}`));
  return out(built.steps.map((s, i) => toDeployStep(s, opts, i + 1)), []);
}
