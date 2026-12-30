// Ported from <upstream> scripts/deploy/smoke.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Post-deploy HTTP smoke: the logic over INJECTED inputs. `fetchImpl` and the checks come from the caller, so tests never touch the
// network; the thin CLI (bin/smoke.mjs) injects the global fetch. Read-only: GET without a body and without credentials (callable: POST
// {data:{}} without a token, which must answer UNAUTHENTICATED).
//
// Redirects are NEVER followed (`redirect: 'manual'`): the check URLs are validated against `allowedHosts`, but a followed redirect
// would let an allowed host send the request to an internal address. A redirect (3xx, or an opaque redirect) fails the check with a reason.
// The GCP parts (T2e3c) come in as INJECTED data: `gcp = { states: Map name -> state, invoker?: { mode, result } }` read by the CLI through
// lib/gcp-live.mjs - this module reads nothing itself. Revision snapshots of a manual batch are not ported (lib/smoke-revisions.mjs has the verdict).
import { fetchWithTimeout, smokeFetchTimeoutMs } from './smoke-args.mjs';
import { blockingUnchecked } from './http-checks.mjs';
import { reportMessage } from './invoker-check.mjs';

export const SMOKE_USER_AGENT = 'teamwain-smoke';

const isRedirect = (res) => (res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect' || res.status === 0;

/** Run one check `[name, url, expectStatus, kind]`; returns `{ name, ok, reason }` and never throws. */
export async function runCheck([name, url, expectStatus, kind], fetchImpl) {
  const callable = kind === 'callable';
  const method = callable ? 'POST' : 'GET';
  try {
    // T2e3c: a limit on the WHOLE request including the body (smoke-args.mjs); an opaque redirect arrives as status 0.
    const res = await fetchWithTimeout(url, { method, redirect: 'manual',
      headers: { 'user-agent': SMOKE_USER_AGENT, ...(callable ? { 'content-type': 'application/json' } : {}) },
      ...(callable ? { body: '{"data":{}}' } : {}) }, { fetchImpl });
    if (isRedirect(res)) return { name, ok: false, reason: `${method} ${url} -> redirect (${res.status}) refused, redirects are not followed` };
    const { body } = res;
    let good = res.status === expectStatus;
    if (good && kind === 'JSON') { try { JSON.parse(body); } catch { good = false; } }
    if (good && kind === 'HTML') good = /<html/i.test(body);
    if (good && kind === 'pong') { try { good = JSON.parse(body).pong === true; } catch { good = false; } }
    if (good && callable) { try { good = JSON.parse(body).error?.status === 'UNAUTHENTICATED'; } catch { good = false; } }
    return { name, ok: good, reason: `${method} ${url} -> ${res.status}${good ? '' : ` (expected ${expectStatus}${kind ? ` + ${kind}` : ''})`}` };
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return { name, ok: false, reason: `${url} failed: ${timedOut ? `timeout after ${smokeFetchTimeoutMs / 1000} s` : err.message}` };
  }
}

/**
 * The ACTIVE check (upstream smoke step 1): every expected function is ACTIVE in production; without `only` the live list also has no function
 * beyond the exports. A PURE function over the injected `states` (Map name -> state).
 * @returns `string[]` - reasons; empty = all good
 */
export function activeVerdict({ expected, states, only = false }) {
  const bad = [];
  for (const n of [...expected].sort()) {
    const st = states.get(n);
    if (st === undefined) bad.push(`${n}: not found in production`);
    else if (st !== 'ACTIVE') bad.push(`${n}: state ${st}, expected ACTIVE`);
  }
  if (!only) for (const n of [...states.keys()].sort()) if (!expected.has(n)) bad.push(`${n}: live but not exported by any codebase`);
  return bad;
}

/** Convert the adapter's HttpCheck objects back to the `[name, url, expectStatus, kind]` rows. */
export const rowOf = (c) => [c.name, c.url, c.expectStatus, c.kind];

/**
 * @param checks          result of adapter.httpChecks - an array; its `unchecked` property is read EXPLICITLY (JSON.stringify drops it)
 * @param flags           `{ only, dryRun, noHttp, httpOnly, allowUnchecked, allowNoncritical }`
 * @param fetchImpl       injected fetch
 * @param gcp             `{ states: Map name -> state, exported: Set, invoker?: { mode: 'report'|'block', result } }` read by the caller (lib/gcp-live.mjs);
 *                        without it the modes that promise the ACTIVE check (default, --no-http) are refused instead of passing without it
 * @param criticalNames   Set of critical function names from the registry, or null (unreadable = all count as critical, fail closed)
 * @param exempt          `{ function: reason }` critical functions without a check on purpose (loadCriticalExemptions)
 * @returns `{ code, out: string[], err: string[] }` - exit code and the lines for stdout / stderr
 */
export async function runSmoke({ checks, flags = {}, fetchImpl, gcp = null, criticalNames = null, exempt = {} }) {
  const { only = null, dryRun = false, noHttp = false, httpOnly = false, allowUnchecked = false, allowNoncritical = false } = flags;
  const out = []; const err = [];
  if (noHttp && httpOnly) return { code: 2, out, err: ['--no-http and --http-only exclude each other'] };
  // The modes without --http-only promise the ACTIVE check of the functions in GCP; without injected GCP data they would turn green on HTTP alone
  // (or on nothing) - refuse them instead of passing without the check they promise.
  const needsGcp = !dryRun && !httpOnly;
  if (needsGcp && !gcp?.states) return { code: 2, out, err: ['smoke: the default mode and --no-http check ACTIVE in GCP, but no GCP state was provided (GCP_ACCESS_TOKEN) - use --http-only or --dry-run, nothing done'] };
  if (!Array.isArray(checks?.unchecked)) return { code: 1, out, err: ['smoke: the checks carry no "unchecked" list - refusing to guess (fail closed)'] };
  const unchecked = noHttp ? [] : checks.unchecked;
  const rows = noHttp ? [] : checks.map(rowOf);

  // Upstream R1 + #993: a function without an HTTP check must not pass "green" - for batch only a critical one without an exemption is an error.
  const blocking = blockingUnchecked({ unchecked, allowUnchecked, allowNoncritical, criticalNames, exempt });
  if (unchecked.length) {
    const msg = `no HTTP check in files.publicEndpoints for: ${unchecked.join(', ')} - add a record (once the function is known to change nothing on a request without a token), or do not deploy it this way`;
    if (httpOnly && !dryRun && blocking.length) {
      err.push(`smoke --http-only: no HTTP check for ${blocking.join(', ')} (critical) - add a record to files.publicEndpoints, or a reason to criticalWithoutHttpCheck`);
      return { code: 1, out, err };
    }
    if (allowNoncritical && !allowUnchecked) out.push(`smoke --http-only: no HTTP check (covered by ACTIVE) - ${unchecked.length} functions: ${unchecked.join(', ')}`);
    else err.push(`warning: ${msg}`);
  }
  if (httpOnly && !dryRun && !rows.length) {
    // Upstream T8-3: with allowUnchecked (fast) / allowNoncritical (batch) an empty selection is a success with a note (ACTIVE is verified by the
    // default / --no-http run of this smoke); without them or without `only` it is an error - a green smoke without a single check proves nothing.
    if (only && (allowUnchecked || allowNoncritical) && unchecked.length) {
      out.push(`smoke --http-only: no HTTP check, ACTIVE verified by the deployer (${unchecked.length} functions: ${[...unchecked].join(', ')})`);
      return { code: 0, out, err };
    }
    err.push('smoke --http-only: no HTTP check to run (empty selection)');
    return { code: 1, out, err };
  }
  if (dryRun) {
    out.push(`(dry-run) 1) ${httpOnly ? 'SKIPPED (--http-only)' : 'function list from GCP'}: ACTIVE ${only ? `for ${[...only].join(', ')}` : 'for every export, none extra'}`);
    out.push(`(dry-run) 2) HTTP (${rows.length}; callable = POST {data:{}} without a token):`);
    for (const [fn, url, code, kind] of rows) out.push(`   ${fn.padEnd(24)} ${url} -> ${code}${kind ? ` + ${kind}` : ''}`);
    out.push(`(dry-run) 3) ${httpOnly ? 'SKIPPED (--http-only)' : 'invoker (INVOKER-1): roles/run.invoker of the caller of event / schedule functions'}`);
    return { code: 0, out, err };
  }
  let failed = 0;
  if (needsGcp) {
    const bad = activeVerdict({ expected: only ?? gcp.exported ?? new Set(), states: gcp.states, only: Boolean(only) });
    if (bad.length) { for (const b of bad) { failed++; err.push(`  FAIL ${b}`); } } else out.push(`  ok ACTIVE: ${only ? [...only].length : (gcp.exported ?? new Set()).size} functions`);
    // INVOKER-1 (#952): ACTIVE does not mean a trigger can call the function. Fail closed: an IAM read error is an error (checkInvokers). Mode report (the
    // default) lists the problems without failing; block fails the smoke.
    const inv = gcp.invoker;
    if (inv) {
      const mode = inv.mode === 'block' ? 'block' : 'report';
      if (!inv.result.results.length) out.push('  info invoker: no event / schedule function in this run');
      for (const r of inv.result.results) {
        if (r.ok) out.push(`  ok ${r.name}: ${r.detail}`);
        else if (mode === 'block') { failed++; err.push(`  FAIL ${r.name}: ${r.detail}`); } else err.push(`  warning ${r.name}: ${r.detail} (invoker mode report, the smoke does not fail)`);
        for (const cmd of r.fix ?? []) err.push(`     cloud shell: ${cmd}`);
      }
      const msg = mode === 'report' ? reportMessage(inv.result.results.filter((r) => !r.ok)) : null;
      if (msg) err.push(msg.text);
    }
  }
  for (const row of rows) {
    const r = await runCheck(row, fetchImpl);
    if (r.ok) out.push(`  ok ${r.name}: ${r.reason}`); else { failed++; err.push(`  FAIL ${r.name}: ${r.reason}`); }
  }
  if (failed) { err.push(`smoke: ${failed} failures`); return { code: 1, out, err }; }
  out.push('smoke: all good');
  return { code: 0, out, err };
}
