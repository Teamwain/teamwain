// Ported from <upstream> scripts/deploy/lib/registry.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Function registry (files.functionsRegistry): load/save and PURE validation (no disk, testable on synthetic data).
//
// Record fields:
//   name             export from the codebase index.ts
//   module           module id, or 'legacy'
//   codebase         where the function lives NOW (the codebase whose index.ts exports it)
//   targetCodebase   where it belongs (a module id or one of options.extraCodebases)
//   class            critical | normal | frozen
//   classReason      why (mandatory for critical/frozen)
//   trigger          callable | http | schedule | firestore | ...
//   jobControl       scheduled functions only: toggle | strict | agent | none (who switches the job off); jobControlReason with none
//   secrets          keys BOUND at deploy time (from the built endpoint declaration)
//   secretsReachable keys reachable from the code (static analysis, an upper bound)
//   secretsOvergrantReason  why the function may bind a key outside its reach (kept by a human, temporary)
//   extraInputs      files/dirs outside the source tree that the function serves; they go into the fingerprint
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { formatRegistry } from './registry-format.mjs';

export const CLASSES = ['critical', 'normal', 'frozen'];
/** SCHED-1: who switches a scheduled function off - toggle (default on), strict (only an explicit true), agent (platform_flags/agents), none. */
export const JOB_CONTROLS = ['toggle', 'strict', 'agent', 'none'];
/** Codebase list used when the caller passes none (tests, older callers). */
export const DEFAULT_CODEBASES = ['default'];

