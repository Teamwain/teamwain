// Ported from <upstream> scripts/release/lib/after.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the DECISIONS of the `after` step
// (result of the run, hosting decision, combined hosting dispatch, deploy-group queue). Pure functions, no network. Texts: core/messages/after.mjs.
// The `context` input (`validateContext`, origins) lives in deploy-context.mjs (T2c3a). Hosting entries are release-train data (`cfg.hosting`, core/train/hosting.mjs),
// the default branch from the train context (no `master` here).
import { HOSTING_ORIGINS } from '#core/train/deploy-context.mjs';

export { ORIGINS, HOSTING_ORIGINS, WAITING_STATUSES, validateContext, CONTEXT_MAX_LENGTH, WINDOWS } from '#core/train/deploy-context.mjs';
import { WAITING_STATUSES } from '#core/train/deploy-context.mjs';

/**
 * Overall result of a deploy run from `needs.<job>.result` (success | failure | cancelled | skipped).
 * `records` and `smoke` are `skipped` when there was nothing to write / verify (dry run) — not an error. `rollback` runs only after a failed deploy / smoke:
 * its `success` does not turn the run green, `failure` = the rollback failed, `skipped` = off or not needed.
 */
export function runConclusion({ deploy, records = 'skipped', smoke = 'skipped', rollback = 'skipped' }) {
  const all = [deploy, records, smoke, rollback];
  if (all.includes('cancelled')) return 'cancelled';
  if (all.includes('failure')) return 'failure';
  if (deploy !== 'success') return 'skipped';
  return 'success';
}

/** "By hand" list of the window plan on the server (output `window_manual`, items separated by " · ") → array for the summary (60 items × 200 chars, control chars out). */
export function splitManual(text) {
  const items = String(text ?? '').split(' · ').map((m) => m.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200)).filter(Boolean);
  return items.length > 60 ? [...items.slice(0, 59), `… a ${items.length - 59} dalších (viz plán okna v běhu)`] : items;
}

export const JOB_LABEL = { deploy: 'nasazení (deploy)', records: 'otisky a tagy (records)', smoke: 'HTTP smoke (smoke-http)', rollback: 'rollback (Rollback)' };

/** Result of the rollback job (`needs.rollback.result`): success = done, failure = failed, anything else = none. */
export const rollbackOutcomeOf = (result) => ({ success: 'done', failure: 'failed' })[result] ?? 'none';

/** Which jobs failed (for the notification). */
export const failedJobLabels = (jobs) => Object.entries(JOB_LABEL).filter(([k]) => jobs[k] === 'failure').map(([, l]) => l);

// ── hosting ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Last successful REAL hosting run by `run-name` (a list: one name may serve several sites); the suffix ` @ <sha>` (#1774) is ignored. */
export function lastSuccessfulRun(runs, runName) {
  const names = Array.isArray(runName) ? runName : [runName];
  return runs.find((r) => r.conclusion === 'success' && names.includes(String(r.display_title ?? '').replace(/ @ [0-9a-f]{40}$/, ''))) ?? null;
}
// POUCENI(#1774): hosting builds from the pinned SHA (input `sha`), the run's head_sha is the branch head at dispatch → the comparison base is the SHA from run-name.
export const deployedSha = (run) => / @ ([0-9a-f]{40})$/.exec(String(run?.display_title ?? ''))?.[1] ?? run?.head_sha ?? null;

/** GitHub compare returns at most 300 files; a full list may be truncated → hosting counts as changed (fail open = deploy). */
export const COMPARE_FILES_LIMIT = 300;

/** Did the hosting change? Without a previous deploy (lastRun = null) it counts as changed (the first window lays the baseline). */
export function hostingChanged(changedFiles, paths) {
  return changedFiles.some((f) => paths.some((p) => f === p || (p.endsWith('/') && f.startsWith(p))));
}

/** `https://example.org/blog/` → `/blog/` (short notation for the notification). */
const smokePath = (url) => { try { return new URL(url).pathname; } catch { return url; } };

