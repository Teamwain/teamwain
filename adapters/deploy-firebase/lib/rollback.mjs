// Ported from <upstream> scripts/deploy/lib/rollback.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Rollback of a v2 function by switching the Cloud Run TRAFFIC to the previous revision.
//
// A v2 function is a Cloud Run service; every deploy makes a new REVISION and sends it 100 % of the traffic. Rollback does NOT deploy old code:
// it moves the traffic back to the revision that served BEFORE the run (the snapshot taken before the deploy), or - without a snapshot - to the
// newest older Ready revision. Fast (seconds, no build) and reversible (the traffic can be moved forward the same way).
//
// What it cannot undo is a `refuse`, never a silent success: gen1 functions (no Cloud Run service), a NEW function (no older revision),
// an older revision that is not Ready. Partly undone (`warnings`): schedule / event functions get the code and the revision config back, NOT a
// changed schedule or trigger filter (those live outside the revision).
//
// The network is the injected `http({ method, url, body })` only (tests use a mock). Reads are GET; the only write is
// `PATCH ?updateMask=traffic` of the service. The token never appears in a message.

import { assertTarget } from './gcp-live.mjs';

export const RUN_ROOT = 'https://run.googleapis.com/v2';
export const CF_ROOT = 'https://cloudfunctions.googleapis.com/v2';

const base = (name) => String(name ?? '').split('/').pop();
const REVISION_RE = /^[a-z][a-z0-9-]{0,62}$/;
const FUNCTION_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/;
const SERVICE_PATH_RE = /^projects\/[a-z][a-z0-9-]{0,29}\/locations\/[a-z][a-z0-9-]{0,29}\/services\/[a-z][a-z0-9-]{0,62}$/;

/** Cloud Run service path from the API (`projects/p/locations/r/services/s`); anything else must not reach a URL. */
export function assertServicePath(service) {
  if (!SERVICE_PATH_RE.test(String(service))) throw new Error(`"${String(service).slice(0, 80)}" is not a Cloud Run service path`);
  return service;
}

/** The revision is Ready (Cloud Run v2: `conditions[]` with `type: 'Ready'` and `state: 'CONDITION_SUCCEEDED'`). */
export function isReady(rev) {
  return (rev.conditions ?? []).some((c) => c.type === 'Ready' && c.state === 'CONDITION_SUCCEEDED');
}

/** The revision that serves 100 % of the traffic now. Several revisions / none = null (a split traffic is not for automation). */
export function servingRevision(service) {
  const st = (service.trafficStatuses ?? []).filter((t) => (t.percent ?? 0) > 0);
  if (st.length === 1 && (st[0].percent ?? 0) === 100) return st[0].revision ? base(st[0].revision) : base(service.latestReadyRevision);
  return null;
}

const EVENT_TRIGGERS = ['schedule', 'firestore', 'pubsub', 'storage', 'event', 'taskQueue', 'blocking'];

/**
 * The rollback decision of one function - a PURE function.
 * @param name      function name
 * @param fn        Cloud Functions v2 GET answer (null = no v2 function / gen1)
 * @param service   Cloud Run v2 GET answer of the service
 * @param revisions revisions of the service (Cloud Run v2 `revisions.list`)
 * @param snapshot  the revision before the run (`{ revision }` of the snapshot), or null
 * @param trigger   trigger kind from the registry (callable, http, schedule, firestore, pubsub, ...)
 * @returns `{ action: 'switch'|'none'|'refuse', from?, to?, reason, warnings }`
 */
export function decideRollback({ name, fn, service, revisions = [], snapshot = null, trigger = null }) {
  const warnings = [];
  if (snapshot?.missing) {
    if (!fn) return { action: 'none', reason: `${name}: did not exist before the run and was not created - nothing to roll back`, warnings };
    return { action: 'refuse', reason: `${name}: a NEW function was created by the failed run - rollback does not delete it, a human decides (delete / fix forward)`, warnings };
  }
  if (snapshot?.split) return { action: 'refuse', reason: `${name}: the traffic was split before the run - manual action`, warnings };
  if (snapshot?.gen1) return { action: 'refuse', reason: `${name}: a 1st generation function - traffic rollback is impossible (revert + manual deploy)`, warnings };
  if (!fn || fn.environment === 'GEN_1' || !fn.serviceConfig?.service) {
    return { action: 'refuse', reason: `${name}: a 1st generation function or no Cloud Run service - traffic rollback is impossible (revert + manual deploy)`, warnings };
  }
  if (EVENT_TRIGGERS.includes(trigger)) {
    warnings.push(`${name}: trigger '${trigger}' - the code and the revision config come back, NOT a changed schedule / trigger filter (it lives outside the revision)`);
  }
  const from = servingRevision(service);
  if (!from) return { action: 'refuse', reason: `${name}: the traffic is not 100 % on one revision - manual action`, warnings };

  const byName = new Map(revisions.map((r) => [base(r.name), r]));
  let to = null;
  if (snapshot?.revision) {
    to = base(snapshot.revision);
    if (!REVISION_RE.test(to)) return { action: 'refuse', reason: `${name}: the snapshot revision name is not valid`, warnings };
    if (to === from) return { action: 'none', from, to, reason: `${name}: the traffic is already on the snapshot revision (${to}) - nothing deployed or already rolled back`, warnings };
    const rev = byName.get(to);
    if (!rev) return { action: 'refuse', reason: `${name}: the snapshot revision ${to} no longer exists`, warnings };
    if (!isReady(rev)) return { action: 'refuse', reason: `${name}: the snapshot revision ${to} is not Ready`, warnings };
  } else {
    const curTime = byName.get(from)?.createTime ?? null;
    const older = revisions
      .filter((r) => base(r.name) !== from && (!curTime || (r.createTime ?? '') < curTime))
      .sort((a, b) => String(b.createTime ?? '').localeCompare(String(a.createTime ?? '')));
    if (!older.length) return { action: 'refuse', reason: `${name}: no older revision (a NEW function?) - nowhere to go back`, warnings };
    const ready = older.find(isReady);
    if (!ready) return { action: 'refuse', reason: `${name}: no older revision is Ready`, warnings };
    to = base(ready.name);
    warnings.push(`${name}: no snapshot - going back to the newest older Ready revision ${to}`);
  }
  return { action: 'switch', from, to, reason: `${name}: traffic ${from} -> ${to}`, warnings };
}

