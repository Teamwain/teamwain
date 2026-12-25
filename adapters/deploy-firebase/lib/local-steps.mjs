// Ported from <upstream> scripts/deploy/lib/local-steps.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Numbered steps of a LOCAL deploy (a notebook, PowerShell) from a plan - a PURE function, no disk and no network. It takes the output of the
// plan (`{ rows, steps, errors, exitCode }`), the registry, the runtime-account map and the set of functions that already have the build account.
//
// Order of the steps (a big deploy of more than LARGE_DEPLOY_STEPS steps belongs here, not in Actions - minutes):
//   1. build      the SSR bundle of the web - only when a deployed function needs it (lib/server-bundle.mjs) and the project configures `serverBundle`
//   2. deploy     moves -> critical ONE BY ONE -> the rest in batches of at most MAX_BATCH (order and batches from the plan); a smoke after each
//   3. migrate    functions outside the build-account list: the migration script (only AFTER the deploy - the function must exist)
//   4. manual     writing the migrated names into the build-account list (by hand; the script does not change the repo)
//   5. record     fingerprints per codebase: `--only <just the deployed>`, `--dry-run` first, then for real
//   6. hosting    `firebase deploy --only hosting:<site>`
//
// Scheduler check (upstream, 13. 10. 2026): functions with a Cloud Scheduler job get a snapshot of the job before the deploy and a comparison
// after it; a changed state is put back (pause/resume) and the step is red. The set = functions of the wide-rights account in the scheduler
// module (derived from the map + registry) + a pinned list as a safety net + every function with a `schedule` trigger.
//
// Smoke after the deploy: every deploy step carries a state id (`d<n>`): `smoke --snapshot` (revision before) -> deploy -> `smoke --mark-rc`
// -> `smoke --since` (rc 0 + a new revision + 100 % of traffic).
//
// Generalised: everything that was PM data is a PARAMETER - project id, hosting sites, the scheduler module and the pinned list, and the
// script paths of the commands (DEFAULT_SCRIPTS = the CLIs of this adapter). Nothing is run here.
import { STATUS, deployCommand, DISCOVERY_TIMEOUT } from './plan.mjs';
import { functionsNeedingServerBundle } from './server-bundle.mjs';
import { estimateDeployMinutes, LARGE_DEPLOY_STEPS } from '#core/train/window-plan.mjs';

export const MAX_BATCH = 10;
const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);
const RANK = { move: 0, critical: 1, batch: 2 };

/**
 * Script paths of the commands in the steps. The smoke / record CLIs are in this adapter; the scheduler-check and preflight CLIs are not ported
 * yet (outside #92) - their paths are data of the step list, a project can override all of them. `buildSa` (the build-account migration) has
 * no default: a plan that needs it without the path is an error.
 */
export const DEFAULT_SCRIPTS = {
  smoke: 'adapters/deploy-firebase/bin/smoke.mjs',
  record: 'adapters/deploy-firebase/bin/record.mjs',
  schedulerCheck: 'adapters/deploy-firebase/bin/scheduler-check.mjs',
  preflight: 'adapters/deploy-firebase/bin/preflight.mjs',
  buildSa: null,
};

/**
 * Functions that need the scheduler check: the wide-rights functions of `module` (map + registry), the pinned `known` names and every function
 * with a `schedule` trigger. `module` null = no module-derived part (the project names none).
 */
export function schedulerCheckSet({ map, registry, module = null, known = [] }) {
  const derived = module === null ? [] : registry.functions
    .filter((f) => f.module === module && map.accounts?.[map.functions?.[f.name]?.target]?.wideRights === true)
    .map((f) => f.name);
  const scheduled = registry.functions.filter((f) => f.trigger === 'schedule').map((f) => f.name);
  const all = new Set([...derived, ...known, ...scheduled]);
  const drift = {
    onlyDerived: module === null ? [] : derived.filter((n) => !known.includes(n)).sort(),
    onlyKnown: module === null ? [] : known.filter((n) => !derived.includes(n)).sort(),
  };
  return { names: all, derived: derived.sort(), drift };
}

