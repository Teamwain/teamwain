// Ported from <upstream> scripts/deploy/lib/admin-steps.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// AG-C upstream: steps of the deploy of the functions of the account with wide rights (`wideRights` in the runtime-account map) for the
// server workflow - a replacement of the local deploy from a notebook.
//
// WHAT is deployed does not change: the steps come from `buildLocalSteps` (lib/local-steps.mjs) over the plan narrowed to the wide-rights
// functions - the same order (moves -> critical ONE BY ONE -> batches), the same snapshot of revisions and of the scheduler before the deploy,
// the scheduler check after it (also after its failure), the same smoke `--since`. Only HOW it is started changes:
//
//   notebook (PowerShell)                              server (Node, argv without a shell)
//   $env:FUNCTIONS_DISCOVERY_TIMEOUT=300; firebase     firebase deploy --config firebase.deploy.<cb>.json --non-interactive --project P
//     deploy --project P --only "functions:cb:a,..."     --only functions:cb:a,...   (env FUNCTIONS_DISCOVERY_TIMEOUT=300)
//   (a delete prompt -> answer N and STOP)             --non-interactive: a prompt = an error -> STOP (never --force)
//   smoke --since <id> --only ...                      smoke --since <id> --only ... --no-http (the HTTP part = a separate job)
//   the build-account migration                        NOT NEEDED: wide rights are never migrated (`migratable` in local-steps), a `migrate`
//                                                      step for them is a selection error (STOP), not a silent omission
//   record (fingerprints), hosting                     not here (the server job only computes; hosting is not deployed by this path)
//
// Pure functions (no disk, no network) + `runAdminSteps` with a supplied `runCmd` (tests without a process).
import { STATUS, DISCOVERY_TIMEOUT } from './plan.mjs';
import { buildLocalSteps, DEFAULT_SCRIPTS } from './local-steps.mjs';
import { onlyArg } from './server-steps.mjs';

const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);
// `build` (the SSR bundle) is always done by the workflow before the plan, so it may be in the steps and is skipped.
const ALLOWED_KINDS = new Set(['build', 'deploy-move', 'deploy-critical', 'deploy-batch', 'smoke', 'record-dry', 'record']);
export const NAME_RE = /^[A-Za-z0-9_]+$/;

/** Functions whose runtime account has `wideRights: true`. */
export function adminFunctionSet(map) {
  const wide = new Set(Object.entries(map.accounts ?? {}).filter(([, a]) => a?.wideRights === true).map(([k]) => k));
  return new Set(Object.entries(map.functions ?? {}).filter(([, f]) => wide.has(f?.target)).map(([n]) => n));
}

/**
 * The `functions` input of the workflow: `changed` = all wide-rights functions the plan deploys; otherwise a comma-separated list of names.
 * @returns `{ mode: 'changed' } | { mode: 'list', names: string[] } | { error }`
 */
export function parseFunctionsInput(raw) {
  // As strict as the regular expression in the workflow (job guard): no spaces, no trimming.
  const s = String(raw ?? '');
  if (s === 'changed') return { mode: 'changed' };
  if (!s.trim()) return { error: 'the functions input is empty - give "changed" or function names separated by commas' };
  const names = s.split(',');
  if (names.some((n) => !NAME_RE.test(n))) return { error: 'the functions input may contain only "changed" or function names (letters, digits, _) separated by commas' };
  return { mode: 'list', names: [...new Set(names)] };
}

/**
 * Static check of the `functions` input BEFORE the approval (DLUH-42 upstream) - the names against the account map and the registry only, no plan, no network.
 * `changed` = [] (what the plan deploys is decided after the build; the second guard is `filterPlanToAdmin`).
 * @param registryFile the registry file name for the message (`files.functionsRegistry`)
 * @returns {string[]} errors (empty = fine)
 */
export function checkAdminFunctionsInput(raw, { map, registry, registryFile = 'the function registry' }) {
  const input = parseFunctionsInput(raw);
  if (input.error) return [input.error];
  if (input.mode === 'changed') return [];
  const admin = adminFunctionSet(map);
  const known = new Set((registry?.functions ?? []).map((f) => f.name));
  const errors = [];
  for (const n of input.names) {
    if (!admin.has(n)) errors.push(`${n}: not a wide-rights function (an account without wideRights) - this workflow does not deploy it, it belongs to the window`);
    else if (!known.has(n)) errors.push(`${n}: not in ${registryFile}`);
  }
  return errors;
}

