// Ported from <upstream> scripts/deploy/lib/new-fn.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// First deploy of a NEW function without a workstation (NEW-FUNCTION-1 upstream, #648). PURE functions (no disk, no network); only `runMigrate` gets an HTTP client from outside.
//
// WHY: `firebase-tools` does not set `buildConfig.serviceAccount` when it creates or changes a function, so a new function builds under the default compute account.
// The server deployer has no actAs on that account, so the window cannot deploy a function that is not in the build-account list. The path: a workflow deploys ONE function
// (or a list, one by one) under the admin deployer (which has actAs on the compute account) and right after the deploy switches the build account to the dedicated one
// (the same PATCH as the local migration script, in Node). The name is then written into the build-account list (a PR) and the window deploys it from then on.
//
// LESSON (#648): the admin deployer has actAs on the compute account (Editor). A function that has no `serviceAccount` in code would run as the compute account (a public address for an
// HTTP function) -> `selectNewFunction` reads `__endpoint.serviceAccount` from the build BEFORE the deploy (dry run and real run) and requires the account of the runtime-account map;
// `runMigrate` checks it again after the deploy. Otherwise STOP.
// LESSON (#648): the build-account PATCH works only on an EXISTING function -> always after the deploy; when the migration fails after a successful deploy the function stays
// on the compute account - the workflow runs again (the function is NEW / CHANGED in the plan, the migration is idempotent).
//
// Generalised: the build account name comes from the build-account list (`files.buildMigrated` -> `buildAccount`), not from a constant; the guard of a real run takes repo, branch
// and workflow file from the caller (the project config), not from constants.
import { STATUS } from './plan.mjs';
import { buildLocalSteps } from './local-steps.mjs';
import { NAME_RE } from './admin-steps.mjs';
import { formatBuildSa } from './registry-format.mjs';

/** The default caller workflow file of the real run (the guard of `runAllowed`); a project may name another one (`--workflow`). */
export const DEFAULT_WORKFLOW = 'deploy-new-fn.yml';
// Re-deploy after a failed migration: the function exists, the plan sees it as CHANGED. A MOVE (`moved`) does not belong here (it changes the runtime account).
const SELECTABLE = new Set([STATUS.new, STATUS.changed]);
const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);
const ACCOUNT_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

/** The build account name of the build-account list data (`buildAccount`); throws on a missing / odd value (fail closed). */
export function buildAccountOf(doc) {
  const a = doc?.buildAccount;
  if (typeof a !== 'string' || !ACCOUNT_RE.test(a)) throw new Error('the build-account list has no valid `buildAccount` (a service account name, 6-30 characters)');
  return a;
}

/** The workflow input `function`: exactly one function name. */
export function parseFunctionInput(raw) {
  const s = String(raw ?? '');
  return NAME_RE.test(s) ? { name: s } : { error: 'the function input must be one function name (letters, digits, _), no commas or spaces' };
}

/**
 * May the new-function workflow deploy this function? Returns `{ errors, row, entry, account, target }` - empty `errors` = yes.
 * Rules: it is in the plan as NEW / CHANGED, it is in the registry and the map, not frozen, not in the build-account list (the window deploys those), its runtime account has
 * `deployerActAs` and is not `wideRights` (those functions go through the admin deploy and their build account is not migrated).
 */
export function selectNewFunction({ name, plan, registry, map, buildMigrated, endpoints }) {
  const errors = [];
  if (plan.errors?.length) errors.push(...plan.errors);
  else if (plan.exitCode) errors.push(`the plan ended with exit ${plan.exitCode}`);
  if (!buildMigrated) errors.push('the build-account list cannot be read - without it a new function cannot be told');
  const parsed = parseFunctionInput(name);
  if (parsed.error) errors.push(parsed.error);
  if (errors.length) return { errors };

  const row = plan.rows.find((r) => r.name === name);
  if (!row) errors.push(`${name}: not in the code nor in the plan`);
  else if (!SELECTABLE.has(row.status)) errors.push(`${name}: the plan says ${row.status} - this workflow deploys only a NEW (or, after a failed migration, CHANGED) function`);
  const { errors: staticErrors, entry, m, account } = newFnStaticCheck(name, { registry, map, buildMigrated });
  errors.push(...staticErrors);
  // The runtime account from CODE (build, `__endpoint.serviceAccountEmail`) must be the one of the map - BEFORE the deploy. No declarations = STOP (fail closed).
  if (m && account) errors.push(...endpointRuntimeSaErrors(name, endpoints, account.email));
  return { errors, row, entry, account, target: m?.target ?? null };
}