const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));
const ps = (s) => `"${s}"`;
const EMPTY = (errors, warnings = []) => ({ steps: [], guarded: [], warnings, errors, deployed: {}, deployCount: 0, estimateMinutes: 0, records: [] });

/**
 * @param plan           output of the plan (`{ rows, steps, errors, exitCode }`)
 * @param registry       the function registry
 * @param map            the runtime-account map
 * @param buildMigrated  Set of names from the build-account list (null = cannot be read -> error)
 * @param project        the Firebase project id (REQUIRED: it goes into the deploy commands)
 * @param hosting        'none' | 'all' | a key of `hostingSites`
 * @param hostingSites   `{ key: site id }` (project data; empty = no hosting steps)
 * @param scheduler      `{ module, known }` see schedulerCheckSet
 * @param serverBundle   `{ webPrefix, commands: [[cmd, args[]], ...] }` or null (none): the web source prefix of `extraInputs` and the commands that refresh the SSR bundle
 * @param scripts        script paths (DEFAULT_SCRIPTS, overridable per key)
 * @param discoveryTimeout seconds of FUNCTIONS_DISCOVERY_TIMEOUT in the deploy commands
 * @returns `{ steps, guarded, warnings, errors, deployed, deployCount, estimateMinutes, records }`
 *          step = { n, kind, title, commands: string[], names?, codebase?, manual?, stateId?, pre?, markRc?, post?, guarded? }
 *          deploy step: `pre` (snapshot of revisions + scheduler) -> `commands` (deploy) -> `markRc` (rc of the deploy) -> `post` (scheduler check, also after a failed deploy)
 */
