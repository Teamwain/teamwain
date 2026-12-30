// Ported from <upstream> scripts/release/lib/tap-captain.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// SMYČKA-2 (#927, cut 3): after a successful "Approve" tap (b-tap workflow › tap) job `captain` starts the merge captain RIGHT AWAY (captain workflow on the default branch,
// source=manual, dry_run=false), so the approver neither starts the captain by hand nor waits for the next hourly slot. Token = github.token of the run (actions: write) —
// workflow_dispatch is the only event GITHUB_TOKEN may start; no new secret, no PR code runs (ref = default branch).
// Port: workflow file names come from `names` (captainWorkflow, windowWorkflow, shipWorkflows), the ref from `defaultBranch`.
//
// POUCENI(#927): the `release-train` concurrency group keeps ONE waiting run — a new waiting run CANCELS the older one. Dispatch therefore only when nothing waits in the group;
// a waiting run (captain or window) would disappear otherwise. A read error = do not dispatch.
// DLUH-1A (#1083): when the window / workflow merge waits, the tap waits (max TAP_QUEUE_WAIT_MS) until it starts, then dispatches (queue).
import { DEFAULT_TRAIN_NAMES } from './names.mjs';

/** Workflows of the shared concurrency group (the template workflows declare `group: <train group>`; checked by the templates test in T2c2b3). */
export const trainWorkflows = (names = DEFAULT_TRAIN_NAMES) => [names.captainWorkflow, names.windowWorkflow, names.shipWorkflows];
export const CAPTAIN_WORKFLOW = DEFAULT_TRAIN_NAMES.captainWorkflow;
export const TRAIN_WORKFLOWS = trainWorkflows();
const WAITING = new Set(['queued', 'waiting', 'pending', 'requested']);

/** Waiting (not yet started) runs from the `GET …/runs` listings → [{ workflow, id }]. */
export function waitingRuns(listings) {
  const out = [];
  for (const [workflow, runs] of Object.entries(listings)) {
    for (const r of runs ?? []) if (WAITING.has(r?.status)) out.push({ workflow, id: r.id });
  }
  return out;
}

const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
export const TAP_QUEUE_WAIT_MS = 20 * 60_000;
export const TAP_QUEUE_POLL_MS = 30_000;

async function readQueue(gh, names) {
  const listings = {};
  for (const wf of trainWorkflows(names)) {
    const data = await gh.call('GET', `/actions/workflows/${encodeURIComponent(wf)}/runs?per_page=30&exclude_pull_requests=true`);
    listings[wf] = data?.workflow_runs ?? [];
  }
  return waitingRuns(listings);
}

/**
 * Decides and possibly starts the captain. `gh` = ghClient. @returns {{ status: 'dispatched'|'waiting'|'skipped'|'failed', reason: string }}
 *   skipped — the tap approved nothing; waiting — a captain run already waits (it merges the approved PRs), no dispatch;
 *   failed  — listing or dispatch failed, no default branch, or the queue did not free within `maxWaitMs` (the next hourly captain merges).
 * POUCENI(#1083): when only the window / workflow merge waited, the tap gave up and the PR waited for another manual run. Now it waits (queue, not cancel) and dispatches after.
 */
export async function captainAfterTap(gh, { approved, names = DEFAULT_TRAIN_NAMES, defaultBranch }, { sleepFn = sleepDefault, maxWaitMs = TAP_QUEUE_WAIT_MS, pollMs = TAP_QUEUE_POLL_MS } = {}) {
  if (approved !== true) return { status: 'skipped', reason: 'klepnutí nic neschválilo' };
  if (typeof defaultBranch !== 'string' || !defaultBranch) return { status: 'failed', reason: 'chybí výchozí větev (defaultBranch)' };
  let waited = 0;
  for (;;) {
    let waiting;
    try {
      waiting = await readQueue(gh, names);
    } catch (err) {
      return { status: 'failed', reason: `nejde přečíst frontu vlaku (${String(err?.status ? `HTTP ${err.status}` : err?.message).slice(0, 60)})` };
    }
    if (waiting.some((w) => w.workflow === names.captainWorkflow)) return { status: 'waiting', reason: `ve frontě vlaku už čeká ${names.captainWorkflow}` };
    if (!waiting.length) break;
    if (waited >= maxWaitMs) return { status: 'failed', reason: `fronta vlaku se za ${Math.round(waited / 60_000)} min neuvolnila (čeká ${waiting.map((w) => w.workflow).join(', ')})` };
    await sleepFn(pollMs);
    waited += pollMs;
  }
  const r = await gh.raw('POST', `/actions/workflows/${encodeURIComponent(names.captainWorkflow)}/dispatches`, { ref: defaultBranch, inputs: { source: 'manual', dry_run: 'false' } });
  if (r.status !== 204) return { status: 'failed', reason: `dispatch kapitána selhal (HTTP ${r.status})` };
  return { status: 'dispatched', reason: waited ? `kapitán spuštěn z výchozí větve (ostře) po ${Math.round(waited / 1000)} s ve frontě` : 'kapitán spuštěn z výchozí větve (ostře)' };
}

/** Message: dispatched / skipped = nothing (the tap confirmation has already gone), waiting = a quiet ✅, failed = 🟡 with one action. */
export function captainTapMessage({ status, reason }) {
  if (status === 'waiting') return `✅ Kapitán po klepnutí nespuštěn — ${reason}; schválená PR sloučí ten běh nebo další kapitán`;
  if (status === 'failed') return `🟡 Kapitán po klepnutí nespuštěn — ${reason} → sloučí příští hodinový kapitán, nebo ho spusťte ručně`;
  return '';
}