/**
 * The rules that need no plan and no build (only the registry, the account map and the build-account list): it is in the registry, not frozen, in the map, `current === target`,
 * the account is not `wideRights` and has `deployerActAs`, it is not in the build-account list. One place for the rules - used by `selectNewFunction` (the workflow) and by
 * `newFunctionCandidates` (the list for a tap request and the one-run deploy).
 */
export function newFnStaticCheck(name, { registry, map, buildMigrated }) {
  const errors = [];
  const entry = registry?.functions?.find((f) => f.name === name);
  const m = map?.functions?.[name];
  const account = m ? map.accounts?.[m.target] : null;
  if (!entry) errors.push(`${name}: missing in the function registry`);
  else if (entry.class === 'frozen') errors.push(`${name}: a frozen function - a human decides`);
  if (!m) errors.push(`${name}: missing in the runtime-account map`);
  else {
    if (m.current !== m.target) errors.push(`${name}: the first move ${m.current} -> ${m.target} is not done by this workflow`);
    if (account?.wideRights) errors.push(`${name}: ${m.target} has wide rights - it belongs to the admin deploy`);
    else if (account?.deployerActAs !== true) errors.push(`${name}: the account ${m.target} has no deployerActAs - the admin deployer has no actAs on it (widening the rights is a human decision)`);
  }
  if (buildMigrated?.has(name)) errors.push(`${name}: already in the build-account list - the window deploys it, this workflow is not needed`);
  return { errors, entry, m, account };
}

/**
 * The functions for the new-function workflow by the evidence on the default branch: in the registry, outside the build-account list and passing `newFnStaticCheck`.
 * Alphabetical, no duplicates. That a function is really NEW in the plan is checked by the workflow later (`selectNewFunction` over the live plan) - nothing is read from production here.
 */
export function newFunctionCandidates({ registry, map, buildMigrated }) {
  const names = [...new Set((registry?.functions ?? []).map((f) => f?.name).filter((n) => typeof n === 'string' && NAME_RE.test(n)))];
  return names.filter((n) => !newFnStaticCheck(n, { registry, map, buildMigrated }).errors.length).sort();
}

/** Errors when the function in code has no `serviceAccount` equal to the account of the map. `endpoints` = the output of `loadEndpoints` ({ name: normalised declaration }). */
export function endpointRuntimeSaErrors(name, endpoints, expected) {
  if (!endpoints) return [`${name}: the function declarations of the build are missing (endpoints) - the runtime account can be checked only from the build, STOP`];
  const ep = endpoints[name];
  if (!ep) return [`${name}: not exported by the build - it has no declaration, the runtime account cannot be checked`];
  const got = String(ep.serviceAccount ?? '').split('/').pop();
  if (got === expected) return [];
  return [`${name}: the code has serviceAccount "${got || '(none)'}", the account map wants ${expected} - without a serviceAccount it would run as the default compute account (Editor, a public address for an HTTP function). Add serviceAccount in code (STOP before the deploy)`];
}

/**
 * The steps of the deploy of one function (same as the window / workstation: snapshot of revisions -> deploy -> smoke --since, scheduler check for scheduled functions).
 * The plan is narrowed to the selected function. The build account is NOT migrated here (that is after the deploy, `runMigrate`), so `buildMigrated` is widened by the name for the step
 * builder - otherwise a "by hand" migration step would appear.
 * @returns `{ steps, guarded, warnings, errors, selected }` - the shape of `buildAdminSteps` (goes into `runAdminSteps`)
 */
