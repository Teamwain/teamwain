// Ported from <upstream> scripts/deploy/lib/iam-preflight.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the first half: what must be checked (PURE, no network).
// IAM-PREFLIGHT-1 upstream (#603): a dry run checks the permissions a real run will need BEFORE the approval is spent. This file decides WHAT to ask for
// (profiles -> project permissions + actAs on the service accounts of the functions); lib/iam-preflight.mjs asks the API and evaluates the answer.
//
// Generalised: the service accounts of the deployer / the reader come from the CALLER (`principals`, the project data), never from constants; the profile of the app-copy deploy
// (a fixed list of three product functions) is not ported (project specific). The permission lists below are Google Cloud permission names, not project data.
// The check cannot find out the rights of ANOTHER account than the one that runs it (testIamPermissions tests the caller), so each profile says under whom it is checked:
// a dry run runs as the reader (-> read permissions), a real run as the admin deployer (-> deploy permissions).
const ACT_AS = 'iam.serviceAccounts.actAs';
const NAME_RE = /^[A-Za-z0-9_]+$/;
export const PROJECT_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
/** A service account name (no domain), as in the account map. */
export const ACCOUNT_NAME_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

const DEPLOY_PERMISSIONS = Object.freeze([
  'cloudfunctions.functions.get', 'cloudfunctions.functions.list', 'cloudfunctions.functions.create', 'cloudfunctions.functions.update',
  'cloudfunctions.operations.get',
  'run.services.get', 'run.services.getIamPolicy', 'run.services.setIamPolicy', 'run.services.update',
  'cloudscheduler.jobs.get', 'cloudscheduler.jobs.list', 'cloudscheduler.jobs.update',
  'firebase.projects.get', 'serviceusage.services.use',
  // IAM-WRITE-1 upstream: a run failed only in the deploy step on a 403 for `secretmanager.secrets.get` and the approval was spent.
  'secretmanager.secrets.getIamPolicy', 'secretmanager.secrets.get',
]);

/** Profile -> `principalKey` (a key of the caller's `principals`), whether actAs is checked, the project permissions. The list is deliberately narrow (representatives of each role), not exhaustive. */
export const PROFILES = Object.freeze({
  // The real run of the admin deploy (logged in as the admin deployer): the project permissions of `firebase deploy` + actAs on every account of a step.
  'admin-deploy': Object.freeze({ principalKey: 'adminDeployer', actAs: true, project: DEPLOY_PERMISSIONS }),
  // The real run of the new-function deploy (the admin deployer too): actAs on the runtime account of EVERY listed function, on the build account by the evidence (a new function = the
  // compute account), on the dedicated build account (the PATCH of `buildConfig.serviceAccount` after the deploy; `addBuildAccount`) and on the default App Engine account.
  // A missing binding = STOP before the approval is spent, with a ready command.
  'new-fn-deploy': Object.freeze({ principalKey: 'adminDeployer', actAs: true, addBuildAccount: true, newFnAccounts: true, project: DEPLOY_PERMISSIONS }),
  // The dry run of the admin deploy (logged in as the reader): the plan, the scheduler check, the live env check. The reader has no actAs and must not have.
  'admin-dryrun': Object.freeze({
    principalKey: 'reader', actAs: false,
    note: 'actAs is checked in the real run before the approval is spent (as the admin deployer).',
    project: Object.freeze(['cloudfunctions.functions.get', 'cloudfunctions.functions.list', 'cloudscheduler.jobs.list']),
  }),
  // The read-only production check (as the reader): the plan against production, the scheduler, the live env. T4f (#155): the log metrics, monitoring policies and Firestore backups of the upstream list belong to
  // the product tools that are not ported (docs/rozhodnuti/T4g-hranicni.md, T4-audit-pokryti.md B2, B3) - a reader without those roles must not fail the preflight of a workflow that does not read them.
  'prod-read': Object.freeze({
    principalKey: 'reader', actAs: false,
    project: Object.freeze(['cloudfunctions.functions.get', 'cloudfunctions.functions.list', 'cloudscheduler.jobs.get', 'cloudscheduler.jobs.list']),
  }),
});
export { ACT_AS };

/** The functions of the accounts with `wideRights` (what `functions=changed` may deploy). The same definition as `adminFunctionSet`. */
export function adminFunctionNames(runtimeSa) {
  const wide = new Set(Object.entries(runtimeSa.accounts ?? {}).filter(([, a]) => a?.wideRights === true).map(([k]) => k));
  return Object.entries(runtimeSa.functions ?? {}).filter(([, f]) => wide.has(f?.target)).map(([n]) => n).sort();
}

/**
 * The workflow input `functions` -> function names. `changed` = all functions of the wide-rights accounts (a superset of what the plan deploys: the plan is not built before the
 * approval, it would need npm + a build). The names must exist in the map, otherwise an error.
 * @returns {{ names: string[], errors: string[] }}
 */
