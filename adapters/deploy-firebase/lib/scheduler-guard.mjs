// Ported from <upstream> scripts/deploy/lib/scheduler-guard.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Cloud Scheduler guard around a deploy of a scheduled function. The rule is a CHECK, not a ban:
//   1. BEFORE the deploy store the job state (state, schedule, timeZone, target),
//   2. AFTER the deploy compare; a difference in STATE is restored (pause / resume) and is still an error,
//      a difference in schedule / time zone / target is only reported with a command for a human (the guard never rewrites those) - also an error.
// The job of a 2nd gen function is named `firebase-schedule-<function>-<region>`. A function without a job (callable) is marked "no job".
// Pure functions + an injected `api` ({ listJobs(), setState(jobId, state) }) - tests need no GCP.

export const jobIdFor = (fn, region) => `firebase-schedule-${fn}-${region}`;
const base = (name) => String(name ?? '').split('/').pop();

/** The relevant job fields: `{ id, state, schedule, timeZone, target }` (`target` = a one-line description). */
export function normalizeJob(job) {
  const t = job.httpTarget ? `http ${job.httpTarget.httpMethod ?? 'POST'} ${job.httpTarget.uri ?? ''}`
    : job.pubsubTarget ? `pubsub ${base(job.pubsubTarget.topicName)}`
      : job.appEngineHttpTarget ? `appengine ${job.appEngineHttpTarget.relativeUri ?? ''}` : '';
  const out = { id: base(job.name), state: job.state ?? '', schedule: job.schedule ?? '', timeZone: job.timeZone ?? '', target: t };
  // OIDC account + audience only for an HTTP target (for the move cloudfunctions.net -> run.app, see isCloudRunMove)
  if (job.httpTarget) {
    out.oidcSa = job.httpTarget.oidcToken?.serviceAccountEmail ?? '';
    out.oidcAudience = job.httpTarget.oidcToken?.audience ?? '';
  }
  return out;
}

/** Jobs for function names -> `{ name: normalised job | null }`. */
export function pickJobs(rawJobs, names, region) {
  const byId = new Map(rawJobs.map((j) => [base(j.name), j]));
  return Object.fromEntries(names.map((n) => { const j = byId.get(jobIdFor(n, region)); return [n, j ? normalizeJob(j) : null]; }));
}

const FIELDS = ['state', 'schedule', 'timeZone', 'target', 'oidcSa', 'oidcAudience'];
/** Differences of two normalised jobs: `[{ field, before, after }]`. A field the snapshot does not know (an older snapshot without OIDC) is not compared. */
export const diffJob = (a, b) => FIELDS.filter((f) => a[f] !== undefined && a[f] !== b[f]).map((field) => ({ field, before: a[field], after: b[field] }));

const parseHttp = (target) => /^http (\S+) (\S+)$/.exec(target ?? '');
const trimSlash = (u) => String(u ?? '').replace(/\/+$/, '');
/** Cloud Run service name of a 2nd gen function name (lower case, `_` -> `-`). */
const serviceOf = (fn) => String(fn).toLowerCase().replace(/_/g, '-');

/**
 * After a deploy Firebase normally moves the job target from `https://<region>-<project>.cloudfunctions.net/<fn>` to the run.app endpoint of the SAME
 * function. That is no error - provided everything else matches: state, schedule, time zone, method, a non-empty OIDC account known from the snapshot,
 * and an audience equal to the new target or empty (an audience of the old target is not OK).
 * POUCENI(#518) of upstream: another change stays a STOP; a snapshot without oidcSa / oidcAudience (older) -> take the snapshot again.
 */
