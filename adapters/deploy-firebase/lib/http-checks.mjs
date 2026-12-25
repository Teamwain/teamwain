// Ported from <upstream> scripts/deploy/lib/http-checks.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// HTTP checks after a deploy. READ-ONLY: GET without a body and without credentials; a callable = POST {data:{}} without a token
// (expects 401). An endpoint that would DO something on GET must not be in the list. A function WITHOUT an entry has no HTTP check
// and a smoke job reports it as an error: a "green" smoke without a single check proves nothing.
// Generalised: the checks are project data (files.publicEndpoints), not a constant.
import { allowedHostsOf, assertSafeCheckUrl, functionUrl } from './options.mjs';

export const CHECK_KINDS = Object.freeze(['JSON', 'HTML', 'pong', 'callable']);

/**
 * Validate and expand the project's endpoint file into `[function, url, expectStatus, kind]` tuples.
 * File shape: `{ "schemaVersion": 1, "checks": [{ "function": "x", "url"?: "https://...", "expectStatus": 200, "kind"?: "JSON" }] }`;
 * a check without `url` uses options.functionUrlTemplate. Fails closed on a malformed file.
 */
export function loadHttpChecks(doc, opts) {
  if (!doc || !Array.isArray(doc.checks)) throw new Error('public endpoints file: the checks array is missing');
  const hosts = allowedHostsOf(opts);
  return doc.checks.map((c, i) => {
    const at = `public endpoints file: checks[${i}]`;
    if (typeof c?.function !== 'string' || !/^[A-Za-z0-9_]+$/.test(c.function)) throw new Error(`${at}: function must be an identifier`);
    const url = assertSafeCheckUrl(c.url ?? functionUrl(opts, c.function), hosts, at);
    if (!Number.isInteger(c.expectStatus)) throw new Error(`${at}: expectStatus must be an integer`);
    // Review of PR #41: upstream had `kind` in code; as project data a typo (`json`, `Callable`) must not silently weaken the check.
    if (c.kind !== undefined && c.kind !== null && !CHECK_KINDS.includes(c.kind)) throw new Error(`${at}: kind must be one of ${CHECK_KINDS.join(', ')}`);
    return [c.function, url, c.expectStatus, c.kind ?? null];
  });
}

/**
 * Which HTTP checks to run and which functions from `only` have none.
 * @param only      Set of names (after a deploy) or null (all)
 * @param exported  Set of exports of all codebases (only when `only` is not given)
 * @returns `{ checks, unchecked }` - `unchecked` = functions from `only` without an entry
 */
export function selectHttpChecks({ only = null, exported = new Set(), noHttp = false, checks = [] } = {}) {
  if (noHttp) return { checks: [], unchecked: [] };
  const selected = checks.filter(([fn]) => (only ? only.has(fn) : exported.has(fn)));
  const covered = new Set(selected.map(([fn]) => fn));
  const unchecked = only ? [...only].filter((n) => !covered.has(n)).sort() : [];
  return { checks: selected, unchecked };
}

/**
 * Critical functions that DELIBERATELY have no HTTP check (#993), with the reason - PROJECT DATA (upstream had a constant):
 * `criticalWithoutHttpCheck: { "<function>": "<reason>" }` in the public endpoints file. A missing key = no exceptions. Fail closed on a bad shape.
 */
export function loadCriticalExemptions(doc) {
  const raw = doc?.criticalWithoutHttpCheck;
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('public endpoints file: criticalWithoutHttpCheck must be an object { function: reason }');
  const out = {};
  for (const [fn, why] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9_]+$/.test(fn)) throw new Error(`public endpoints file: criticalWithoutHttpCheck: "${fn}" is not a function name`);
    if (typeof why !== 'string' || why.trim().length < 10) throw new Error(`public endpoints file: criticalWithoutHttpCheck.${fn}: a reason (at least 10 characters) is required`);
    out[fn] = why;
  }
  return out;
}

/**
 * Which of `unchecked` may fail `smoke --http-only`.
 * - default (batch): every function without a check;
 * - `allowUnchecked` (fast): none (group canaries; ACTIVE was verified by the deploy job);
 * - `allowNoncritical` (batch, #993): only critical functions that have neither a check nor an exemption; the rest is covered by ACTIVE.
 *   `criticalNames` = null (registry unreadable) = all of them count as critical (fail closed).
 */
export function blockingUnchecked({ unchecked, allowUnchecked = false, allowNoncritical = false, criticalNames = null, exempt = {} } = {}) {
  if (allowUnchecked) return [];
  if (!allowNoncritical) return [...unchecked];
  return unchecked.filter((n) => (criticalNames ? criticalNames.has(n) : true) && !Object.hasOwn(exempt, n));
}
