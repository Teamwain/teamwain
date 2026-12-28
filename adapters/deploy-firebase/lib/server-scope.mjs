// Ported from <upstream> scripts/deploy/lib/server-scope.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Which functions of a plan the server (the deploy workflow) may deploy and where the others go (DEPLOY-BATCH-SKIP-1, #991 upstream).
// A PURE function over the plan; the rule is ONE: `serverDeployBlocker` (lib/server-blocker.mjs), the same the window and the secrets check use.
//
// POUCENI(#991) upstream: a manual `mode=batch` had no server filter - the secrets check wrote "skipped 32", yet the step selection put all 189
// into the plan, a step failed on a 403 actAs and an approval was burnt. So the step selection goes through this filter and an explicit `only`
// with a blocked function is an input error BEFORE the approval.
//
// Generalised: the routes name the project's workflows by DATA (`routeTexts`), the build-account list and the map arrive as data from
// `files.*` (the loader lives in the CLI), nothing is read here.
import { STATUS } from './plan.mjs';
import { NEW_FUNCTION_REASON, serverDeployBlocker } from './server-blocker.mjs';

const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);

/** Routes outside the server (the key of a group in the output -> where the function belongs). */
export const ROUTES = {
  admin: 'deploy-admin',
  appcopy: 'appcopy',
  newFn: 'new function',
  manual: 'manual',
};
/** Default texts of the routes (a project passes its own workflow names as `routeTexts`). */
export const ROUTE_TEXT = {
  [ROUTES.admin]: 'the dedicated admin path (wide rights)',
  [ROUTES.appcopy]: 'the dedicated app-copy path',
  [ROUTES.newFn]: 'the new-function path (first deploy)',
  [ROUTES.manual]: 'by hand from a notebook / Cloud Shell (the owner)',
};

/**
 * Where a function goes that the server will not deploy. Decided only by the account map (not by the text of the reason - that belongs to `serverDeployBlocker`).
 * @param appcopyAccount key of the app-copy account (project data), or null
 * @returns {{ route: string, routeText: string }}
 */
export function routeOf(name, { map, buildMigrated, appcopyAccount = null, routeTexts = ROUTE_TEXT }) {
  const m = map.functions[name];
  const account = map.accounts[m.target];
  let route = ROUTES.manual; // the first move under a new account (current != target) and an account without actAs outside the app-copy
  if (m.current !== m.target) route = ROUTES.manual;
  else if (account?.wideRights === true) route = ROUTES.admin;
  else if (account?.deployerActAs !== true) route = appcopyAccount && m.target === appcopyAccount ? ROUTES.appcopy : ROUTES.manual;
  else if (buildMigrated && !buildMigrated.has(name)) route = ROUTES.newFn;
  return { route, routeText: routeTexts[route] ?? ROUTE_TEXT[route] };
}

/** The reason without the function name at the end (a new function), so a group in the output is not split per function. */
const groupReason = (reason) => (reason.startsWith(NEW_FUNCTION_REASON) ? NEW_FUNCTION_REASON.replace(/, function =$/, '') : reason);

/**
 * Splits the plan into the part for the server and the part that goes another way.
 * @param plan           output of the plan (`{ rows, steps, errors, exitCode }`); a plan error is not rewritten (the step selection decides)
 * @param map            the runtime-account map
 * @param buildMigrated  Set from the build-account list; null = error (fail closed, without the list the server selects nothing)
 * @param only           an explicit list of functions or null; a blocked function in it = an input error
 * @param codebase       'all' or a codebase name - only for the `skipped` output (the step selection filters codebases itself)
 * @param appcopyAccount, routeTexts  project data of the routes (see routeOf)
 * @returns {{ plan, skipped: Array<{ name, codebase, reason, route, routeText }>, errors: string[] }}
 */