export function buildNewFnSteps({ name, plan, registry, map, buildMigrated, endpoints, project, scheduler = {}, serverBundle = null, scripts = {} }) {
  const sel = selectNewFunction({ name, plan, registry, map, buildMigrated, endpoints });
  if (sel.errors.length) return { steps: [], guarded: [], warnings: [], errors: sel.errors, selected: [] };
  const only = { ...plan, rows: plan.rows.filter((r) => r.name === name || !DEPLOYABLE.has(r.status)),
    steps: (plan.steps ?? []).map((s) => ({ ...s, names: s.names.filter((n) => n === name) })).filter((s) => s.names.length) };
  const local = buildLocalSteps({ plan: only, registry, map, buildMigrated: new Set([...buildMigrated, name]), project, hosting: 'none', scheduler, serverBundle, scripts });
  if (local.errors.length) return { steps: [], guarded: [], warnings: local.warnings, errors: local.errors, selected: [name] };
  const errors = [];
  for (const s of local.steps) {
    if (s.kind === 'deploy-move') errors.push(`step ${s.n} "${s.title}": this workflow does not move a function`);
    for (const n of s.names ?? []) if (n !== name) errors.push(`step ${s.n}: ${n} is not the selected function`);
  }
  const steps = local.steps.filter((s) => s.kind.startsWith('deploy-')).map((s, i) => ({
    n: i + 1, kind: s.kind, codebase: s.codebase, names: s.names, stateId: s.stateId, guarded: s.guarded ?? [], title: s.title,
  }));
  if (!steps.length) errors.push(`${name}: the plan has no deploy step for it`);
  if (errors.length) return { steps: [], guarded: [], warnings: local.warnings, errors, selected: [name] };
  return { steps, guarded: local.guarded, warnings: local.warnings, errors: [], selected: [name] };
}

// -- the build-account migration (the Node equivalent of the local migration script) --
const NAME_OK = (fn) => { if (!NAME_RE.test(fn)) throw new Error(`invalid function name: ${fn}`); };
export const buildAccountRef = (project, buildAccount) => `projects/${project}/serviceAccounts/${buildAccount}@${project}.iam.gserviceaccount.com`;
export const functionUrl = (project, region, fn) => `https://cloudfunctions.googleapis.com/v2/projects/${project}/locations/${region}/functions/${fn}`;

/** A PATCH with only `buildConfig.serviceAccount` in the mask (nothing else changes; the next `firebase deploy` keeps the build account). */
export function migrateRequest({ project, region, fn, buildAccount }) {
  NAME_OK(fn);
  return { url: `${functionUrl(project, region, fn)}?updateMask=buildConfig.serviceAccount`, body: { buildConfig: { serviceAccount: buildAccountRef(project, buildAccount) } } };
}

/** The runtime account of the deployed function (`serviceConfig.serviceAccountEmail`) must be the one of the map; a missing value = the default compute account = an error. */
export function assertRuntimeSa(fn, detail, expected) {
  const got = String(detail.serviceConfig?.serviceAccountEmail ?? '').split('/').pop();
  if (got !== expected) {
    throw new Error(`${fn}: runs under ${got || 'the default account (compute, Editor)'}, the account map wants ${expected}. The function is deployed under a wrong account - add serviceAccount in code and deploy again, or delete it; the build account and the list stay unchanged`);
  }
}

/**
 * Switches the build account of one function, waits for the operation and verifies the result. Idempotent: a function already under the build account is not patched.
 * `expectRuntimeSa` (the e-mail of the runtime account from the map) is REQUIRED: a function deployed under another (typically the default compute, Editor) account ends in an error BEFORE the PATCH
 * and is checked again after the change. A missing `expectRuntimeSa` / `buildAccount` is a programming error (an exception).
 * @param patch    (url, body) -> operation
 * @param getJson  url -> object
 * @returns `{ changed: boolean }` or throws
 */