/**
 * Narrows the plan to the selected wide-rights functions. Other NEW/CHANGED functions drop out (the window deploys them), nothing else changes.
 * @returns `{ plan, selected: string[], errors }`
 */
export function filterPlanToAdmin({ plan, map, input }) {
  const errors = [];
  if (plan.errors?.length) errors.push(...plan.errors);
  else if (plan.exitCode) errors.push(`the plan ended with exit ${plan.exitCode}`);
  if (input.error) errors.push(input.error);
  if (errors.length) return { plan: null, selected: [], errors };

  const admin = adminFunctionSet(map);
  const deployableAdmin = plan.rows.filter((r) => DEPLOYABLE.has(r.status) && admin.has(r.name)).map((r) => r.name);
  let selected;
  if (input.mode === 'changed') selected = deployableAdmin;
  else {
    for (const n of input.names) {
      const row = plan.rows.find((r) => r.name === n);
      if (!admin.has(n)) errors.push(`${n}: not a wide-rights function (an account without wideRights) - this workflow does not deploy it, it belongs to the window`);
      else if (!row) errors.push(`${n}: neither in the code nor in the plan`);
      else if (!DEPLOYABLE.has(row.status)) errors.push(`${n}: the plan says ${row.status} - only NEW/MOVED/CHANGED are deployed`);
    }
    selected = input.names;
  }
  if (errors.length) return { plan: null, selected: [], errors };
  const keep = new Set(selected);
  return {
    selected: [...selected].sort(),
    errors,
    plan: {
      ...plan,
      rows: plan.rows.filter((r) => !DEPLOYABLE.has(r.status) || keep.has(r.name)),
      steps: (plan.steps ?? []).map((s) => ({ ...s, names: s.names.filter((n) => keep.has(n)) })).filter((s) => s.names.length),
    },
  };
}

/**
 * Steps for the server. Every deploy step = one item (its smoke `--since` belongs to it).
 * @param project the Firebase project id (required); `scheduler`, `scripts` as in buildLocalSteps
 * @returns `{ steps, guarded, warnings, errors, selected }`; step = { n, kind, codebase, names, stateId, guarded, title }
 */
export function buildAdminSteps({ plan, registry, map, buildMigrated, functions, project, scheduler = {}, serverBundle = null, scripts = {} }) {
  const input = parseFunctionsInput(functions);
  const f = filterPlanToAdmin({ plan, map, input });
  if (f.errors.length) return { steps: [], guarded: [], warnings: [], errors: f.errors, selected: [] };
  if (!f.selected.length) return { steps: [], guarded: [], warnings: [], errors: [], selected: [] };

  const local = buildLocalSteps({ plan: f.plan, registry, map, buildMigrated, project, hosting: 'none', scheduler, serverBundle, scripts });
  if (local.errors.length) return { steps: [], guarded: [], warnings: local.warnings, errors: local.errors, selected: f.selected };
  const errors = [];
  for (const s of local.steps) {
    if (!ALLOWED_KINDS.has(s.kind)) errors.push(`step ${s.n} "${s.title}" (${s.kind}) is not something the server can do - converting it would change what is deployed (STOP)`);
  }
  // Safety net: nothing outside the wide-rights selection may get into the steps.
  const sel = new Set(f.selected);
  for (const s of local.steps) for (const n of s.names ?? []) if (!sel.has(n)) errors.push(`step ${s.n}: ${n} is not in the wide-rights selection`);
  if (errors.length) return { steps: [], guarded: [], warnings: local.warnings, errors, selected: f.selected };

  const steps = local.steps.filter((s) => s.kind.startsWith('deploy-')).map((s, i) => ({
    n: i + 1, kind: s.kind, codebase: s.codebase, names: s.names, stateId: s.stateId, guarded: s.guarded ?? [], title: s.title,
  }));
  return { steps, guarded: local.guarded, warnings: local.warnings, errors: [], selected: f.selected };
}

