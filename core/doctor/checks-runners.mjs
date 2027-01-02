// core/doctor/checks-runners.mjs — `runners-*` checks: the port of the hosted allow-list of upstream. Reads facts only.
//  1. `runners.light` / `runners.hosted` hold GitHub-hosted labels only (a job with an environment secret or PR objects must never land on a shared self-hosted server).
//  2. In the pinned teamwain workflows every listed job takes its runner from `inputs.runs-on-<key>` of the table (core/runners/hosted-allowlist.mjs), every job that does is listed,
//     and a `light` job (ubuntu-slim cap) has its own `timeout-minutes` <= 15.
import { HOSTED_JOBS, SLIM_MAX_MINUTES, expectedRunsOn, isHostedOnly } from '#core/runners/hosted-allowlist.mjs';
import { error } from './finding.mjs';
import { trOf } from './msg.mjs';
import { jobsOf, withoutComments } from './yaml-lite.mjs';

const runsOnOf = (jobText) => (/^ {4}runs-on:[ \t]*(.*?)[ \t]*(#.*)?$/m.exec(withoutComments(jobText)) || [])[1]?.trim() ?? '';
const timeoutOf = (jobText) => { const m = /^ {4}timeout-minutes:\s*(\d+)\s*(#.*)?$/m.exec(withoutComments(jobText)); return m ? Number(m[1]) : null; };
// Library workflows are `teamwain-lib-<x>.yml` (T63e), the internal reusable ones `teamwain-<x>.yml`; the table is keyed by `<x>.yml`.
const LIB_PREFIX = /^teamwain-(?:lib-)?/;
const keyOfExpr = (v) => /^\$\{\{\s*fromJSON\(inputs\.runs-on-(light|hosted)\)\s*\}\}$/.exec(v)?.[1] ?? null;

export function checkRunners(facts) {
  const tr = trOf(facts);
  const out = [];
  const r = facts.config.runners ?? {};
  for (const k of ['light', 'hosted']) {
    if (r[k] !== undefined && !isHostedOnly(r[k])) out.push(error('runners-hosted-only', tr('doctor.runners.hostedOnly', { key: k, value: JSON.stringify(r[k]) })));
  }
  const seen = new Set();
  for (const [file, text] of Object.entries(facts.teamwainWorkflows ?? {})) {
    const name = file.replace(LIB_PREFIX, '');
    for (const j of jobsOf(text)) {
      const id = `${name} › ${j.id}`;
      const ro = runsOnOf(j.text);
      const key = keyOfExpr(ro);
      const want = HOSTED_JOBS[id];
      if (want) {
        seen.add(id);
        if (ro !== expectedRunsOn(want.key)) out.push(error('hosted-job-runner', tr('doctor.runners.hostedJob', { file, id: j.id, expected: expectedRunsOn(want.key), why: want.why, found: ro })));
      } else if (key) {
        out.push(error('hosted-job-unlisted', tr('doctor.runners.unlisted', { file, id: j.id, key })));
      }
      if (key === 'light') {
        const t = timeoutOf(j.text);
        if (t === null || t > SLIM_MAX_MINUTES) out.push(error('light-timeout', tr('doctor.runners.lightTimeout', { file, id: j.id, max: SLIM_MAX_MINUTES, found: t ?? tr('doctor.runners.none') })));
      }
    }
  }
  if (Object.keys(facts.teamwainWorkflows ?? {}).length > 0) {
    for (const id of Object.keys(HOSTED_JOBS)) if (!seen.has(id) && Object.keys(facts.teamwainWorkflows).some((f) => f.replace(LIB_PREFIX, '') === id.split(' › ')[0])) out.push(error('hosted-allowlist-stale', tr('doctor.runners.stale', { id })));
  }
  return out;
}
