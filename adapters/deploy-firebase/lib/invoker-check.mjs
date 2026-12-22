// Ported from <upstream> scripts/deploy/lib/invoker-check.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// INVOKER-1: after a deploy verify that the CALLER of an event- or schedule-triggered function has `roles/run.invoker` on its Cloud Run service.
//
// Why (an incident of upstream): event functions had NO invoker binding on the service; Eventarc called them under the runtime account and got
// "lacks run.routes.invoke" while the deploy and the smoke (ACTIVE + revision) were green. The check is fail closed: an IAM read error is an
// error, not "skipped".
//
// Who calls: an event (Pub/Sub, Firestore, Storage over Eventarc) = `eventTrigger.serviceAccountEmail` of the Cloud Functions v2 API;
// a schedule (Cloud Scheduler) = the OIDC account of the job `firebase-schedule-<function>-<region>` (see scheduler-guard.mjs).
// HTTP and callable functions are not checked (anyone may call them; that is for http-checks and the security gate).
// Pure functions + an injected `api` ({ listFunctions(), listJobs(), getServicePolicy(service) }) - tests need no network.
import { jobIdFor } from './scheduler-guard.mjs';

export const INVOKER_ROLE = 'roles/run.invoker';
const base = (name) => String(name ?? '').split('/').pop();
const email = (x) => String(x ?? '').split('/').pop().replace(/^serviceAccount:/, '');

/** Cloud Run service name of a 2nd gen function name: lower case, `_` -> `-`. */
export const serviceNameOf = (fn) => String(fn).toLowerCase().replace(/_/g, '-');

/** The command (for a cloud shell) that adds the missing binding - printed, IAM is never changed here. */
export const addBindingCommand = ({ service, sa, region, project }) =>
  `gcloud run services add-iam-policy-binding ${service} --region=${region} --project=${project} --member=serviceAccount:${sa} --role=${INVOKER_ROLE}`;

/**
 * Functions whose invoker is checked -> `[{ name, service, kind: 'event'|'schedule', callers, error? }]`. `error` = a target whose caller we do not
 * know (fail closed). Functions with neither an event nor a job (HTTP, callable) are not in the result.
 * @param functions raw v2 functions; @param jobs raw Cloud Scheduler jobs
 */
export function invokerTargets({ functions, jobs, region }) {
  const jobById = new Map((jobs ?? []).map((j) => [base(j.name).toLowerCase(), j]));
  const out = [];
  for (const f of functions ?? []) {
    const name = base(f.name);
    const service = base(f.serviceConfig?.service) || serviceNameOf(name);
    if (f.eventTrigger) {
      const sa = email(f.eventTrigger.serviceAccountEmail);
      out.push(sa ? { name, service, kind: 'event', callers: [sa] }
        : { name, service, kind: 'event', callers: [], error: 'the trigger has no serviceAccountEmail - we do not know who calls the function' });
      continue;
    }
    const job = jobById.get(jobIdFor(name, region).toLowerCase());
    if (job) {
      const sa = email(job.httpTarget?.oidcToken?.serviceAccountEmail);
      const paused = job.state === 'PAUSED';
      out.push(sa ? { name, service, kind: 'schedule', callers: [sa], paused }
        : { name, service, kind: 'schedule', callers: [], error: `job ${base(job.name)} has no OIDC account (httpTarget.oidcToken) - the call will not be verified` });
      continue;
    }
    if (f.labels?.['deployment-scheduled'] === 'true') {
      out.push({ name, service, kind: 'schedule', callers: [], error: `a scheduled function without the job ${jobIdFor(name, region)} in Cloud Scheduler` });
    }
  }
  return out;
}

/** Callers from Eventarc triggers (an audit): `Map service -> Set of accounts`. One service may have several triggers with different accounts. */
export function eventarcCallers(triggers) {
  const m = new Map();
  for (const t of triggers ?? []) {
    const svc = t.destination?.cloudRun?.service;
    if (!svc) continue;
    if (!m.has(svc)) m.set(svc, new Set());
    if (t.serviceAccount) m.get(svc).add(email(t.serviceAccount));
  }
  return m;
}

/**
 * Does `sa` have `roles/run.invoker` in the service policy? A binding with a condition does not count (we cannot tell whether it holds -> fail closed).
 * `allUsers` allows the call, but it is suspicious for an event function -> ok with a note.
 * @returns `{ ok, note }`
 */
export function hasInvoker(policy, sa) {
  const bindings = (policy?.bindings ?? []).filter((b) => b.role === INVOKER_ROLE);
  const plain = bindings.filter((b) => !b.condition);
  if (plain.some((b) => (b.members ?? []).includes(`serviceAccount:${sa}`))) return { ok: true, note: '' };
  if (plain.some((b) => (b.members ?? []).includes('allUsers'))) return { ok: true, note: ' WARNING the invoker is allUsers (publicly callable)' };
  const others = plain.flatMap((b) => b.members ?? []);
  const cond = bindings.length > plain.length ? ' (only a conditional binding - it does not count)' : '';
  return { ok: false, note: others.length ? ` - only these are invokers: ${others.join(', ')}${cond}` : ` - the service has no ${INVOKER_ROLE} binding${cond}` };
}