export function resolveFunctions(input, runtimeSa) {
  const raw = String(input ?? '');
  if (raw === 'changed') return { names: adminFunctionNames(runtimeSa), errors: [] };
  const names = raw.split(',');
  if (!raw || names.some((n) => !NAME_RE.test(n))) return { names: [], errors: ['the functions input: "changed" or function names separated by commas (letters, digits, _)'] };
  const unknown = names.filter((n) => !runtimeSa.functions?.[n]);
  if (unknown.length) return { names: [], errors: unknown.map((n) => `${n}: not in the runtime-account map`) };
  return { names: [...new Set(names)].sort(), errors: [] };
}

/**
 * What to verify.
 * @param {{ profile: string, project: string, runtimeSa: object, buildSa?: object, functions?: string[], principals?: { adminDeployer?: string, reader?: string } }} o
 */
export function buildRequirements({ profile, project, runtimeSa, buildSa, functions = [], principals = {} }) {
  const errors = [];
  const p = PROFILES[profile];
  if (!p) return { profile, principal: '', project: { resource: '', permissions: [] }, serviceAccounts: [], errors: [`unknown profile ${profile}`] };
  if (!PROJECT_RE.test(String(project))) errors.push(`invalid project id: ${project}`);
  const principal = principals?.[p.principalKey];
  if (!principal || !ACCOUNT_NAME_RE.test(String(principal))) errors.push(`the account of the profile ${profile} (${p.principalKey}) is missing or invalid - the caller must name it`);
  const out = {
    profile, principal: principal ?? '', note: p.note ?? '',
    project: { resource: `projects/${project}`, permissions: [...p.project] },
    serviceAccounts: [], errors,
  };
  if (!p.actAs) return out;
  // a profile with actAs and no functions would check nothing important and report "OK" - that is an error, not a success
  if (!functions.length) { errors.push('a profile with actAs needs at least one function (functions is empty)'); return out; }

  const bySa = new Map();
  const need = (email, why) => { if (!bySa.has(email)) bySa.set(email, new Set()); bySa.get(email).add(why); };
  const migrated = new Set(buildSa?.functions ?? []);
  const buildEmail = buildSa?.buildAccount ? `${buildSa.buildAccount}@${project}.iam.gserviceaccount.com` : null;
  const compute = runtimeSa.computeSa;
  if (!compute) errors.push('the runtime-account map has no computeSa');
  if (p.addBuildAccount && !buildEmail) errors.push('the build-account list has no buildAccount');
  if (migrated.size && !buildEmail) errors.push('the build-account list has no buildAccount');

  const commandAccounts = new Set();
  for (const fn of functions) {
    const f = runtimeSa.functions?.[fn];
    if (!f) { errors.push(`${fn}: not in the runtime-account map`); continue; }
    // LESSON (#1087 upstream): the new-function deploy may use only the accounts of `newFnStaticCheck` (deployerActAs, not wideRights, not iamScript, not compute) - any other function
    // is an ERROR, never a ready command (actAs on the app-copy / admin / compute account = wider rights). The test guards it.
    if (p.newFnAccounts) {
      const acc = runtimeSa.accounts?.[f.target];
      if (f.target === 'compute' || !acc || acc.wideRights || acc.iamScript || acc.deployerActAs !== true) {
        errors.push(`${fn}: the runtime account ${f.target} is not for the new-function deploy (only accounts with deployerActAs, without wideRights and iamScript) - a human decides`);
        continue;
      }
      if (acc.email) commandAccounts.add(acc.email);
    }
    // the runtime account = where the function is HEADING after the deploy (`target`, not `current`): 'compute' = the default compute account, else the key of the account in the map
    const runtime = f.target === 'compute' ? compute : runtimeSa.accounts?.[f.target]?.email;
    if (!runtime) errors.push(`${fn}: unknown runtime account "${f.target}"`); else need(runtime, `runtime ${fn}`);
    // the build account: functions of the migrated list build under the dedicated account, the others under the compute account
    const build = migrated.has(fn) ? buildEmail : compute;
    if (build) need(build, `build ${fn}`);
  }
  // #1084 upstream: the PATCH of buildConfig.serviceAccount needs actAs on the dedicated build account; without it a 403 comes only AFTER the deploy
  if (p.addBuildAccount && buildEmail && functions.length) { need(buildEmail, 'switching the build account (PATCH)'); commandAccounts.add(buildEmail); }
  // firebase-tools touches the default App Engine account when it deploys a v2 function (upstream lesson 68: its actAs failed only in a real run)
  if (functions.length) need(`${project}@appspot.gserviceaccount.com`, 'the default App Engine account (firebase deploy)');

  // Accounts for which `fixCommands` may print a ready command (new-fn-deploy only: the runtime accounts above + the build account); elsewhere only a comment.
  out.commandAccounts = [...commandAccounts].sort();
  out.serviceAccounts = [...bySa.entries()]
    .map(([email, why]) => ({ email, permissions: [ACT_AS], reasons: [...why].sort() }))
    .sort((a, b) => a.email.localeCompare(b.email));
  return out;
}
