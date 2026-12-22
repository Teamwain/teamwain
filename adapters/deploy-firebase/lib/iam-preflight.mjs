// Ported from <upstream> scripts/deploy/lib/iam-preflight.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the second half: asking the API and evaluating (what to ask: lib/iam-profiles.mjs).
// IAM-PREFLIGHT-1 upstream (#603): we ask the API what the CALLING account may really do:
//   POST iam.googleapis.com/v1/projects/-/serviceAccounts/<email>:testIamPermissions
//   POST cloudresourcemanager.googleapis.com/v1/projects/<project>:testIamPermissions
// Both only READ (nothing changes) and need no extra permission. They return the subset of the asked permissions the caller has.
// FAIL CLOSED: an API error, a missing token, an unknown function, an invalid answer = a failure, never "OK".
// LESSON (#603 upstream): the check may only read (POST ...:testIamPermissions); an API failure or a missing token is always a failure. The source scan in the test guards it.
// Generalised: the HTTP client is INJECTED (`fetchImpl`, never a global), the token comes from the caller; the printed commands name the role from the caller (default serviceAccountUser).
import { ACT_AS } from './iam-profiles.mjs';

export const DEFAULT_ACT_AS_ROLE = 'roles/iam.serviceAccountUser';

/** The granted permissions of an API answer (`{}` = none of the asked ones). Anything else than an object with / without the array = an error. */
export function grantedFrom(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid testIamPermissions answer');
  if (body.permissions === undefined) return [];
  if (!Array.isArray(body.permissions) || body.permissions.some((x) => typeof x !== 'string')) throw new Error('invalid testIamPermissions answer (permissions)');
  return body.permissions;
}

const missingOf = (asked, granted) => asked.filter((x) => !granted.includes(x));

/**
 * The evaluation without a network. `results` = { [resource]: { granted: string[] } | { error: string } }, the key is `project:<resource>` or `sa:<email>`.
 * @returns {{ ok: boolean, lines: string[], missing: string[], gaps: { resource: string, permission: string }[] }}
 */
export function evaluate(req, results) {
  const lines = []; const missing = []; const gaps = []; let failed = req.errors.length > 0;
  for (const e of req.errors) lines.push(`❌ ${e}`);
  const check = (key, label, asked, why) => {
    const r = results[key];
    if (!r || r.error) { failed = true; lines.push(`❌ ${label}: the check failed (${r?.error ?? 'no answer'}) - fail closed`); return; }
    const miss = missingOf(asked, r.granted);
    for (const m of miss) { failed = true; missing.push(`${label}: ${m}`); gaps.push({ resource: key, permission: m }); lines.push(`❌ missing ${m} on ${label}${why ? ` (${why})` : ''}`); }
  };
  check(`project:${req.project.resource}`, req.project.resource, req.project.permissions);
  for (const sa of req.serviceAccounts) check(`sa:${sa.email}`, sa.email, sa.permissions, sa.reasons.join(', '));
  if (!failed) lines.push(`✅ permissions: OK (${req.principal}, ${req.project.permissions.length} project permissions + actAs on ${req.serviceAccounts.length} accounts)`);
  if (req.note) lines.push(`ℹ️ ${req.note}`);
  return { ok: !failed, lines, missing, gaps };
}

/**
 * LESSON (#1084 upstream): a missing binding is reported BEFORE the deploy as one ready set of commands for the owner (instead of a 403 in the middle and a hunt in a cloud shell).
 * The commands are only PRINTED - nothing here or in a workflow runs them. actAs = `actAsRole` on the ACCOUNT (never on the project), and only for `req.commandAccounts` (#1087);
 * the compute account, the App Engine account, accounts with wide rights and a missing project permission get only a comment "the owner decides" (never editor / owner).
 */
export function fixCommands(req, gaps, project, { actAsRole = DEFAULT_ACT_AS_ROLE } = {}) {
  const member = `serviceAccount:${req.principal}@${project}.iam.gserviceaccount.com`;
  const out = [];
  for (const g of gaps ?? []) {
    const email = g.resource.startsWith('sa:') ? g.resource.slice(3) : null;
    if (email && g.permission === ACT_AS && (req.commandAccounts ?? []).includes(email)) {
      // text only (an array joined into a string): the module runs nothing and the source scan in the test guards it
      const line = ['gcloud', 'iam', 'service-accounts', 'add-iam-policy-binding', email, `--project=${project}`, `--member=${member}`, `--role=${actAsRole}`].join(' ');
      if (!out.includes(line)) out.push(line);
    } else if (email && g.permission === ACT_AS) out.push(`# missing ${ACT_AS} on ${email} for ${req.principal} - wide rights, the owner decides (no ready command)`);
    else out.push(`# missing ${g.permission} on ${email ?? g.resource.replace(/^project:/, '')} for ${req.principal} - the owner picks the role (never editor / owner)`);
  }
  return out;
}

/** Errors a retry may save: network / timeout, 429 and 5xx. Other 4xx (403, 400) are final. */
const retryable = (err) => err?.retry === true;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One query. Always a POST to `:testIamPermissions` - nothing else is called. Every request has a time limit; a network error, 429 and 5xx are retried, other errors are not.
 * After the attempts an exception -> fail closed. `fetchImpl` is REQUIRED (injected).
 */
export async function testPermissions({ fetchImpl, token, url, permissions, attempts = 3, timeoutMs = 15_000, pauseMs = 2_000, sleep = defaultSleep }) {
  if (typeof fetchImpl !== 'function') throw new Error('no HTTP client was injected');
  let last;
  for (let n = 1; n <= attempts; n++) {
    try {
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ permissions }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw Object.assign(new Error(err?.name === 'TimeoutError' ? `timeout after ${timeoutMs} ms` : 'network error'), { retry: true });
      }
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { retry: res.status === 429 || res.status >= 500 });
      return grantedFrom(await res.json());
    } catch (err) {
      last = err;
      if (!retryable(err) || n === attempts) break;
      await sleep(pauseMs * n);
    }
  }
  throw last;
}

export const projectUrl = (project) => `https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions`;
export const saUrl = (email) => `https://iam.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(email)}:testIamPermissions`;

/** Runs all queries. No token or an API error -> ok: false. The token and the body of an answer are never printed. */
export async function runPreflight({ req, token, fetchImpl, sleep }) {
  if (req.errors.length) return evaluate(req, {});
  if (!token) return { ok: false, lines: ['❌ the access token is missing - fail closed'], missing: [], gaps: [] };
  const results = {};
  const ask = async (key, url, permissions) => {
    try { results[key] = { granted: await testPermissions({ fetchImpl, token, url, permissions, sleep }) }; }
    catch (err) { results[key] = { error: String(err?.message ?? err).split('\n')[0].slice(0, 120) }; }
  };
  await ask(`project:${req.project.resource}`, projectUrl(req.project.resource.replace('projects/', '')), req.project.permissions);
  for (const sa of req.serviceAccounts) await ask(`sa:${sa.email}`, saUrl(sa.email), sa.permissions);
  return evaluate(req, results);
}