/**
 * Decision about ONE hosting (an entry of `hostingTargets(cfg)`) after the functions were deployed: hosting only when the functions passed and
 * only when its paths changed since the last real deploy of the hosting.
 * @param onMaster      the run is from the DEFAULT branch of the configured repo (name kept from the upstream test, the branch is `ctx.defaultBranch`)
 * @param lastRun       last successful real hosting run (lastSuccessfulRun) or null
 * @param changedFiles  files changed from deployedSha(lastRun) to the deployed commit (null = no lastRun)
 * @returns {{ id, action: 'dispatch' | 'dry' | 'skip', status, workflow?, inputs? }}
 */
export function decideHosting({ hosting, origin, dryRun, conclusion, onMaster = true, lastRun = null, changedFiles = null }) {
  const base = { id: hosting.id };
  if (!HOSTING_ORIGINS.includes(origin)) return { ...base, action: 'skip', status: `nerozhoduje se (původ ${origin})` };
  if (conclusion !== 'success') return { ...base, action: 'skip', status: 'přeskočeno — funkce neprošly' };
  const truncated = Boolean(lastRun) && (changedFiles?.length ?? 0) >= COMPARE_FILES_LIMIT;
  const changed = lastRun ? truncated || hostingChanged(changedFiles ?? [], hosting.paths) : true;
  if (!changed) return { ...base, action: 'skip', status: 'beze změny' };
  const why = !lastRun ? 'zatím nenasazen z okna' : truncated ? `rozdíl ≥ ${COMPARE_FILES_LIMIT} souborů, bráno jako změna` : 'změna od posledního nasazení';
  const smoke = hosting.smoke?.length ? ` + smoke ${hosting.smoke.map(smokePath).join(' ')}` : '';
  if (dryRun) return { ...base, action: 'dry', status: `by se nasadil (${why})${smoke}` };
  if (!onMaster) return { ...base, action: 'skip', status: 'přeskočeno — běh není z výchozí větve' };
  return { ...base, action: 'dispatch', status: `🚀 spuštěn (${why})${smoke}; výsledek pošle hosting zvlášť`, workflow: hosting.workflow, inputs: { ...hosting.inputs, sites: hosting.id, origin } };
}

/**
 * Merges the 'dispatch' decisions of hostings with the same workflow into ONE dispatch with `sites` = ids joined by a comma (order of `order`).
 * WHY: the concurrency group keeps at most one WAITING run — a second dispatch would cancel the first waiting one.
 * @param sha  SHA of the function deploy → input `sha` (only 40 hex, otherwise no input)
 * POUCENI(#1774): hosting builds from the window SHA, not from the branch head — the captain may merge during a deploy.
 * @returns [{ workflow, inputs, ids }]
 */
export function combineHostingDispatches(decisions, order, sha = null) {
  const byWf = new Map();
  for (const d of decisions.filter((x) => x.action === 'dispatch')) {
    const cur = byWf.get(d.workflow) ?? { workflow: d.workflow, inputs: { ...d.inputs }, ids: [] };
    cur.ids.push(d.id);
    byWf.set(d.workflow, cur);
  }
  return [...byWf.values()].map((c) => {
    const ids = [...c.ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return { workflow: c.workflow, ids, inputs: { ...c.inputs, sites: ids.join(','), ...(/^[0-9a-f]{40}$/.test(sha ?? '') ? { sha } : {}) } };
  });
}

/** Waiting runs in the deploy group except `selfRunId` (R1: a new hosting dispatch would CANCEL a waiting run). Non-empty = do not dispatch hosting. */
export const waitingInGroup = (runs, selfRunId) => runs.filter((r) => WAITING_STATUSES.includes(r.status) && String(r.id) !== String(selfRunId));

/** Decision 'dispatch' → 'skip' when something waits in the deploy group (do not overwrite a foreign waiting run). */
export function holdForQueue(decision, waiting, group = 'deploy') {
  if (decision.action !== 'dispatch' || !waiting.length) return decision;
  const ids = waiting.map((r) => r.html_url ?? `#${r.id}`).join(', ');
  return { id: decision.id, action: 'skip', status: `⏸️ nespuštěn — ve frontě ${group} čeká jiný běh (${ids}), dispatch by ho zrušil; nasadí další okno` };
}