export function buildLocalSteps({ plan, registry, map, buildMigrated, project, hosting = 'all', hostingSites = {}, scheduler = {}, serverBundle = null, scripts = {}, discoveryTimeout = DISCOVERY_TIMEOUT }) {
  const errors = [];
  const warnings = [];
  const sc = { ...DEFAULT_SCRIPTS, ...scripts };
  if (plan.errors?.length) errors.push(...plan.errors);
  else if (plan.exitCode) errors.push(`the plan ended with exit ${plan.exitCode}`);
  if (!buildMigrated) errors.push('the build-account list cannot be read - without it the functions to migrate cannot be told');
  if (typeof project !== 'string' || !project) errors.push('project id is required (it goes into the deploy commands)');
  const known = new Set(['none', 'all', ...Object.keys(hostingSites)]);
  if (!known.has(hosting)) errors.push(`hosting: unknown value '${hosting}' (${[...known].join('|')})`);
  if (errors.length) return EMPTY(errors, warnings);

  const reg = new Map(registry.functions.map((f) => [f.name, f]));
  const deployableRows = plan.rows.filter((r) => DEPLOYABLE.has(r.status));
  const rowOf = new Map(deployableRows.map((r) => [r.name, r]));

  // STOP: without class / trigger / account in the registry a critical or a new callable cannot be told reliably.
  for (const r of deployableRows) {
    const f = reg.get(r.name);
    if (!f || !f.class || !f.trigger) errors.push(`${r.name}: the registry lacks the class or the trigger - critical / callable cannot be told reliably`);
    if (!map.functions?.[r.name]) errors.push(`${r.name}: missing in the runtime-account map - the account cannot be told`);
  }
  const plannedNames = (plan.steps ?? []).flatMap((s) => s.names);
  for (const r of deployableRows) {
    if (!plannedNames.includes(r.name)) errors.push(`${r.name}: the plan has it as ${r.status}, but it is missing from the plan steps`);
  }
  if (errors.length) return EMPTY(errors, warnings);

  const sched = schedulerCheckSet({ map, registry, module: scheduler.module ?? null, known: scheduler.known ?? [] });
  if (sched.drift.onlyDerived.length) warnings.push(`the map has these under the wide-rights account / scheduler module but they are not in the pinned list: ${sched.drift.onlyDerived.join(', ')}`);
  if (sched.drift.onlyKnown.length) warnings.push(`the pinned list has functions the map does not keep under the wide-rights account / scheduler module: ${sched.drift.onlyKnown.join(', ')}`);

  // Order moves -> critical -> batches (the plan's order is kept inside a kind). Nothing is dropped from the plan; a scheduled function only gets the check.
  const deploySteps = (plan.steps ?? []).filter((s) => s.names.length);
  const guardedAll = new Set();
  const ordered = deploySteps.map((s, i) => ({ s, i })).sort((a, b) => RANK[a.s.kind] - RANK[b.s.kind] || a.i - b.i).map((x) => x.s);

  const steps = [];
  const add = (step) => { steps.push({ n: steps.length + 1, ...step }); };
  const deployed = {}; // codebase -> [names] in the deploy order
  const allDeployed = ordered.flatMap((s) => s.names);

  const bundle = serverBundle ? functionsNeedingServerBundle(registry, allDeployed, { webPrefix: serverBundle.webPrefix }) : [];
  if (bundle.length) {
    add({ kind: 'build', title: `SSR bundle of the web for ${bundle.join(', ')} (without it an old bundle is deployed as a new one)`,
      commands: serverBundle.commands.map(([cmd, args]) => `${cmd} ${args.join(' ')}`) });
  }

  for (const s of ordered) {
    const cap = s.kind === 'critical' ? 1 : MAX_BATCH;
    for (const names of chunk(s.names, cap)) {
      (deployed[s.codebase] ??= []).push(...names);
      const guarded = names.filter((n) => sched.names.has(n));
      guarded.forEach((n) => guardedAll.add(n));
      const stateId = `d${steps.length + 1}`; // id of the temporary step state (revision before, rc, scheduler) - lib/deploy-state.mjs
      const head = s.kind === 'critical' ? `CRITICAL ${names[0]} - alone`
        : s.kind === 'move' ? `MOVE to '${s.codebase}' (${names.length}) - the CLI must take the functions over WITHOUT a delete prompt; a prompt -> N and STOP`
          : `batch (${names.length}) [${s.codebase}]`;
      const list = names.join(',');
      add({ kind: `deploy-${s.kind}`, title: guarded.length ? `${head} · scheduler check: ${guarded.join(', ')}` : head, codebase: s.codebase, names, stateId, guarded,
        pre: [`node ${sc.smoke} --snapshot ${stateId} --only ${list}`,
          ...(guarded.length ? [`node ${sc.schedulerCheck} --snapshot ${stateId} --only ${guarded.join(',')}`] : [])],
        commands: [deployCommand(s.codebase, names, { projectId: project, discoveryTimeout })],
        markRc: `node ${sc.smoke} --mark-rc ${stateId} --rc $LASTEXITCODE`,
        post: guarded.length ? [`node ${sc.schedulerCheck} --verify ${stateId}`] : [] });
      add({ kind: 'smoke', title: `smoke ${names.length === 1 ? names[0] : `(${names.length} functions)`}`, codebase: s.codebase, names, stateId,
        commands: [`node ${sc.smoke} --since ${stateId} --only ${list}`] });
    }
  }
  const deployCount = steps.filter((x) => x.kind.startsWith('deploy-')).length;

  // Build account: only functions that may be migrated (not frozen, an account with actAs for the deployer, not wide rights) and are not in the list.
  const migratable = (name) => {
    const f = reg.get(name);
    const acc = map.accounts?.[map.functions[name]?.target];
    return f.class !== 'frozen' && acc?.deployerActAs === true && acc?.wideRights !== true;
  };
  const toMigrate = allDeployed.filter((n) => migratable(n) && !buildMigrated.has(n)).sort();
  if (toMigrate.length && !sc.buildSa) return EMPTY([`${toMigrate.length} deployed function(s) need the build-account migration (${toMigrate.slice(0, 5).join(', ')}) but scripts.buildSa is not set`], warnings);
  for (const names of chunk(toMigrate, MAX_BATCH)) {
    add({ kind: 'migrate', title: `build account (${names.length}): ${names.map((n) => `${n} [${rowOf.get(n)?.status ?? '?'}]`).join(', ')}`, names,
      commands: [`${sc.buildSa} -Migrate -Only ${ps(names.join(','))}`] });
  }
  if (toMigrate.length) {
    add({ kind: 'manual', manual: true, names: toMigrate,
      title: `BY HAND: write into the build-account list (the "functions" array, alphabetically): ${toMigrate.join(', ')} - and commit`,
      commands: [] });
  }

  const records = Object.entries(deployed).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([codebase, names]) => ({ codebase, names, command: recordCommand(codebase, names, sc) }));
  for (const r of records) {
    add({ kind: 'record-dry', title: `fingerprints [${r.codebase}] - dry run`, codebase: r.codebase, names: r.names, commands: [`${r.command} --dry-run`] });
    add({ kind: 'record', title: `fingerprints [${r.codebase}] - for real (only the successfully deployed)`, codebase: r.codebase, names: r.names, commands: [r.command] });
  }

  const sites = hosting === 'all' ? Object.values(hostingSites) : hosting === 'none' ? [] : [hostingSites[hosting]];
  for (const site of sites) {
    add({ kind: 'hosting', title: `hosting ${site}`, commands: [`firebase deploy --project ${project} --only hosting:${site}`] });
  }

  const guarded = [...guardedAll].sort();
  if (guarded.length) {
    warnings.unshift(`needs the scheduler check (${guarded.length}): ${guarded.join(', ')} - a snapshot of the Cloud Scheduler job before the deploy, a comparison after it; a changed state is put back and the step is red`);
  }
  if (deployCount > LARGE_DEPLOY_STEPS) warnings.push(`a big deploy (${deployCount} deploy steps) - correctly done locally, not in Actions`);
  return { steps, guarded, warnings, errors, deployed, deployCount, estimateMinutes: estimateDeployMinutes(deployCount), records };
}

