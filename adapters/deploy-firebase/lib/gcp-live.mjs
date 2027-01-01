// Ported from <upstream> scripts/deploy/lib/gcp-live.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Read-only view of the LIVE GCP state (functions, secret NAMES, Cloud Run revisions, Scheduler jobs) over REST.
//
// No network lives in this file: every call goes through an INJECTED client (`getJson` / `postJson` / `patchJson`, or `fetchImpl` + `token`
// of `restGetJson`). There is no default `fetch`, no ADC token lookup and no `gcloud` fallback (upstream had both; see
// docs/rozhodnuti/T2e3c-gcp.md) - the caller (a CLI) passes the real `fetch` and a token, so a missing client or token is an ERROR, never a
// silent empty result. Project and region come from the caller (`gcpTarget(ctx)` reads them from the adapter config), not from constants.
//
// Only NAMES and states are read - never env values, secret values or secret versions of keys beyond the version NUMBER pinned by a function.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { OPTIONS_KEY, PROJECT_ID_RE, REGION_RE } from './options.mjs';

export const REST_TIMEOUT_MS = 30_000;
export const REST_RETRIES = 3;
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const base = (name) => String(name).split('/').pop();
const CF = 'https://cloudfunctions.googleapis.com';

/**
 * Project id and region of the live target from `adapterOptions.deploy-firebase` (BOTH must be written in the config - a default region
 * would silently read another region). Fail closed: no config / no value / invalid value = error.
 */
export function gcpTarget(ctx = {}) {
  const raw = ctx.config?.adapterOptions?.[OPTIONS_KEY];
  if (!raw) throw new Error(`adapterOptions.${OPTIONS_KEY} is missing: the live GCP target (projectId, region) is unknown`);
  const { projectId: project, region } = raw;
  if (typeof project !== 'string' || !PROJECT_ID_RE.test(project)) throw new Error(`adapterOptions.${OPTIONS_KEY}.projectId is missing or not a project id`);
  if (typeof region !== 'string' || !REGION_RE.test(region)) throw new Error(`adapterOptions.${OPTIONS_KEY}.region is missing or not a region`);
  return { project, region };
}

/** Project and region go into URLs: both must be valid (also for callers that did not use `gcpTarget`). */
export function assertProject(project) {
  if (typeof project !== 'string' || !PROJECT_ID_RE.test(project)) throw new Error('GCP project id is missing or invalid');
}
export function assertTarget(project, region) {
  assertProject(project);
  if (typeof region !== 'string' || !REGION_RE.test(region)) throw new Error('GCP region is missing or invalid');
}

/** A function / service / job name that goes into a URL path. */
export function assertResourceName(name, what = 'name') {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(name)) throw new Error(`${what} "${String(name).slice(0, 40)}" is not a valid resource name`);
  return name;
}

const needFn = (fn, what) => { if (typeof fn !== 'function') throw new Error(`${what} was not injected (there is no default client: fail closed)`); return fn; };

/** Error text from an API body: cut, then redacted (a token must never reach a log). */
const safeText = (text, token) => redactSecrets(String(text).slice(0, 300)).replaceAll(token, '***');

/**
 * GET JSON with a token, a timeout and retries (429/5xx and network errors; any other 4xx fails at once).
 * The message carries the status and the API text (redacted), never the token or the query string.
 * @param opts.token     bearer token (required)
 * @param opts.fetchImpl the client (required, the caller injects the real one)
 * @param opts.sleep     injectable for tests (waits between attempts: 1 s, 2 s, 4 s)
 */
export async function restGetJson(url, { token, fetchImpl, sleep = sleepMs, retries = REST_RETRIES, timeoutMs = REST_TIMEOUT_MS } = {}) {
  if (!token) throw new Error('GCP access token is missing (the caller must provide one)');
  const doFetch = needFn(fetchImpl, 'fetchImpl');
  const where = url.split('?')[0];
  let lastMsg = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    let res;
    let text;
    try {
      res = await doFetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      text = await res.text();
    } catch (e) {
      lastMsg = `GET ${where} failed: ${e.name === 'TimeoutError' ? `timeout ${timeoutMs} ms` : safeText(e.message, token)}`;
      continue;
    }
    if (res.ok) {
      try { return JSON.parse(text); } catch { throw new Error(`GET ${where}: the response is not JSON`); }
    }
    lastMsg = `GET ${where} -> ${res.status}: ${safeText(text, token)}`;
    if (!RETRY_STATUS.has(res.status)) throw new Error(lastMsg);
  }
  throw new Error(`${lastMsg} (after ${retries + 1} attempts)`);
}

