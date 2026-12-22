// T4g (#171): READ-ONLY POST for the few Google Cloud APIs that can only be READ with a POST (`:getIamPolicy`, Cloud Logging `entries:list`, Firestore `:runQuery` /
// `:runAggregationQuery`). Nothing here changes anything in the cloud: the URL must match an allowlist of read endpoints, otherwise the call is REFUSED before any network.
// `:setIamPolicy`, `:testIamPermissions`-style writes, `:patch`, `:delete` etc. cannot pass by construction (STOP condition of #171: the factory never changes IAM or production).
// The client is injected (`fetchImpl`), the token comes from the caller; the answer text is redacted like in gcp-live.mjs.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { REST_TIMEOUT_MS } from './gcp-live.mjs';

/** The only POST endpoints that read. Each pattern is anchored; the host is fixed, the path may not contain `..` or a second `:`-method. */
export const READ_POST_ALLOWED = Object.freeze([
  /^https:\/\/cloudresourcemanager\.googleapis\.com\/v1\/projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]:getIamPolicy$/,
  /^https:\/\/iam\.googleapis\.com\/v1\/projects\/-\/serviceAccounts\/[A-Za-z0-9._%@-]{1,200}:getIamPolicy$/,
  /^https:\/\/logging\.googleapis\.com\/v2\/entries:list$/,
  /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/databases\/\(default\)\/documents:(?:runQuery|runAggregationQuery)$/,
]);

export const isReadPostUrl = (url) => typeof url === 'string' && READ_POST_ALLOWED.some((re) => re.test(url));

/** POST of a read call: refused unless the URL is allowlisted; no retry needed (a read), a timeout applies. */
export async function restReadPost(url, body, { token, fetchImpl, timeoutMs = REST_TIMEOUT_MS } = {}) {
  if (!isReadPostUrl(url)) throw new Error(`POST ${String(url).split('?')[0].slice(0, 120)} refused: not a read-only endpoint (this client only reads)`);
  if (!token) throw new Error('GCP access token is missing (the caller must provide one)');
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl was not injected (there is no default client: fail closed)');
  let res;
  let text;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) { throw new Error(`POST ${url} failed: ${e.name === 'TimeoutError' ? `timeout ${timeoutMs} ms` : redactSecrets(String(e.message)).replaceAll(token, '***')}`); }
  if (!res.ok) throw new Error(`POST ${url} -> ${res.status}: ${redactSecrets(String(text).slice(0, 300)).replaceAll(token, '***')}`);
  try { return JSON.parse(text || '{}'); } catch { throw new Error(`POST ${url}: the response is not JSON`); }
}