/** The record CLI command of one codebase; `--only` is JUST what was really deployed. */
export function recordCommand(codebase, names, scripts = {}) {
  return `node ${scripts.record ?? DEFAULT_SCRIPTS.record} --codebase=${codebase} --only ${names.join(',')}`;
}

/** Record commands for what is already deployed (after an error in the middle of a run) - from `deployed` as codebase -> names. */
export function recordCommandsFor(deployed, scripts = {}) {
  return Object.entries(deployed).filter(([, names]) => names.length)
    .sort(([a], [b]) => (a < b ? -1 : 1)).map(([cb, names]) => recordCommand(cb, names, scripts));
}

/** Text for `--print`: a numbered list, warnings on top, a summary below. */
export function renderPrint({ steps, warnings, deployCount, estimateMinutes }, { scripts = {} } = {}) {
  const sc = { ...DEFAULT_SCRIPTS, ...scripts };
  const out = [];
  out.push(`Local deploy - ${steps.length} steps (${deployCount} of them deploy steps), estimate ~${estimateMinutes} min`);
  for (const w of warnings) out.push(`⚠️  ${w}`);
  out.push('');
  out.push('# 0 preflight (node_modules of all trees + the vendored core) - --run starts it itself');
  out.push(`node ${sc.preflight}`);
  out.push('');
  for (const s of steps) {
    out.push(`# ${s.n}/${steps.length} ${s.title}`);
    if (s.pre?.length) out.push(...s.pre);
    if (s.commands.length) out.push(...s.commands);
    if (s.markRc) out.push(s.markRc);
    if (s.post?.length) out.push(...s.post);
    out.push('');
  }
  out.push('⚠️  Answer the CLI prompt about deleting functions NO. Never --force.');
  return out.join('\n');
}
