// Ported from <upstream> scripts/deploy/lib/live-env.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// ENV-1: loss of LIVE env variables on the FIRST deploy with a dotenv file.
//
// With a dotenv file firebase-tools drops the env variables of the live function (the new version carries only the project's own marker).
// Code that reads a non-secret variable with a default (`process.env.X || 'default'`) does not care only when the live value IS that default.
// Otherwise the deploy would silently overwrite a setting. This check reads the LIVE values of the functions about to be deployed and stops the
// deploy BEFORE the tool runs when they differ.
//
// Values are NEVER printed, not even in an error: the output carries a function name and a variable name only.
// The defaults are PROJECT DATA (upstream had them as constants): the caller passes them in (`defaults`, `approved`); there is no built-in list.
import { assertTarget } from './gcp-live.mjs';
import { FIREBASE_RESERVED_ENV } from './live.mjs';
import { STATUS } from './plan.mjs';

/** Accepts a `Map` or a plain object `{ KEY: value }` (JSON data of a project) and returns a `Map`; anything else is an error. */
function asMap(x, what) {
  if (x instanceof Map) return x;
  if (x && typeof x === 'object' && !Array.isArray(x)) return new Map(Object.entries(x));
  throw new Error(`${what} must be a Map or an object (project data; there is no built-in default)`);
}

/** `defaults`: `KEY -> [values that equal "unset" for the code]` (an empty array = any live value is a difference). Validated, fail closed. */
export function normalizeDefaults(defaults) {
  const m = asMap(defaults, 'defaults');
  for (const [k, v] of m) {
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new Error(`defaults["${k}"] must be an array of strings`);
  }
  return m;
}

/**
 * Compares the live env with what a dotenv deploy sets (nothing but the project's own marker).
 * @param live     `Map function name -> env object (name -> value)`
 * @param defaults `KEY -> [default values]` of the variables the code reads (project data, required)
 * @param approved `KEY -> reason` of values whose loss the owner approved (not a difference, only information)
 * @param reservedEnv extra names of the project that are not a loss (like the project's own marker)
 * @returns `[{ fn, key }]` - names only, no values
 */
export function compareLiveEnv(live, defaults, approved = new Map(), reservedEnv = []) {
  const def = normalizeDefaults(defaults);
  const ok = asMap(approved, 'approved');
  const reserved = new Set([...FIREBASE_RESERVED_ENV, ...reservedEnv]);
  const problems = [];
  for (const [fn, env] of [...live].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const key of Object.keys(env ?? {}).sort()) {
      if (ok.has(key)) continue;
      if (reserved.has(key) || !def.has(key)) continue; // reserved names and variables the code does not read are not a loss
      if (!def.get(key).includes(String(env[key]).trim())) problems.push({ fn, key });
    }
  }
  return problems;
}

/** How many functions carry an approved variable that the deploy drops. @returns `[{ key, count, reason }]` - no values */
export function approvedDrops(live, approved = new Map()) {
  return [...asMap(approved, 'approved')].map(([key, reason]) => ({ key, reason, count: [...live.values()].filter((env) => env && key in env).length }))
    .filter((d) => d.count > 0);
}

const base = (name) => String(name).split('/').pop();

/**
 * Live env (name -> value) of the selected v2 functions. A function that does not exist live (a new one) is missing from the map.
 * @param getJson injected (`url -> object`, required)
 */
export async function readLiveEnv(names, { project, region, getJson } = {}) {
  assertTarget(project, region);
  if (typeof getJson !== 'function') throw new Error('getJson was not injected (there is no default client: fail closed)');
  const want = new Set(names);
  const out = new Map();
  const url = `https://cloudfunctions.googleapis.com/v2/projects/${project}/locations/${region}/functions?pageSize=200`;
  let tok = '';
  do {
    const page = await getJson(tok ? `${url}&pageToken=${encodeURIComponent(tok)}` : url);
    if (!page || typeof page !== 'object') throw new Error('Cloud Functions API: empty or invalid answer');
    if (page.unreachable?.length) throw new Error(`Cloud Functions API reports unreachable locations (${page.unreachable.join(', ')}) - the list would be incomplete`);
    for (const f of page.functions ?? []) { const n = base(f.name); if (want.has(n)) out.set(n, f.serviceConfig?.environmentVariables ?? {}); }
    tok = page.nextPageToken ?? '';
  } while (tok);
  return out;
}

/** The report of a difference (no values) and the way out. */
export function formatProblems(problems) {
  return [
    `${problems.length} live env variables would be dropped by a dotenv deploy although they differ from the default in the code:`,
    ...problems.map((p) => `   - ${p.fn}: ${p.key}`),
    '   Values are never printed. Fix: read the live value (the cloud console, the function variables), put it into the code as the default and into the',
    '   project defaults data, or knowingly drop it so that the code runs with its default. Nothing was deployed.',
  ].join('\n');
}

/** Functions the plan has as CHANGED or MOVED (they exist live); NEW ones may be missing live. @param names limits the selection to the deployed functions */
export function mustExistFromPlan(plan, names = null) {
  const only = names ? new Set(names) : null;
  return (plan?.rows ?? []).filter((r) => (r.status === STATUS.changed || r.status === STATUS.moved) && (!only || only.has(r.name))).map((r) => r.name);
}

/**
 * The check for CLIs and local scripts. Throws an error text (no values) when the live env differs or cannot be read (fail closed).
 * @param opts.project, opts.region, opts.getJson  the live target and the injected client
 * @param opts.defaults  REQUIRED project data (see compareLiveEnv); opts.approved, opts.reservedEnv optional
 * @param opts.mustExist functions that MUST be found live (CHANGED / MOVED in the plan): a missing one is a STOP, otherwise a lower count of
 *   found functions would look like "no env" and the check would pass empty.
 * @returns `{ checked, withEnv, approved }` - how many functions were found, how many carry variables that get lost, and the approved drops
 */
export async function assertLiveEnvSafe(names, opts = {}) {
  const defaults = normalizeDefaults(opts.defaults);
  const wanted = [...new Set(names)].filter(Boolean);
  if (!wanted.length) return { checked: 0, withEnv: 0, approved: [] };
  const reserved = new Set([...FIREBASE_RESERVED_ENV, ...(opts.reservedEnv ?? [])]);
  let live;
  try { live = await readLiveEnv(wanted, opts); } catch (e) { throw new Error(`live env could not be read (${e.message}) - the dotenv deploy does not start`); }
  const missing = [...new Set(opts.mustExist ?? [])].filter((n) => wanted.includes(n) && !live.has(n)).sort();
  if (missing.length) throw new Error(`${missing.length} functions the plan has as CHANGED/MOVED were not found live (${missing.join(', ')}) - the env check would be incomplete, the dotenv deploy does not start`);
  const problems = compareLiveEnv(live, defaults, opts.approved ?? new Map(), opts.reservedEnv ?? []);
  if (problems.length) throw new Error(formatProblems(problems));
  const withEnv = [...live.values()].filter((env) => Object.keys(env).some((k) => !reserved.has(k))).length;
  return { checked: live.size, withEnv, approved: approvedDrops(live, opts.approved ?? new Map()) };
}
