// T4g (#171): who may CALL a function - the public-invoker part of the read-only invoker audit (the checking side of `invoker-check.mjs`, no new upstream file).
// An event- or schedule-triggered function is called by Eventarc / Cloud Scheduler under a service account; it never needs `allUsers` / `allAuthenticatedUsers` as an invoker.
// A public invoker on such a service is a finding (anyone could trigger the handler). HTTP and callable functions are public BY DESIGN and are not judged here.
// PURE over an injected `api` ({ listFunctions(), listJobs(), getServicePolicy(service) }), the same shape as `checkInvokers` - READ-ONLY (getServicePolicy is a GET).
import { INVOKER_ROLE, invokerTargets } from './invoker-check.mjs';

export const PUBLIC_MEMBERS = ['allUsers', 'allAuthenticatedUsers'];

/** The public members among the UNCONDITIONAL `roles/run.invoker` bindings of a policy (a conditional binding is narrower, it is not reported). */
export function publicInvokers(policy) {
  return [...new Set((policy?.bindings ?? []).filter((b) => b.role === INVOKER_ROLE && !b.condition).flatMap((b) => b.members ?? []).filter((m) => PUBLIC_MEMBERS.includes(m)))].sort();
}

/**
 * @returns `{ findings: [{ name, kind, service, members }], unreadable: [{ name, reason }] }` for event / schedule functions only.
 * A policy that cannot be read is listed in `unreadable` (the caller reports "not verified", never "clean").
 */
export async function auditPublicInvokers({ api, region }) {
  const targets = invokerTargets({ functions: await api.listFunctions(), jobs: await api.listJobs(), region });
  const findings = [];
  const unreadable = [];
  const seen = new Map();
  for (const t of targets) {
    if (!seen.has(t.service)) seen.set(t.service, api.getServicePolicy(t.service).then((p) => ({ policy: p }), (e) => ({ error: String(e?.message ?? e).split('\n')[0].slice(0, 160) })));
    const r = await seen.get(t.service);
    if (r.error) { unreadable.push({ name: t.name, reason: r.error }); continue; }
    const members = publicInvokers(r.policy);
    if (members.length) findings.push({ name: t.name, kind: t.kind, service: t.service, members });
  }
  return { findings, unreadable };
}