export function partitionServerScope({ plan, map, buildMigrated, only = null, codebase = 'all', appcopyAccount = null, routeTexts = ROUTE_TEXT }) {
  if (!buildMigrated) return { plan, skipped: [], errors: ['the build-account list is missing or empty - without it the server selects nothing (fail closed)'] };
  const onlyErrors = checkOnly(only ?? [], { map, buildMigrated, appcopyAccount, routeTexts });
  if (onlyErrors.length) return { plan, skipped: [], errors: onlyErrors };
  if (plan.errors?.length || plan.exitCode) return { plan, skipped: [], errors: [] };

  const blocked = new Map();
  for (const r of plan.rows ?? []) {
    if (!DEPLOYABLE.has(r.status)) continue;
    const reason = serverDeployBlocker(r.name, { map, buildMigrated });
    if (reason) blocked.set(r.name, { name: r.name, codebase: r.codebase, reason, ...routeOf(r.name, { map, buildMigrated, appcopyAccount, routeTexts }) });
  }
  const filtered = {
    ...plan,
    rows: plan.rows.filter((r) => !blocked.has(r.name)),
    steps: (plan.steps ?? []).map((s) => ({ ...s, names: s.names.filter((n) => !blocked.has(n)) })).filter((s) => s.names.length),
  };
  const skipped = [...blocked.values()].filter((b) => codebase === 'all' || b.codebase === codebase);
  return { plan: filtered, skipped, errors: [] };
}

/** An explicit `only`: a function the server must not deploy is an ERROR (not a silent omission - a human wanted it deployed). */
export function checkOnly(only, { map, buildMigrated, appcopyAccount = null, routeTexts = ROUTE_TEXT }) {
  const errors = [];
  for (const n of only) {
    const reason = serverDeployBlocker(n, { map, buildMigrated });
    if (reason) errors.push(`only: ${n} cannot be deployed from this workflow (${reason}) - ${routeOf(n, { map, buildMigrated, appcopyAccount, routeTexts }).routeText}; remove it from only`);
  }
  return errors;
}

/**
 * The machine-read marker of a skipped line: the deploy workflow greps `steps.txt` for it (upstream word kept as is - changing it would
 * silently switch that check off; the T2g4b workflows read the same word).
 */
export const SKIPPED_MARK = 'PŘESKOČENO';

/** Lines `⏭️  PŘESKOČENO (goes another way: …)` grouped by route x codebase x reason. */
export function formatSkipped(skipped) {
  const groups = new Map();
  for (const s of skipped) {
    const key = `${s.route}\t${s.codebase}\t${groupReason(s.reason)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(s.name);
  }
  return [...groups].map(([key, names]) => {
    const [route, cb, reason] = key.split('\t');
    return `  ⏭️  ${SKIPPED_MARK} (goes another way: ${route}) [${cb}]: ${names.sort().join(', ')} - ${reason}`;
  });
}

/**
 * Static check of the `only` input (data files only, no build, no GCP) for `ci-steps --check-only`.
 * @param inputs `{ map, buildMigrated, error }` loaded by the caller (the CLI reads `files.runtimeSa`, `files.buildMigrated`)
 * @returns {{ code: 0|1, out: string[], err: string[] }} 0 = empty or all allowed, 1 = a function outside the server / the build-account list missing
 */
export function checkOnlyCli(onlyArg, { map, buildMigrated, error = null, appcopyAccount = null, routeTexts = ROUTE_TEXT }) {
  const only = String(onlyArg ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!only.length) return { code: 0, out: ['only is empty - functions outside the server are left out by the step selection.'], err: [] };
  if (error) return { code: 1, out: [], err: [`❌ ${error}`] };
  const errors = checkOnly(only, { map, buildMigrated, appcopyAccount, routeTexts });
  if (errors.length) return { code: 1, out: [], err: errors.map((e) => `❌ ${e}`) };
  return { code: 0, out: [`✅ only (${only.length}): the server may deploy all of these functions.`], err: [] };
}