/** Commands of one step as argv (no shell). `cmd` is 'node' or 'firebase'. `project` is required. */
export function stepCommands(step, { project, scripts = {}, discoveryTimeout = DISCOVERY_TIMEOUT } = {}) {
  if (typeof project !== 'string' || !project) throw new Error('stepCommands: project id is required');
  const sc = { ...DEFAULT_SCRIPTS, ...scripts };
  const list = step.names.join(',');
  const node = (...args) => ({ cmd: 'node', args });
  return {
    pre: [
      node(sc.smoke, '--snapshot', step.stateId, '--only', list),
      ...(step.guarded.length ? [node(sc.schedulerCheck, '--snapshot', step.stateId, '--only', step.guarded.join(','))] : []),
    ],
    deploy: {
      cmd: 'firebase',
      args: ['deploy', '--config', `firebase.deploy.${step.codebase}.json`, '--project', project, '--non-interactive', '--only', onlyArg(step.codebase, step.names)],
      env: { FUNCTIONS_DISCOVERY_TIMEOUT: String(discoveryTimeout) },
    },
    post: step.guarded.length ? [node(sc.schedulerCheck, '--verify', step.stateId)] : [],
    smoke: node(sc.smoke, '--since', step.stateId, '--only', list, '--no-http'),
  };
}

/** Text of the steps for the output / summary (dry run). */
export function renderAdminSteps({ steps, warnings, selected }, { project, scripts = {} } = {}) {
  const out = [`Wide-rights deploy - ${selected.length} functions selected, ${steps.length} deploy steps`];
  for (const w of warnings) out.push(`⚠️  ${w}`);
  for (const s of steps) {
    const c = stepCommands(s, { project, scripts });
    out.push('', `# ${s.n}/${steps.length} ${s.title}`);
    for (const x of [...c.pre, c.deploy, ...c.post, c.smoke]) out.push(`${x.cmd} ${x.args.join(' ')}`);
  }
  return out.join('\n');
}

/**
 * Running the steps (the behaviour of the local `--run`): pre -> deploy -> rc into the state -> post (also after a failed deploy) -> smoke --since.
 * The first error = STOP. `deployed` gets only the functions the smoke confirmed (on a smoke error only `verdict.okNames`).
 * @param runCmd        ({cmd, args, env}) -> null (ok) | { msg, rc }
 * @param updateState (stateId, patch)   - lib/deploy-state.mjs
 * @param readState   (stateId) -> { state } - lib/deploy-state.mjs
 * @param project     the Firebase project id (required)
 * @returns `{ ok, deployed: { codebase: [names] }, failed?: { step, reason } }`
 */
export function runAdminSteps(steps, { runCmd, updateState, readState, project, scripts = {}, log = () => {} }) {
  const deployed = {};
  const add = (cb, names) => { if (names.length) (deployed[cb] ??= []).push(...names); };
  for (const step of steps) {
    log(`══ ${step.n}/${steps.length} ${step.title}`);
    const c = stepCommands(step, { project, scripts });
    let failed = null;
    for (const x of c.pre) { const e = runCmd(x); if (e) { failed = `${e.msg} (preparation: ${x.args[0]} ${x.args[1]})`; break; } }
    if (failed) return { ok: false, deployed, failed: { step: step.n, reason: failed } };

    const e = runCmd(c.deploy);
    const rc = e ? e.rc : 0;
    updateState(step.stateId, { deployRc: rc });
    if (e) failed = `deploy: ${e.msg}`;
    // the scheduler check runs also after a failed deploy - the state of the job is to be put back
    for (const x of c.post) { const pe = runCmd(x); if (pe && !failed) failed = `${pe.msg} (after the deploy: scheduler check)`; }
    if (failed) return { ok: false, deployed, failed: { step: step.n, reason: failed } };

    const se = runCmd(c.smoke);
    if (se) {
      add(step.codebase, readState(step.stateId).state?.verdict?.okNames ?? []);
      return { ok: false, deployed, failed: { step: step.n, reason: `smoke --since: ${se.msg}` } };
    }
    add(step.codebase, step.names);
  }
  return { ok: true, deployed };
}