/** One write call (PATCH, or an empty-body POST) with no retries - a retry of a write could apply it twice. */
async function restWrite(method, url, body, { token, fetchImpl, timeoutMs = REST_TIMEOUT_MS } = {}) {
  if (!token) throw new Error('GCP access token is missing (the caller must provide one)');
  const doFetch = needFn(fetchImpl, 'fetchImpl');
  const where = url.split('?')[0];
  let res;
  let text;
  try {
    res = await doFetch(url, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) { throw new Error(`${method} ${where} failed: ${e.name === 'TimeoutError' ? `timeout ${timeoutMs} ms` : safeText(e.message, token)}`); }
  if (!res.ok) throw new Error(`${method} ${where} -> ${res.status}: ${safeText(text, token)}`);
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

/** PATCH of a v2 function (body + mask in the URL); the answer is a long-running operation (`name`, `done`). */
export const restPatchJson = (url, body, opts) => restWrite('PATCH', url, body, opts);

/** Empty-body POST (only `:pause` / `:resume` of Cloud Scheduler jobs - idempotent, so no retries). */
export const restPostJson = (url, opts) => restWrite('POST', url, {}, opts);

/**
 * Paged list: `pick(page)` returns the items, `nextPageToken` is followed.
 * `unreachable[]` (both APIs list locations they could not read) is an ERROR: an incomplete list would silently look like "the function
 * does not exist".
 */
async function paged(url, getJson, pick) {
  needFn(getJson, 'getJson');
  const out = [];
  let tok = '';
  do {
    const page = await getJson(tok ? `${url}${url.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(tok)}` : url);
    if (!page || typeof page !== 'object') throw new Error(`${url.split('?')[0]}: empty or invalid API answer`);
    if (page.unreachable?.length) throw new Error(`${url.split('?')[0]}: the API reports unreachable locations (${page.unreachable.join(', ')}) - the list would be incomplete`);
    out.push(...pick(page));
    tok = page.nextPageToken ?? '';
  } while (tok);
  return out;
}

const fnsUrl = (project, region, v) => `${CF}/${v}/projects/${project}/locations/${region}/functions?pageSize=200`;

/**
 * `Map name -> state` of the functions in the region (v1 AND v2: a gen1 function would be missing from v2); v2 wins on a name clash, but only
 * with a KNOWN state (an empty v2 `state` of a gen1 item must not hide a valid ACTIVE from v1).
 * @param getJson injected (`url -> object`)
 */
export async function listFunctionStates({ project, region, getJson } = {}) {
  assertTarget(project, region);
  const v1 = await paged(fnsUrl(project, region, 'v1'), getJson, (p) => (p.functions ?? []).map((f) => [base(f.name), f.status]));
  const v2 = await paged(fnsUrl(project, region, 'v2'), getJson, (p) => (p.functions ?? []).map((f) => [base(f.name), f.state]));
  return new Map([...v1, ...v2.filter(([, state]) => state)]);
}

/** `Set` of secret NAMES in Secret Manager (no values, no versions). */
export async function listSecretNames({ project, getJson } = {}) {
  assertProject(project);
  const names = await paged(`https://secretmanager.googleapis.com/v1/projects/${project}/secrets?pageSize=250`, getJson, (p) => (p.secrets ?? []).map((s) => base(s.name)));
  return new Set(names);
}

/** E-mail from a full account name (`projects/p/serviceAccounts/e@...`) or from an e-mail already; empty -> ''. */
export const saEmail = (x) => String(x ?? '').split('/').pop();

/**
 * Normalised state of one v2 function. Env VALUES are never read - only the key names. Secret versions are numbers, not values.
 * @returns {{ state: string, serviceAccount: string, buildServiceAccount: string, secrets: Array<{ key: string, version: string }>, envKeys: string[] }}
 */
export function functionDetail(f) {
  const sc = f.serviceConfig ?? {};
  return {
    state: f.state ?? '',
    serviceAccount: saEmail(sc.serviceAccountEmail),
    buildServiceAccount: saEmail(f.buildConfig?.serviceAccount),
    secrets: (sc.secretEnvironmentVariables ?? []).map((s) => ({ key: s.key ?? '', version: String(s.version ?? '') })),
    envKeys: Object.keys(sc.environmentVariables ?? {}).sort(),
  };
}

/** `Map name -> functionDetail` of the v2 functions in the region (state, runtime and build account, secret keys + versions, env key names). */
export async function listFunctionDetails({ project, region, getJson } = {}) {
  assertTarget(project, region);
  const rows = await paged(fnsUrl(project, region, 'v2'), getJson, (p) => (p.functions ?? []).map((f) => [base(f.name), functionDetail(f)]));
  return new Map(rows);
}

/** One v2 function as `functionDetail`. A missing function is an error (not an empty detail). */
export async function getFunctionDetail(name, { project, region, getJson } = {}) {
  assertTarget(project, region);
  assertResourceName(name, 'function name');
  return functionDetail(await needFn(getJson, 'getJson')(`${CF}/v2/projects/${project}/locations/${region}/functions/${name}`));
}

/** Cloud Run services (REST v2 shape) as `{ id, latestReady, traffic: [{ revision, percent, latest }] }`. */
export function normalizeRunServices(items) {
  return (items ?? []).map((s) => {
    const entries = s.trafficStatuses ?? s.traffic ?? [];
    return { id: base(s.name ?? ''), latestReady: base(s.latestReadyRevision ?? ''),
      traffic: entries.map((t) => ({ revision: base(t.revision ?? ''), percent: Number(t.percent ?? 0), latest: t.type === 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST' })) };
  });
}

/**
 * `Map name -> { revision, percent }` from functions `[{ name, service }]` and Cloud Run services: `revision` = the last ready revision of the
 * service, `percent` = the traffic on it (sum of the entries that point at it or are "latest"). A function without a service = `{ revision: null, percent: 0 }`.
 */
export function buildRevisionMap(functions, services) {
  const byId = new Map(services.map((s) => [s.id, s]));
  return new Map(functions.map(({ name, service }) => {
    const svc = byId.get(service) ?? byId.get(String(name).toLowerCase());
    if (!svc || !svc.latestReady) return [name, { revision: null, percent: 0 }];
    const percent = svc.traffic.filter((t) => t.latest || t.revision === svc.latestReady).reduce((a, t) => a + t.percent, 0);
    return [name, { revision: svc.latestReady, percent }];
  }));
}

/** `Map name -> { revision, percent }` of the v2 functions (smoke: "is it the NEW revision and does it get 100 % of the traffic?"). Read only. */
export async function listFunctionRevisions({ project, region, getJson } = {}) {
  assertTarget(project, region);
  const fns = await paged(fnsUrl(project, region, 'v2'), getJson, (p) => (p.functions ?? []).map((f) => ({ name: base(f.name), service: base(f.serviceConfig?.service ?? '') })));
  const svcs = await paged(`https://run.googleapis.com/v2/projects/${project}/locations/${region}/services?pageSize=200`, getJson, (p) => p.services ?? []);
  return buildRevisionMap(fns, normalizeRunServices(svcs));
}

/** Cloud Scheduler jobs of the region (raw objects: name, state, schedule, timeZone, *Target), paged. */
export function listSchedulerJobs({ project, region, getJson } = {}) {
  assertTarget(project, region);
  return paged(`https://cloudscheduler.googleapis.com/v1/projects/${project}/locations/${region}/jobs?pageSize=500`, getJson, (p) => p.jobs ?? []);
}

/** Pause / resume a Cloud Scheduler job (`jobId` = the last part of the name). It CHANGES a job: only the scheduler guard calls it. */
export async function setSchedulerJobState(jobId, state, { project, region, postJson } = {}) {
  assertTarget(project, region);
  assertResourceName(jobId, 'scheduler job id');
  if (state !== 'ENABLED' && state !== 'PAUSED') throw new Error(`state ${state}: only ENABLED or PAUSED is allowed`);
  await needFn(postJson, 'postJson')(`https://cloudscheduler.googleapis.com/v1/projects/${project}/locations/${region}/jobs/${jobId}:${state === 'PAUSED' ? 'pause' : 'resume'}`);
}

/**
 * API for `invoker-check.mjs`: raw v2 functions (with `eventTrigger`, `labels`, `serviceConfig.service`), Scheduler jobs and the IAM policy of
 * a Cloud Run service (`run.services.getIamPolicy`). Read only.
 */
export function invokerApi({ project, region, getJson } = {}) {
  assertTarget(project, region);
  needFn(getJson, 'getJson');
  return {
    listFunctions: () => paged(fnsUrl(project, region, 'v2'), getJson, (p) => p.functions ?? []),
    listJobs: () => listSchedulerJobs({ project, region, getJson }),
    getServicePolicy: (service) => getJson(`https://run.googleapis.com/v2/projects/${project}/locations/${region}/services/${encodeURIComponent(assertResourceName(service, 'service name'))}:getIamPolicy`),
  };
}