// POUCENI(#1645) of upstream: the PATCH of a Cloud Run service carries ONLY `traffic` (`?updateMask=traffic`), never the whole object from a GET -
// otherwise Cloud Run reads it as a request for a NEW revision of the same name (409 ALREADY_EXISTS). A race is not guarded by `etag`;
// after the PATCH the traffic is read again (`rollbackOne`).
export const trafficPatchUrl = (service) => `${RUN_ROOT}/${assertServicePath(service)}?updateMask=traffic`;

export function trafficPatchBody(revision) {
  if (!REVISION_RE.test(String(revision))) throw new Error('revision name is not valid');
  return { traffic: [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision, percent: 100 }] };
}

/** `http({ method, url, body })` -> JSON object (an error is an exception with a `status`, never the token). These functions only build URLs. */
export async function getFunction({ http, project, region, name }) {
  assertTarget(project, region);
  if (!FUNCTION_NAME_RE.test(String(name))) throw new Error(`function name "${String(name).slice(0, 40)}" is not valid`);
  try {
    return await http({ method: 'GET', url: `${CF_ROOT}/projects/${project}/locations/${region}/functions/${name}` });
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export const getService = ({ http, service }) => http({ method: 'GET', url: `${RUN_ROOT}/${assertServicePath(service)}` });

export async function listRevisions({ http, service }) {
  const out = [];
  let tok = '';
  do {
    const page = await http({ method: 'GET', url: `${RUN_ROOT}/${assertServicePath(service)}/revisions?pageSize=100${tok ? `&pageToken=${encodeURIComponent(tok)}` : ''}` });
    out.push(...(page.revisions ?? []));
    tok = page.nextPageToken ?? '';
  } while (tok);
  return out;
}

/** Wait for a long-running Cloud Run operation (`done`). `sleep` is injected for tests. */
export async function waitOperation({ http, op, sleep, tries = 60, delayMs = 2000 }) {
  let cur = op;
  for (let i = 0; i < tries && !cur.done; i++) {
    await sleep(delayMs);
    cur = await http({ method: 'GET', url: `${RUN_ROOT}/${cur.name}` });
  }
  if (!cur.done) throw new Error(`operation ${cur.name} did not finish in time`);
  if (cur.error) throw new Error(`operation ${cur.name} failed: ${cur.error.message ?? JSON.stringify(cur.error)}`);
  return cur;
}

/**
 * The revisions BEFORE the deploy (GET only: Cloud Functions API and the Cloud Run service; one service call per v2 function).
 * POUCENI(#1970) of upstream: the snapshot is the revision that SERVES (servingRevision), not `serviceConfig.revision` - after a rollback they differ.
 * @returns `{ name: { service, revision } | { service, split: true } | { gen1: true } | { missing: true } }`
 */
export async function snapshotRevisions({ http, project, region, names }) {
  const out = {};
  for (const name of names) {
    const fn = await getFunction({ http, project, region, name });
    if (!fn) out[name] = { missing: true };
    else if (fn.environment === 'GEN_1' || !fn.serviceConfig?.service) out[name] = { gen1: true };
    else {
      const service = fn.serviceConfig.service;
      const serving = servingRevision(await getService({ http, service }));
      out[name] = serving ? { service, revision: serving } : { service, split: true };
    }
  }
  return out;
}

/**
 * Rollback of one function: decision -> (not in dry-run) PATCH traffic -> wait -> verify the traffic is on the target.
 * @returns the `decideRollback` result + `applied: boolean`
 */
export async function rollbackOne({ http, project, region, name, snapshot = null, trigger = null, dryRun = false, sleep }) {
  const fn = await getFunction({ http, project, region, name });
  if (snapshot?.missing || snapshot?.gen1 || !fn || fn.environment === 'GEN_1' || !fn.serviceConfig?.service) {
    return { ...decideRollback({ name, fn: snapshot?.missing ? fn : null, snapshot }), applied: false };
  }
  const svcName = assertServicePath(fn.serviceConfig.service);
  if (!svcName.startsWith(`projects/${project}/locations/${region}/`)) throw new Error(`${name}: the service ${svcName} is not in ${project}/${region}`);
  const service = await getService({ http, service: svcName });
  const revisions = await listRevisions({ http, service: svcName });
  const d = decideRollback({ name, fn, service, revisions, snapshot, trigger });
  if (d.action !== 'switch' || dryRun) return { ...d, service: svcName, applied: false };
  const op = await http({ method: 'PATCH', url: trafficPatchUrl(svcName), body: trafficPatchBody(d.to) });
  await waitOperation({ http, op, sleep });
  const after = await getService({ http, service: svcName });
  const now = servingRevision(after);
  if (now !== d.to) throw new Error(`${name}: after the switch the traffic goes to ${now ?? '?'}, not to ${d.to}`);
  return { ...d, service: svcName, applied: true };
}

/** The command a human runs after a fix to put the traffic back on the "latest revision" (after a rollback it stays PINNED to the old one). Printed, never run. */
export function restoreCommand({ service, project, region }) {
  return `gcloud run services update-traffic ${base(service)} --to-latest --region=${region} --project=${project}`;
}