export function isCloudRunMove(fn, before, after) {
  if (!before || !after) return false;
  for (const f of ['state', 'schedule', 'timeZone']) if (before[f] !== after[f]) return false;
  const b = parseHttp(before.target);
  const a = parseHttp(after.target);
  if (!b || !a || b[1] !== a[1]) return false;
  const old = /^https:\/\/[a-z0-9-]+\.cloudfunctions\.net\/([^/?#]+)\/?$/i.exec(b[2]);
  if (!old || serviceOf(old[1]) !== serviceOf(fn)) return false;
  const svc = serviceOf(fn).replace(/[^a-z0-9-]/g, '\\$&');
  const host = new RegExp(`^https://${svc}-(?:[a-z0-9]+-[a-z0-9]+\\.a|\\d+\\.[a-z0-9-]+)\\.run\\.app/?$`).test(a[2]);
  if (!host) return false;
  if (!before.oidcSa || before.oidcSa !== after.oidcSa) return false; // an old snapshot without OIDC cannot be verified -> STOP
  const aud = trimSlash(after.oidcAudience);
  return aud === '' || aud === trimSlash(a[2]);
}

/** A manual fix of a difference other than state - printed, never run. */
const manualFix = (id, region, d) => {
  if (d.field === 'schedule') return `gcloud scheduler jobs update ${id} --location ${region} --schedule "${d.before}"`;
  if (d.field === 'timeZone') return `gcloud scheduler jobs update ${id} --location ${region} --time-zone "${d.before}"`;
  return `the target of job ${id} was "${d.before}", it is "${d.after}" - fix it in the Cloud Scheduler console`;
};

/** BEFORE the deploy: the state of the jobs of `names`. A failing read fails loudly (a missing right is an error before the deploy). @returns `{ jobs }` */
export async function snapshotScheduler({ names, region, api }) {
  return { jobs: pickJobs(await api.listJobs(), names, region) };
}

/**
 * AFTER the deploy: compare with the snapshot, restore a state difference.
 * @returns `{ ok, results: [{ name, status, detail, diffs, actions }] }`; status: ok | no-job | created | restored | restore-failed | changed | missing
 */
export async function verifyScheduler({ names, before, region, api }) {
  const after = pickJobs(await api.listJobs(), names, region);
  const results = [];
  for (const name of names) {
    const b = before[name] ?? null;
    const a = after[name];
    if (!b && !a) { results.push({ name, status: 'no-job', detail: 'no scheduler job (nothing to check)', diffs: [], actions: [] }); continue; }
    if (!b && a) { results.push({ name, status: 'created', detail: `job ${a.id} was created by the deploy (${a.state}, ${a.schedule})`, diffs: [], actions: [] }); continue; }
    if (b && !a) { results.push({ name, status: 'missing', detail: `job ${b.id} is missing after the deploy (it was ${b.state}, ${b.schedule} ${b.timeZone})`, diffs: [], actions: [] }); continue; }
    const diffs = diffJob(b, a);
    if (diffs.length && isCloudRunMove(name, b, a)) { results.push({ name, status: 'ok', detail: `job ${a.id}: OK (target moved to Cloud Run) "${b.target}" -> "${a.target}"; ${a.state}, ${a.schedule} ${a.timeZone}`, diffs, actions: [] }); continue; }
    if (!diffs.length) { results.push({ name, status: 'ok', detail: `job ${a.id} unchanged (${a.state}, ${a.schedule} ${a.timeZone})`, diffs, actions: [] }); continue; }
    const actions = [];
    let status = 'changed';
    const stateDiff = diffs.find((d) => d.field === 'state');
    if (stateDiff && (stateDiff.before === 'ENABLED' || stateDiff.before === 'PAUSED')) {
      try {
        await api.setState(a.id, stateDiff.before);
        const again = pickJobs(await api.listJobs(), [name], region)[name];
        if (again?.state === stateDiff.before) { actions.push(`state restored ${stateDiff.after} -> ${stateDiff.before}`); status = 'restored'; }
        else { actions.push(`restoring the state to ${stateDiff.before} did not work (it is ${again?.state ?? 'the job is missing'} after it)`); status = 'restore-failed'; }
      } catch (e) { actions.push(`restoring the state to ${stateDiff.before} failed: ${e.message}`); status = 'restore-failed'; }
    }
    for (const d of diffs.filter((x) => x.field !== 'state')) actions.push(`MANUAL: ${manualFix(a.id, region, d)}`);
    const remaining = diffs.some((d) => d.field !== 'state');
    results.push({ name, status: status === 'restored' && remaining ? 'changed' : status, detail: `job ${a.id}: ${diffs.map((d) => `${d.field} "${d.before}" -> "${d.after}"`).join('; ')}`, diffs, actions });
  }
  const okStatuses = new Set(['ok', 'no-job', 'created']);
  return { ok: results.every((r) => okStatuses.has(r.status)), results };
}

/**
 * Overview of the Cloud Scheduler jobs for `scheduler-check --report` (read only), a pure function.
 * @param jobs       raw jobs (name, state, schedule, timeZone, lastAttemptTime, status)
 * @param endpoints  `Map jobId -> { schedule, timeZone }` from the builds of all codebases, or null (nothing was read)
 * @param unverified `Map jobId -> codebase` - jobs of a codebase whose build could not be loaded (cannot be compared)
 * @returns `{ lines, mismatches, unverified, paused }` (`paused` = PAUSED without an attempt, not counted as a mismatch)
 */
export function schedulerReport(jobs, endpoints = null, unverified = new Map()) {
  const lines = [];
  let mismatches = 0;
  let unverifiedCount = 0;
  let pausedNeverRun = 0;
  const seen = new Set();
  for (const j of [...jobs].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
    const id = String(j.name ?? '').split('/').pop();
    seen.add(id);
    const code = j.status?.code ?? 0;
    let line = `${id}: ${j.state ?? '?'} · ${j.schedule ?? '?'} · ${j.timeZone ?? '?'} · last attempt ${j.lastAttemptTime ?? '-'} · status.code ${code}`;
    // POUCENI(#600)/(#618) of upstream: a PAUSED job that never ran has no status.code to judge (deliberately paused legacy jobs); it is no mismatch,
    // but not silent either - it is counted separately (`paused`).
    if (j.state === 'PAUSED' && !j.lastAttemptTime) { pausedNeverRun++; line += ' · paused, never ran'; }
    else if (code !== 0) mismatches++;
    if (unverified.has(id)) {
      line += ` · unverified (codebase ${unverified.get(id)}: build not loaded)`;
      unverifiedCount++;
    } else if (endpoints) {
      const e = endpoints.get(id);
      if (!e) { line += ' · WARNING not in the build (a deleted function?)'; mismatches++; }
      // POUCENI(#600): a build without timeZone means UTC for Cloud Scheduler; '' vs 'UTC' is no mismatch, another zone is.
      else if (e.schedule !== j.schedule || (e.timeZone || 'UTC') !== (j.timeZone || 'UTC')) { line += ` · WARNING build: ${e.schedule} ${e.timeZone ?? ''}`; mismatches++; }
    }
    lines.push(line);
  }
  if (endpoints) {
    for (const id of [...endpoints.keys()].filter((k) => !seen.has(k) && !unverified.has(k)).sort()) {
      lines.push(`${id}: WARNING the build wants it, it is missing in Scheduler`);
      mismatches++;
    }
  }
  return { lines, mismatches, unverified: unverifiedCount, paused: pausedNeverRun };
}
