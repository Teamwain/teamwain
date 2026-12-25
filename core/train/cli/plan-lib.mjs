// Ported from <upstream> scripts/release/captain-plan.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) — pure / client-injected parts of the plan:
// the tap label check (TAP-STITEK-1) and the red-check deferral (KAPITAN-CERVENY-CHECK-1). Generalisation: `trust` is a parameter (no module-level config).
import { checkRecord, isTrustedActor, parseReviewDescription, REVIEW_CONTEXT, REVIEW_CREATOR, REVIEW_KEY_NAME } from '#core/approval/review-record.mjs';
import { MAX_DERIVATION_STEPS } from '#core/merge/head-derivation.mjs';
import { approvedHint } from '#core/approval/b-approval.mjs';
import { STATUS_PREFIX } from '#core/mobile/approval.mjs';

/**
 * TAP-STITEK-1 (#1553): a label from `github-actions[bot]` is only given by a tap. It counts only when the SAME commit (head, or its ancestor through a
 * master merge) carries a review-sha record from an actor in trust.actors and a success tap of B (`approvedHint`). The record fingerprint is checked by
 * `checkRecord` when the key is in env; the plan has no key, so the HMAC is always verified by job verify. Read error = rejected.
 */
export async function tapLabelOk(gh, n, head, { trust, key = process.env[REVIEW_KEY_NAME], now = Date.now() } = {}) {
  try {
    let cur = head;
    for (let i = 0; i <= MAX_DERIVATION_STEPS; i += 1) {
      const statuses = await gh.paginate(`/commits/${cur}/statuses`, { strict: true });
      const rec = statuses.filter((s) => s?.context === REVIEW_CONTEXT).some((s) => (key ? checkRecord(s, { n, sha: cur, key, trust }).ok
        : s.state === 'success' && s.creator?.login === REVIEW_CREATOR && isTrustedActor(parseReviewDescription(s.description)?.by, trust)));
      if (rec && approvedHint(statuses, { now })) return { ok: true, step: i };
      const parents = ((await gh.call('GET', `/commits/${cur}`))?.parents ?? []).map((x) => x.sha);
      if (parents.length !== 2 || !/^[0-9a-f]{40}$/.test(parents[0] ?? '')) break;
      cur = parents[0];
    }
    return { ok: false, reason: 'bez záznamu review-sha od trust.actors a klepnutí B na téže hlavě' };
  } catch (err) { return { ok: false, reason: `záznam štítku nejde ověřit: ${String(err?.message ?? err).slice(0, 80)}` }; }
}

/**
 * KAPITAN-CERVENY-CHECK-1 (#1778): a candidate with a red check on the CURRENT head is taken into neither the batch nor the slots. The watched check runs
 * (name prefixes) are a parameter now (`cfg.redCheckWatch`, default = none watched). A check that did not run is OK; a running one defers the PR;
 * a read error = the PR is not taken in this run (fail closed).
 * POUCENI(#1778): PR #1770 had red Agent Eval and PR tests on its head, the captain took it and one red PR dropped the whole batch.
 */
export const RED_CHECK_WATCH = [];
export const RED_CONCLUSIONS = new Set(['failure', 'cancelled', 'timed_out']);

/** @returns {{ state: 'ok' | 'red' | 'running', name?: string, conclusion?: string }} a red check beats a running one. */
export function redCheckVerdict(runs, watch = RED_CHECK_WATCH) {
  const mine = (runs ?? []).filter((r) => watch.some((w) => String(r?.name ?? '').startsWith(w)));
  const red = mine.find((r) => r.status === 'completed' && RED_CONCLUSIONS.has(r.conclusion));
  if (red) return { state: 'red', name: red.name, conclusion: red.conclusion };
  const running = mine.find((r) => r.status !== 'completed');
  return running ? { state: 'running', name: running.name } : { state: 'ok' };
}

