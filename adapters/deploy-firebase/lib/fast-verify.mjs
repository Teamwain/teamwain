// Ported from <upstream> scripts/deploy/lib/fast-verify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Verification after one fast-deploy step: pure checks + the Cloud Logging read over an INJECTED client.
//   - state ACTIVE and the runtime account of the function == the account of the map (`files.runtimeSa`)
//   - no ERROR / PERMISSION_DENIED in the log since the group started, for the functions of the step
//   - the traffic goes to the newest revision (`latestTrafficVerdict`)
// Read only. Without the `logging.viewer` right the log check is "cannot verify" - not a deploy error, but not verified either.
import { redactSecrets } from '#core/adapters/redact.mjs';
import { assertProject, assertTarget, assertResourceName } from './gcp-live.mjs';
import { restoreCommand, servingRevision } from './rollback.mjs';

/** The Cloud Run service of a gen2 function = the function name in lower case. */
export const serviceName = (fn) => String(assertResourceName(fn, 'function name')).toLowerCase();

/** `[{ fn, msg }]` - functions of the step that are not ACTIVE or run under another account than the map says. */
export function verifyAccounts({ names, details, expected }) {
  const errors = [];
  for (const n of names) {
    const d = details.get(n);
    if (!d) { errors.push({ fn: n, msg: 'does not exist in production' }); continue; }
    if (d.state !== 'ACTIVE') errors.push({ fn: n, msg: `state ${d.state}, expected ACTIVE` });
    const want = expected[n];
    if (want && d.serviceAccount !== want) errors.push({ fn: n, msg: `runs under '${d.serviceAccount || '(default compute)'}', expected '${want}'` });
  }
  return errors;
}

/** Cloud Logging filter: ERROR+ or PERMISSION_DENIED of the function services since `sinceIso`. */
export function buildLogFilter(names, sinceIso) {
  if (Number.isNaN(Date.parse(sinceIso)) || /["\\\n]/.test(String(sinceIso))) throw new Error('sinceIso is not a valid timestamp');
  const svc = names.map((n) => `"${serviceName(n)}"`).join(' OR ');
  return [
    'resource.type="cloud_run_revision"',
    `resource.labels.service_name=(${svc})`,
    '(severity>=ERROR OR textPayload:"PERMISSION_DENIED" OR jsonPayload.message:"PERMISSION_DENIED")',
    `timestamp>="${sinceIso}"`,
  ].join(' AND ');
}

/** Summary of log entries: count, PERMISSION_DENIED count and short samples (no data, at most 160 chars, redacted). */
export function summarizeLogEntries(entries, { sample = 5 } = {}) {
  const text = (e) => redactSecrets(String(e.textPayload ?? e.jsonPayload?.message ?? e.protoPayload?.status?.message ?? '').replace(/\s+/g, ' ').slice(0, 160));
  const denied = entries.filter((e) => /PERMISSION_DENIED/.test(JSON.stringify(e).slice(0, 4000))).length;
  return {
    total: entries.length, denied,
    sample: entries.slice(0, sample).map((e) => `${e.resource?.labels?.service_name ?? '?'} ${e.severity ?? ''} ${text(e)}`.trim()),
  };
}

/**
 * Reads the error entries of a step. `{ unavailable: true }` on 403 (no logging.viewer) - the caller reports it as NOT verified.
 * HTTP 429 (the "read requests per minute" quota) is retried with a growing delay: the log check must neither fail the whole deploy nor be skipped silently.
 * @param token       bearer token (required)
 * @param project     project id (required)
 * @param fetchImpl   the client (required, injected by the caller)
 * @param sleepImpl   injectable for tests
 */
export async function queryErrorLogs({ names, sinceIso, project, token, fetchImpl, pageSize = 200, retries = 8, retryDelayMs = 20_000,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  assertProject(project);
  if (!token) throw new Error('GCP access token is missing (the caller must provide one)');
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl was not injected (there is no default client: fail closed)');
  const body = JSON.stringify({ resourceNames: [`projects/${project}`], filter: buildLogFilter(names, sinceIso), orderBy: 'timestamp desc', pageSize });
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetchImpl('https://logging.googleapis.com/v2/entries:list', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(30_000),
    });
    if (res.status !== 429 || attempt >= retries) break;
    await sleepImpl(retryDelayMs * (attempt + 1));
  }
  if (res.status === 403) return { unavailable: true, total: 0, denied: 0, sample: [] };
  if (!res.ok) throw new Error(`entries:list -> ${res.status}: ${redactSecrets((await res.text()).slice(0, 200)).replaceAll(token, '***')}`);
  const answer = await res.json();
  return { unavailable: false, ...summarizeLogEntries(answer.entries ?? []) };
}

/**
 * Rollback of a fast step = the traffic back to the revisions of the snapshot taken before the group (the `rollback-run` CLI over lib/rollback.mjs).
 * Runs nothing. POUCENI(#1991) of upstream: it never switches a service to the default compute account; without a snapshot only `--dry-run`
 * (otherwise it would also "roll back" functions that were never deployed).
 * @param script path of the rollback CLI (required: the CLI belongs to the project / to a later step, not to this library)
 */
export function rollbackRunArgs({ names, snapshotFile = null, script } = {}) {
  if (!script || typeof script !== 'string') throw new Error('rollbackRunArgs: the path of the rollback CLI (`script`) is required');
  return ['node', script, '--only', names.join(','), ...(snapshotFile ? ['--snapshot', snapshotFile] : ['--dry-run'])];
}

/**
 * After a deploy 100 % of the traffic must go to the NEWEST revision. After a rollback the traffic is PINNED (type REVISION) to the old one and the
 * new revision of a later deploy gets nothing - state ACTIVE and the HTTP smoke are green anyway. A PURE function.
 * @returns `{ ok: true|false|null, reason, fix? }` - null = not a v2 function (nothing to check); `fix` = the `--to-latest` command
 */
export function latestTrafficVerdict({ name, fn, service, project, region }) {
  if (!fn || fn.environment === 'GEN_1' || !fn.serviceConfig?.service) return { ok: null, reason: `${name}: no 2nd generation function found (missing / gen1) - traffic is not checked` };
  assertTarget(project, region);
  const latest = String(service?.latestReadyRevision ?? '').split('/').pop();
  const serving = servingRevision(service ?? {});
  const fix = restoreCommand({ service: fn.serviceConfig.service, project, region });
  if (!latest || serving !== latest) {
    return { ok: false, fix, reason: `${name}: ${serving ? `the traffic is pinned to ${serving}` : 'the traffic is not 100 % on one revision'}, the newest revision ${latest || '?'} gets none` };
  }
  const pinned = (service.traffic ?? []).some((t) => t.type === 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION');
  return { ok: true, reason: `${name}: 100 % of the traffic on the newest revision ${latest}${pinned ? ' (pinned - the next deploy gets no traffic, release it with --to-latest)' : ''}`, ...(pinned ? { fix } : {}) };
}
