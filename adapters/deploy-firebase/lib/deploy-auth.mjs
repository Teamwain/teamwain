// Ported from <upstream> scripts/deploy/lib/deploy-auth.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// POUCENI(#1645) upstream: the "Failed to authenticate" message on a server is NOT a token expiry - the OIDC -> token exchange
// failed before "Deploying to"; do not lengthen `access_token_lifetime`, the probe + retry of this file handle it.
// Authentication of deploy steps - PURE functions (the token exchange is injected as `getToken`, nothing here touches the network).
//
// Why (upstream window 13 Oct 2026): every deploy command is a new process that builds its token again from the credentials file
// (external_account: OIDC token -> STS -> service account impersonation). One step lost that exchange and failed on "Failed to
// authenticate" BEFORE "Deploying to", so nothing was deployed. Hence:
//   - probeAuth: before each step an own token exchange with the same file (with retries); a failure names the KIND and stage, redacted.
//   - isPreDeployAuthFailure: a step may be repeated only when the CLI failed on authentication before it started to deploy.
//   - isPreDeployTransientFailure: the second class - a transient Google error "generating the service identity", which comes AFTER
//     "Deploying to" but before the CLI touched any function.
import { redact } from './redact.mjs';

const plain = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');   // ANSI colours off

/** Message of firebase-tools `requireAuth` when ADC returns no token. */
export const AUTH_FAILURE_RE = /Failed to authenticate, have you run firebase login\?/;
/** First line the deploy command prints after a successful login. Until it appears, nothing is being deployed. */
export const DEPLOY_STARTED_RE = /=== Deploying to '/;

/** May the step run again? Only authentication failed and the deploy had not started. */
export function isPreDeployAuthFailure(output) {
  const t = plain(output);
  return AUTH_FAILURE_RE.test(t) && !DEPLOY_STARTED_RE.test(t);
}

/** Message of firebase-tools when Google transiently does not issue a service identity (pubsub / eventarc). */
export const SERVICE_IDENTITY_FAILURE_RE = /Error generating the service identity for /;
/**
 * Lines the CLI prints once it touches a function (`updating Node.js 22 (2nd Gen) function X(...)`, `Successful update operation.`;
 * create / delete alike). Deliberately wider than "Node.js" (any runtime) - more matches means fewer repeats.
 */
export const FUNCTION_TOUCHED_RE = /\b(?:creating|updating|deleting)\b[^\n]*\bfunction\b|Successful (?:create|update|delete) operation/;

/** May the step run again? A transient service-identity error and the CLI has not touched any function yet (never after - partial deploy). */
export function isPreDeployTransientFailure(output) {
  const t = plain(output);
  return SERVICE_IDENTITY_FAILURE_RE.test(t) && !FUNCTION_TOUCHED_RE.test(t);
}

/** Transient network error to a Google API (only a *.googleapis.com host, not any URL). */
export const GOOGLE_API_TRANSIENT_RE = /Failed to make request to https:\/\/[a-z0-9.-]+\.googleapis\.com\//;

/** May the step run again? A transient Google network error and the CLI has not touched any function yet. */
export function isPreDeployNetworkFailure(output) {
  const t = plain(output);
  // POUCENI(#1279) upstream: window 13 Nov 2026, step 4/4: "Failed to make request to https://cloudresourcemanager.googleapis.com/..." after
  // "Deploying to", before the first function. Repeat only without FUNCTION_TOUCHED_RE (like #745) - never after a function was touched.
  return GOOGLE_API_TRANSIENT_RE.test(t) && !FUNCTION_TOUCHED_RE.test(t);
}

/** May the step run again (the classes: login before the deploy, transient service-identity / network error before a function was touched)? */
export function isRetryableBeforeDeploy(output) {
  return isPreDeployAuthFailure(output) || isPreDeployTransientFailure(output) || isPreDeployNetworkFailure(output);
}

/** Stage of the token exchange by the address where the error arose (gaxios puts it in `config.url`). */
export function authStage(err) {
  const url = err?.config?.url ?? err?.response?.config?.url ?? '';
  let host = '';
  try { host = url ? new URL(String(url)).hostname : ''; } catch { host = ''; }
  if (/(^|\.)sts\.googleapis\.com$/.test(host)) return 'STS (OIDC -> federated token exchange)';
  if (/(^|\.)iamcredentials\.googleapis\.com$/.test(host)) return 'service account impersonation (iamcredentials)';
  if (/githubusercontent\.com$|github\.com$|actions\./.test(host)) return 'GitHub OIDC token';
  if (host) return `other address (${host})`;
  return 'undetermined (no address - timeout or an error before the request)';
}

/** One-line redacted description of an error: stage, HTTP status / code, message. Never a token or a query. */
export function describeAuthError(err) {
  const status = err?.response?.status ?? err?.status;
  const code = err?.code && typeof err.code === 'string' ? err.code : '';
  const msg = redact(String(err?.message ?? err).split('\n')[0]); // redact first, truncate after (a cut would split a secret)
  const parts = [`stage: ${authStage(err)}`];
  if (status) parts.push(`HTTP ${status}`);
  if (code) parts.push(code);
  parts.push(msg.length > 300 ? `${msg.slice(0, 300)}…` : msg);
  return redact(parts.join(' · ')); // the cut must not create a new finding
}

/** A promise with a time limit (the exchange must not hang for the whole window). */
export function withTimeout(promise, ms, label = 'token exchange') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(`${label}: timeout after ${Math.round(ms / 1000)} s`), { code: 'ETIMEDOUT' })), ms); }),
  ]).finally(() => clearTimeout(t));
}

/**
 * Obtain an access token (a fresh client per attempt, no cache) and return the result with log lines.
 * @param opts.getToken  async () => token (string)
 * @param opts.sleep     async (ms) => void - injected, so tests do not wait
 * @returns {{ ok: boolean, attempts: number, lines: string[] }}
 */
export async function probeAuth({ getToken, label = '', attempts = 3, pauseMs = 20_000, timeoutMs = 60_000, sleep, now = Date.now }) {
  const lines = [];
  const tag = label ? ` (${label})` : '';
  for (let n = 1; n <= attempts; n++) {
    const t0 = now();
    try {
      const token = await withTimeout(Promise.resolve().then(getToken), timeoutMs);
      if (!token) throw new Error('ADC returned no token');
      lines.push(`Login OK${tag}: attempt ${n}/${attempts}, ${now() - t0} ms.`);
      return { ok: true, attempts: n, lines };
    } catch (err) {
      lines.push(`Login failed${tag}: attempt ${n}/${attempts}, ${now() - t0} ms - ${describeAuthError(err)}`);
      if (n < attempts) await sleep(pauseMs);
    }
  }
  return { ok: false, attempts, lines };
}
