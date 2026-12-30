// Ported from <upstream> scripts/deploy/invoker-audit.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - INVOKER-1 cut 2 upstream (#952): an audit of MISSED events of functions that
// lacked `roles/run.invoker`. READ-ONLY (Cloud Functions v2, Eventarc, Cloud Logging, Cloud Monitoring, Firestore): it catches nothing up, replays nothing, changes no IAM.
// T4g (#171) generalisation: the services are not a fixed list of one incident - without `--only` every event-triggered function is audited; the one-off cause hunt of a single
// scheduled job of the upstream incident is not ported (project specific). The cloud client is INJECTED (`api`), nothing here opens a socket.
//
// Per service: first = the first log record with "run.routes.invoke" (a refused call), last OK before / first OK after (HTTP 2xx), Firestore = documents of the trigger's collection
// created / written since the first refusal (capped), Pub/Sub = `num_undelivered_messages` of the Eventarc subscription (messages older than the 24 h retention are gone: trust the Firestore number).
import { invokerApi, assertTarget, assertResourceName } from './gcp-live.mjs';
import { invokerTargets } from './invoker-check.mjs';

export const DENIED_TEXT = 'run.routes.invoke'; // the exact string the log shows for a refused call
export const FS_CAP = 20_000;
const base = (n) => String(n ?? '').split('/').pop();

/** The Firestore collection of an event trigger from `eventFilters` (`document` = `a/{x}/b/{y}` -> `{ collectionId: 'b', nested: true }`), else null. */
export function firestoreTarget(eventTrigger) {
  const doc = (eventTrigger?.eventFilters ?? []).find((f) => f.attribute === 'document')?.value;
  if (!doc || !/firestore/.test(eventTrigger.eventType ?? '')) return null;
  const parts = doc.split('/');
  const op = /\.created/.test(eventTrigger.eventType) ? 'created' : /\.deleted/.test(eventTrigger.eventType) ? 'deleted' : 'written';
  return { collectionId: parts[parts.length - 2], nested: parts.length > 2, op, pattern: doc };
}

/** Cloud Logging filters of one service (refused / successful). The service name is validated (it goes into a filter string). */
export const deniedFilter = (svc, sinceIso) => `resource.type="cloud_run_revision" AND resource.labels.service_name="${assertResourceName(svc, 'service')}" AND timestamp>="${sinceIso}" AND "${DENIED_TEXT}"`;
export const successFilter = (svc, cmp, iso) => `resource.type="cloud_run_revision" AND resource.labels.service_name="${assertResourceName(svc, 'service')}" AND httpRequest.status>=200 AND httpRequest.status<300 AND timestamp${cmp}"${iso}"`;

/** A table row (pure). */
export function auditRow(r) {
  const fs = r.firestore == null ? '-' : r.firestore.error ? `error: ${r.firestore.error}` : `${r.firestore.capped ? '>=' : ''}${r.firestore.count} (${r.firestore.op}, ${r.firestore.pattern})`;
  const ps = r.pubsub == null ? '-' : r.pubsub.error ? `error: ${r.pubsub.error}` : String(r.pubsub.count);
  return `| ${r.service} | ${r.fn ?? '?'} | ${r.firstDenied ?? 'not in the log'} | ${r.lastOkBefore ?? '-'} | ${r.firstOkAfter ?? '-'} | ${fs} | ${ps} |`;
}
export const TABLE_HEAD = ['| service | function | first refusal | last OK before | first OK after | Firestore since the refusal | Pub/Sub undelivered |', '|---|---|---|---|---|---|---|'];

/** Reads before a Firestore pass: how many documents there are and how many will be read (the cap). Pure. */
export const readEstimate = (total, cap = FS_CAP) => ({ total, reads: Math.min(total, cap), capped: total > cap });

/**
 * The real cloud reader over injected clients: `getJson(url)` (GET) and `readPost(url, body)` (allowlisted read POSTs only, lib/gcp-read-post.mjs).
 * Methods: listFunctions(), firstLog(filter, orderBy), countFirestore(target, sinceIso, cap), undelivered(eventTrigger).
 */