export async function runMigrate({ project, region, fn, buildAccount, expectRuntimeSa, patch, getJson, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxPolls = 120, pollMs = 10_000, log = () => {} }) {
  if (!expectRuntimeSa) throw new Error(`${fn}: the expected runtime account (expectRuntimeSa) is missing - the build account is not migrated without it`);
  if (!buildAccount) throw new Error(`${fn}: the build account name is missing`);
  const want = buildAccountRef(project, buildAccount);
  const current = await getJson(functionUrl(project, region, fn));
  assertRuntimeSa(fn, current, expectRuntimeSa);
  if (current.buildConfig?.serviceAccount === want) { log(`${fn}: the build account is already ${buildAccount}`); return { changed: false }; }
  const req = migrateRequest({ project, region, fn, buildAccount });
  log(`PATCH ${fn} -> ${buildAccount}`);
  let op = await patch(req.url, req.body);
  for (let i = 0; i < maxPolls && !op.done; i++) {
    await sleep(pollMs);
    op = await getJson(`https://cloudfunctions.googleapis.com/v2/${op.name}`);
  }
  if (!op.done) throw new Error(`${fn}: the operation did not finish (${op.name})`);
  if (op.error) throw new Error(`${fn}: the operation ended with an error: ${op.error.message}`);
  const after = await getJson(functionUrl(project, region, fn));
  if (after.buildConfig?.serviceAccount !== want) throw new Error(`${fn}: the build account after the change does not match (${after.buildConfig?.serviceAccount ?? 'none'})`);
  assertRuntimeSa(fn, after, expectRuntimeSa);
  if (after.state && after.state !== 'ACTIVE') throw new Error(`${fn}: not ACTIVE after the migration (${after.state})`);
  return { changed: true };
}

/** The build-account list with the name added -> text in the registry format (alphabetical, one line per name). Idempotent. */
export function addToMigratedList(doc, fn) {
  NAME_OK(fn);
  const functions = doc.functions.includes(fn) ? doc.functions : [...doc.functions, fn];
  return formatBuildSa({ ...doc, functions });
}

/**
 * Check of the new list before it is written into a PR: against `base` ONLY the just deployed functions (`deployed` = names separated by commas) may be added, nothing may disappear
 * and the text must be in the registry format (otherwise the registry check would fail the PR).
 * @returns { errors: string[] }
 */
export function verifyMigratedList({ base, nextText, deployed }) {
  const errors = [];
  let next;
  try { next = JSON.parse(nextText); } catch (e) { return { errors: [`the list is not valid JSON: ${e.message}`] }; }
  if (!Array.isArray(next.functions)) return { errors: ['the list has no `functions` array'] };
  const want = new Set(String(deployed ?? '').split(',').filter(Boolean));
  const before = new Set(base.functions);
  const after = new Set(next.functions);
  const added = [...after].filter((n) => !before.has(n));
  const removed = [...before].filter((n) => !after.has(n));
  if (removed.length) errors.push(`disappeared from the list: ${removed.join(', ')}`);
  const stray = added.filter((n) => !want.has(n));
  if (stray.length) errors.push(`added although not deployed: ${stray.join(', ')}`);
  if (!added.length) errors.push('no name was added to the list');
  try { if (formatBuildSa(next) !== nextText) errors.push('the list is not in the registry format (alphabetical, one name per line)'); } catch (e) { errors.push(e.message); }
  return { errors };
}

/**
 * `--run` is allowed only in GitHub Actions, from the named workflow, on the default branch of THIS repository (the same guard as the admin deploy). The repo, the branch and the
 * workflow file come from the caller (project config), never from a constant. Missing parameters = not allowed (fail closed).
 */
export function runAllowed(env, { repo, branch, workflow = DEFAULT_WORKFLOW } = {}) {
  if (!repo || !branch || !workflow) return false;
  return env.GITHUB_ACTIONS === 'true'
    && env.GITHUB_REPOSITORY === repo
    && env.GITHUB_REF === `refs/heads/${branch}`
    && env.GITHUB_WORKFLOW_REF === `${repo}/.github/workflows/${workflow}@refs/heads/${branch}`;
}