export function loadRegistryFile(file) {
  if (!existsSync(file)) throw new Error(`${file} does not exist`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Deterministic write: functions by name, fields in a fixed order, 1 record = 1 line (two PRs touching different functions touch different lines). */
export const serializeRegistry = (reg) => formatRegistry(reg);
export const saveRegistryFile = (file, reg) => writeFileSync(file, serializeRegistry(reg), 'utf8');

const sameList = (a = [], b = []) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

const overgrant = (f) => {
  const reach = new Set(f.secretsReachable ?? []);
  return (f.secrets ?? []).filter((k) => !reach.has(k));
};

/**
 * Validate the registry. Returns `[{ fn, msg }]`; empty = fine.
 *
 * @param reg            registry content
 * @param exportNames    names exported from index.ts
 * @param modules        module ids
 * @param reachable      `{ fn: [keys] }` from static analysis (null = skip)
 * @param endpoints      `{ fn: normalised declaration }` (null = no deep check)
 * @param pathExists     `(relPath) => boolean` for extraInputs
 * @param codebases      codebase names from firebase.json
 * @param owners         `Map name -> [codebase...]` (who exports the function; null = skip)
 * @param extraCodebases target codebases allowed besides the modules (options.extraCodebases)
 */
export function checkRegistry({ reg, exportNames, modules, reachable = null, endpoints = null, pathExists = () => true,
  codebases = DEFAULT_CODEBASES, owners = null, extraCodebases = [] }) {
  const errors = [];
  const err = (fn, msg) => errors.push({ fn, msg });
  const fns = Array.isArray(reg?.functions) ? reg.functions : [];
  if (!Array.isArray(reg?.functions)) err('(registry)', 'the functions array is missing');

  const byName = new Map();
  for (const f of fns) {
    if (byName.has(f.name)) err(f.name, 'is in the registry twice');
    byName.set(f.name, f);
  }
  const exp = new Set(exportNames);
  for (const n of exp) if (!byName.has(n)) err(n, 'exported function is missing from the registry - add name, module, targetCodebase, class');
  for (const n of byName.keys()) if (!exp.has(n)) err(n, 'in the registry but not in the code (deleted or renamed?)');

  const validModules = new Set([...modules, 'legacy']);
  const validTargets = new Set([...modules, ...extraCodebases]);
  for (const f of fns) {
    if (!validModules.has(f.module)) err(f.name, `module '${f.module}' is neither a known module nor 'legacy'`);
    if (!codebases.includes(f.codebase)) err(f.name, `codebase '${f.codebase}' is not in firebase.json (${codebases.join(', ')})`);
    const own = owners?.get(f.name);
    if (own && own.length > 1) err(f.name, `exported from several codebases: ${own.join(', ')} - it would be deployed twice`);
    else if (own && own[0] !== f.codebase) err(f.name, `registry says codebase '${f.codebase}', but '${own[0]}' exports it`);
    if (!validTargets.has(f.targetCodebase)) err(f.name, `targetCodebase '${f.targetCodebase}' - allowed: modules + ${extraCodebases.join(', ') || '(no extra codebases)'}`);
    if (!CLASSES.includes(f.class)) err(f.name, `class '${f.class}' - allowed ${CLASSES.join(', ')}`);
    if (f.class !== 'normal' && !String(f.classReason ?? '').trim()) err(f.name, `class '${f.class}' without classReason`);
    for (const p of f.extraInputs ?? []) if (!pathExists(p)) err(f.name, `extraInputs '${p}' does not exist`);

    // SCHED-1 (MK1-B1, #570): every scheduled function has `jobControl` in the registry (who switches it off) - the catalogue of scheduler jobs.
    const jc = f.jobControl;
    if (f.trigger === 'schedule') {
      if (jc === undefined) err(f.name, `scheduled function without jobControl - add ${JOB_CONTROLS.join('|')} (with jobControlReason for none)`);
      else if (!JOB_CONTROLS.includes(jc)) err(f.name, `jobControl '${jc}' - allowed ${JOB_CONTROLS.join(', ')}`);
      else if (jc === 'none' && !String(f.jobControlReason ?? '').trim()) err(f.name, "jobControl 'none' without jobControlReason");
      else if (jc !== 'none' && f.jobControlReason !== undefined) err(f.name, `jobControlReason only with jobControl 'none' (it is '${jc}')`);
    } else {
      if (jc !== undefined) err(f.name, `jobControl on a function with trigger '${f.trigger}' - it belongs to scheduled ones only`);
      if (f.jobControlReason !== undefined) err(f.name, `jobControlReason on a function with trigger '${f.trigger}' - it belongs to jobControl 'none' only`);
    }

    // A function may bind only a key its code reads. `secretsReachable` is an upper bound (the analysis errs towards "reads more"),
    // so a key outside it is certainly extra. Tolerated (warning only): `frozen` functions and an explicit `secretsOvergrantReason`.
    const over = overgrant(f);
    const reason = String(f.secretsOvergrantReason ?? '').trim();
    if (over.length && f.class !== 'frozen' && !reason) err(f.name, `bound keys the code does not read: ${over.join(',')} - remove them from \`secrets: [...]\``);
    if (reason && !over.length) err(f.name, 'secretsOvergrantReason without an overgrant - the exception is stale, delete it');

    if (reachable && exp.has(f.name) && !sameList(f.secretsReachable, reachable[f.name])) {
      err(f.name, `secretsReachable [${(f.secretsReachable ?? []).join(',')}] != analysis [${(reachable[f.name] ?? []).join(',')}]`);
    }
    if (endpoints && exp.has(f.name)) {
      const ep = endpoints[f.name];
      if (!ep) err(f.name, 'the build does not know the declaration (__endpoint) - is it a function at all?');
      else {
        if (ep.trigger !== f.trigger) err(f.name, `trigger '${f.trigger}' != build '${ep.trigger}'`);
        if (!sameList(f.secrets, ep.secrets)) err(f.name, `secrets [${(f.secrets ?? []).join(',')}] != build [${(ep.secrets ?? []).join(',')}]`);
      }
    }
  }
  return errors;
}

/** Tolerated overgrants (frozen, `secretsOvergrantReason`) - a warning, not an error. */
export function toleratedOvergrants(reg) {
  const out = [];
  for (const f of reg?.functions ?? []) {
    const over = overgrant(f);
    if (!over.length) continue;
    const reason = String(f.secretsOvergrantReason ?? '').trim();
    if (f.class === 'frozen' || reason) out.push({ fn: f.name, over, why: reason || 'frozen' });
  }
  return out;
}