export function invokerAuditApi({ project, region, getJson, readPost, now = () => new Date(), log = () => {} }) {
  assertTarget(project, region);
  const docs = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  return {
    listFunctions: () => invokerApi({ project, region, getJson }).listFunctions(),
    async firstLog(filter, orderBy) {
      const r = await readPost('https://logging.googleapis.com/v2/entries:list', { resourceNames: [`projects/${project}`], filter, orderBy, pageSize: 1 });
      return r.entries?.[0]?.timestamp ?? null;
    },
    async countFirestore(t, sinceIso, cap = FS_CAP) {
      const from = [{ collectionId: t.collectionId, allDescendants: t.nested }];
      const agg = await readPost(`${docs}:runAggregationQuery`, { structuredAggregationQuery: { structuredQuery: { from }, aggregations: [{ alias: 'n', count: {} }] } });
      const est = readEstimate(Number(agg?.[0]?.result?.aggregateFields?.n?.integerValue ?? 0), cap);
      log(`${t.pattern}: ${est.total} documents -> ${est.reads} will be read${est.capped ? ' (cap, the result is a lower bound)' : ''}`);
      const since = Date.parse(sinceIso);
      let count = 0; let seen = 0; let after = null;
      for (;;) {
        const q = { from, select: { fields: [{ fieldPath: '__name__' }] }, orderBy: [{ field: { fieldPath: '__name__' } }], limit: 1000 };
        if (after) q.startAt = { values: [{ referenceValue: after }], before: false };
        const rows = (await readPost(`${docs}:runQuery`, { structuredQuery: q })).filter((x) => x.document);
        for (const { document: d } of rows) if (Date.parse(t.op === 'created' ? d.createTime : d.updateTime) >= since) count++;
        seen += rows.length;
        if (rows.length < 1000 || seen >= cap) return { count, capped: rows.length === 1000 && seen >= cap, op: t.op, pattern: t.pattern };
        after = rows[rows.length - 1].document.name;
      }
    },
    async undelivered(eventTrigger) {
      const trig = await getJson(`https://eventarc.googleapis.com/v1/${eventTrigger.trigger}`);
      const sub = trig.transport?.pubsub?.subscription;
      if (!sub) return { error: 'the trigger has no transport.pubsub.subscription' };
      const end = now();
      const qs = new URLSearchParams({ filter: `metric.type="pubsub.googleapis.com/subscription/num_undelivered_messages" AND resource.labels.subscription_id="${base(sub)}"`, 'interval.startTime': new Date(end - 15 * 60_000).toISOString(), 'interval.endTime': end.toISOString() });
      const p = (await getJson(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${qs}`)).timeSeries?.[0]?.points?.[0]?.value;
      return { count: Number(p?.int64Value ?? p?.doubleValue ?? 0) };
    },
  };
}

/** One service -> one table row (pure over the injected `api`; every step that fails becomes `error` in its own cell). */
export async function auditService(svc, fns, { api, sinceIso }) {
  const f = fns.find((x) => base(x.serviceConfig?.service) === svc);
  const row = { service: svc, fn: f ? base(f.name) : null, firestore: null, pubsub: null };
  row.firstDenied = await api.firstLog(deniedFilter(svc, sinceIso), 'timestamp asc');
  if (row.firstDenied) {
    row.lastOkBefore = await api.firstLog(successFilter(svc, '<', row.firstDenied), 'timestamp desc');
    row.firstOkAfter = await api.firstLog(successFilter(svc, '>', row.firstDenied), 'timestamp asc');
  }
  const t = firestoreTarget(f?.eventTrigger);
  if (t && row.firstDenied) { try { row.firestore = await api.countFirestore(t, row.firstDenied); } catch (e) { row.firestore = { error: String(e.message).slice(0, 200) }; } }
  if (f?.eventTrigger?.trigger) { try { row.pubsub = await api.undelivered(f.eventTrigger); } catch (e) { row.pubsub = { error: String(e.message).slice(0, 200) }; } }
  return row;
}

/**
 * The whole audit: `services` = Cloud Run service names (lower case), or null = every event-triggered function.
 * @returns `{ lines: string[] }` (a markdown table) - a service whose audit failed has an error row, the others continue.
 */
export async function runInvokerAudit({ api, services = null, days = 30, now = () => Date.now() }) {
  const fns = await api.listFunctions();
  const names = services ?? [...new Set(invokerTargets({ functions: fns, jobs: [], region: 'x' }).filter((t) => t.kind === 'event').map((t) => t.service))].sort();
  const sinceIso = new Date(now() - days * 86_400_000).toISOString();
  const lines = [`Audit of missed events (INVOKER-1, READ-ONLY), log since ${sinceIso}`, '', ...TABLE_HEAD];
  for (const s of names) {
    try { lines.push(auditRow(await auditService(s, fns, { api, sinceIso }))); } catch (e) { lines.push(`| ${s} | error: ${String(e.message).slice(0, 200)} | | | | | |`); }
  }
  return { lines, services: names };
}