/**
 * The check for functions `names` (null = all deployed). Fail closed: an error reading the list or a policy is an error with a reason.
 * @param projectWide accounts that most likely have invoke from the PROJECT policy (the compute account of `files.runtimeSa`) -> a missing binding on the service is a warning
 * @param frozen      names of `class: frozen` functions (the registry) -> the same (a review of upstream: a false error in every full smoke)
 * @returns `{ ok, results: [{ name, ok, warn?, detail, fix?: string[] }] }`; an empty `results` = no event / schedule function
 */
export async function checkInvokers({ names = null, project, region, api, projectWide = new Set(), frozen = new Set() }) {
  let targets;
  try {
    targets = invokerTargets({ functions: await api.listFunctions(), jobs: await api.listJobs(), region });
  } catch (e) {
    return { ok: false, results: [{ name: '(function / job list)', ok: false, detail: `the read failed: ${e.message} - the invoker cannot be verified` }] };
  }
  const want = names ? new Set(names) : null;
  const policies = new Map(); // service -> Promise<policy> (one service is read once)
  const results = [];
  for (const t of targets.filter((x) => !want || want.has(x.name))) {
    const label = t.kind === 'event' ? 'event' : 'schedule';
    if (t.error) { results.push({ name: t.name, ok: false, detail: `invoker (${label}): ${t.error}` }); continue; }
    if (!policies.has(t.service)) policies.set(t.service, api.getServicePolicy(t.service));
    let policy;
    try { policy = await policies.get(t.service); } catch (e) {
      results.push({ name: t.name, ok: false, detail: `invoker (${label}): the IAM of service ${t.service} could not be read: ${e.message} - fail closed` });
      continue;
    }
    const missing = [];
    const notes = [];
    for (const sa of t.callers) {
      const r = hasInvoker(policy, sa);
      if (!r.ok) missing.push({ sa, note: r.note }); else if (r.note) notes.push(r.note);
    }
    // POUCENI(#953) of upstream: compute SA / frozen functions most likely have invoke from the project (the project policy is not read) -> "not verified", not a false error.
    if (missing.length && (frozen.has(t.name) || missing.every((m) => projectWide.has(m.sa)))) {
      results.push({ name: t.name, ok: true, warn: true, detail: `WARNING the invoker is missing on the service, the right most likely comes from the project, not verified (${frozen.has(t.name) ? 'frozen' : 'compute SA'}): ${missing.map((m) => m.sa).join(', ')}` });
      continue;
    }
    // A deliberately PAUSED job calls nothing today -> a missing binding is a warning; after a resume the call would fail.
    if (missing.length && t.paused) {
      results.push({ name: t.name, ok: true, warn: true, detail: `WARNING the invoker is missing, but the job is PAUSED (after a resume the call would fail): ${missing.map((m) => m.sa).join(', ')}`,
        fix: missing.map((m) => addBindingCommand({ service: t.service, sa: m.sa, region, project })) });
      continue;
    }
    if (!missing.length) { results.push({ name: t.name, ok: true, ...(notes.length ? { warn: true } : {}), detail: `invoker ok (${label}, ${t.callers.join(', ')} -> ${t.service})${notes.join('')}` }); continue; }
    results.push({ name: t.name, ok: false,
      detail: `invoker MISSING (${label}): ${missing.map((m) => `${m.sa}${m.note}`).join('; ')} -> the call ends with "lacks run.routes.invoke"`,
      fix: missing.map((m) => addBindingCommand({ service: t.service, sa: m.sa, region, project })) });
  }
  return { ok: results.every((r) => r.ok), results };
}

/**
 * The mode from the project's `invokerCheck.mode`: `report` (default; errors go to the summary, the smoke does NOT fail) | `block` (an error = exit 1).
 * A missing or unknown value is `report` - it never blocks by accident. Switching to block is the owner's decision.
 */
export function invokerMode(cfg) { return cfg?.invokerCheck?.mode === 'block' ? 'block' : 'report'; }

/** Inputs from the project data: the compute account (`files.runtimeSa`) and the names of frozen functions (the registry). A missing file = empty. */
export function invokerContext({ runtimeSa, registry }) {
  return { projectWide: new Set(runtimeSa?.computeSa ? [runtimeSa.computeSa] : []),
    frozen: new Set((registry?.functions ?? []).filter((f) => f.class === 'frozen').map((f) => f.name)) };
}

/** The message for `notify` in report mode: one action per line; the commands go to `detail` (the run summary), not to chat. */
export function reportMessage(failures) {
  if (!failures.length) return null;
  const names = failures.map((r) => r.name);
  return {
    text: `smoke: the invoker is missing or cannot be verified for ${names.length} functions (report mode, the deploy continues)\nadd the binding as the run summary says: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` ... (+${names.length - 8})` : ''}`,
    detail: failures.map((r) => [`${r.name}: ${r.detail}`, ...(r.fix ?? []).map((c) => `  cloud shell: ${c}`)].join('\n')).join('\n'),
  };
}