/** Check runs of the head (latest per name, `filter=latest`); `gh.paginate` does not know the `{check_runs}` answer, so pages are read by hand. API errors propagate. */
export async function readHeadChecks(gh, sha) {
  const out = [];
  for (let page = 1; page <= 30; page += 1) {
    const items = (await gh.call('GET', `/commits/${sha}/check-runs?filter=latest&per_page=100&page=${page}`))?.check_runs;
    if (!Array.isArray(items)) throw new Error('odpověď bez check_runs');
    out.push(...items);
    if (items.length < 100) return out;
  }
  throw new Error('víc než 30 stránek check runů');
}

/**
 * T94g3 (#953): commit statuses (newest first, as GitHub returns them) → the newest of each name in the shape of a check run. The one conversion for the captain
 * and for the replay of old PRs (core/takeover/replay). `failure` and `error` = red, `pending` = still running, a state nobody knows = red (fail closed).
 * Statuses of Teamwain itself (`release-train/…`) are records of approvals and of the train, never tests, whatever `redCheckWatch` says.
 */
export function statusChecks(statuses) {
  const newest = new Map();
  for (const s of statuses) if (!s.context.startsWith(STATUS_PREFIX) && !newest.has(s.context)) newest.set(s.context, s);
  return [...newest.values()].map(({ context: name, state }) => (state === 'pending'
    ? { name, status: 'in_progress', conclusion: null }
    : { name, status: 'completed', conclusion: state === 'success' ? 'success' : 'failure' }));
}

/**
 * What the captain knows about the tests of a head: check runs and, only when the project watches some checks, commit statuses. Both stay in the list,
 * so a green check run does not hide a red status of the same name (nor the other way round). Any read error propagates.
 */
export async function readTests(gh, sha, watch = RED_CHECK_WATCH) {
  const runs = await readHeadChecks(gh, sha);
  return watch.length ? [...runs, ...statusChecks(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }))] : runs;
}

/** Watched names nothing on the head begins with. Such a check does not stop the PR; a person only gets to know. */
export const missingChecks = (checks, watch = RED_CHECK_WATCH) => watch.filter((w) => !checks.some((c) => c.name.startsWith(w)));

/** Splits PRs by `checkRuns` / `checkRunsError`. @returns { ok, deferred } — deferred carry `kind: 'red-check'` and the reason. */
export function deferRedChecks(prs, watch = RED_CHECK_WATCH) {
  const ok = [];
  const deferred = [];
  for (const p of prs) {
    const sha7 = String(p.head ?? '').slice(0, 7);
    if (p.checkRunsError) { deferred.push({ ...p, kind: 'red-check', reason: `check runy hlavy ${sha7} nejdou přečíst (${p.checkRunsError}) — PR se v tomto běhu nebere` }); continue; }
    const v = redCheckVerdict(p.checkRuns, watch);
    if (v.state === 'red') deferred.push({ ...p, kind: 'red-check', reason: `červený check ${v.name} (${v.conclusion}) na hlavě ${sha7} — PR se nebere do dávky` });
    else if (v.state === 'running') deferred.push({ ...p, kind: 'red-check', reason: `check ${v.name} na hlavě ${sha7} ještě běží — odloženo na další běh` });
    else ok.push(p);
  }
  return { ok, deferred };
}

/** Bot PR of regenerated docs (branch names from the project data `regenBranches`; exact equality). The captain never takes it. */
export const isRegenPr = (pull, regenBranches = []) => regenBranches.includes(pull?.head?.ref);

/** Check runs of the default branch's current head for the red-master brake (MASTER-RED-BRZDA-1). Any error = null (no brake, a warning). */
export async function readMasterReport(gh, defaultBranch) {
  try {
    const sha = (await gh.call('GET', `/commits/${encodeURIComponent(defaultBranch)}`))?.sha;
    return /^[0-9a-f]{40}$/.test(sha ?? '') ? { sha, runs: await readHeadChecks(gh, sha) } : null;
  } catch (err) { console.log(`::warning::stav hlídače masteru nejde přečíst (${String(err?.message ?? err).slice(0, 100)}) — bez brzdy`); return null; }
}
