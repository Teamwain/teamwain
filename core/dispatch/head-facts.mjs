// Ported from <upstream> scripts/ops/lib/head-facts.mjs @ adc4f4b7d587f9ad49330146a7f6c59332001cf9 (UPSTREAM.md): everything EXCEPT `resolveRealHead` (that lives in core/train/real-head.mjs since T2g2b).
// Facts for the head of a PR the Dispatcher decides from (not from the order of comments). PURE functions over the PR snapshot, plus the read-only helpers for the runs of the head.
// 🔴 The text of comments is never used as an instruction: only the author (`actors`), the mark at the start, the SHA in the HTML mark, the time and the id decide.
// Port change (T2l2): OWNER_LOGIN (a constant upstream) = `actors` (trust.actors), the LAST parameter of every function that checks an author; an empty / missing list = nobody
// (no review, no chat-ok, no report counts, so nothing starts - never a silent guess). Everything else 1:1.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { countsAsChatOk, isTeam } from '#core/approval/team.mjs';
import { byReporter, prBodyReport } from './session-bots.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';

const SHA40 = /^[0-9a-f]{40}$/;
const startsWith = (c, mark) => startsWithMark(c?.body, mark);
const byOwner = (c, actors) => isActor(c?.user?.login, actors);
const ms = (iso) => Date.parse(iso ?? '');
const after = (c, iso) => Number.isFinite(ms(iso)) && ms(c?.created_at) > ms(iso);

/** SHAs the marks of the head count for: `pr.acceptShas` (derived head), else only `pr.head.sha`. Always contains the current head. */
export function acceptShasOf(pr) {
  const h = pr?.head?.sha;
  if (!SHA40.test(h ?? '')) return [];
  const list = Array.isArray(pr.acceptShas) ? pr.acceptShas.filter((s) => SHA40.test(s ?? '')) : [];
  return list.includes(h) ? list : [h, ...list];
}

const hasMarkFor = (c, kind, shas) => shas.some((s) => String(c?.body ?? '').includes(`<!-- ${kind}:${s} -->`));

/** `## RECENZE` comments of an actor with `<!-- recenzent:<sha> -->` for any SHA of acceptShas (in order of creation). */
export const reviewsForHead = (pr, actors) => {
  const shas = acceptShasOf(pr);
  return (pr.comments ?? []).filter((c) => byOwner(c, actors) && startsWith(c, accepts('heading.review')) && hasMarkFor(c, 'recenzent', shas));
};

/** Valid Chat marks: by an actor, start with `## RECENZE — OK`, `chat-ok:<sha of acceptShas>`, newer than the (real) head. */
export const chatOksForHead = (pr, actors) => {
  const shas = acceptShasOf(pr);
  if (shas.length === 0) return [];
  const valid = (pr.comments ?? []).filter((c) => byOwner(c, actors) && startsWith(c, accepts('review.ok')) && hasMarkFor(c, 'chat-ok', shas) && after(c, pr.headDate));
  // T8g: a team (pr.teamTrust from the snapshot, or 2+ actors) — only a reviewer who is not the author of the task; one actor = unchanged.
  const trust = pr.teamTrust ?? { actors };
  if (!isTeam(trust)) return valid;
  return valid.filter((c) => shas.some((sha) => countsAsChatOk(c, { sha, authors: pr.issueAuthors ?? null, trust })));
};

/** The newest comment by time of creation (same time → higher id); empty = null. */
export function newest(list) {
  let best = null;
  for (const c of list ?? []) {
    if (!c) continue;
    if (!best || ms(c.created_at) > ms(best.created_at) || (ms(c.created_at) === ms(best.created_at) && Number(c.id ?? 0) > Number(best.id ?? 0))) best = c;
  }
  return best;
}

/**
 * The newest REPORT for Chat by an actor, newer than the (real) head - in the PR, or in the issue from Refs with a SHA of acceptShas / a link to the PR. Its `id` is the cue of the key.
 * T5a2: `sessionBots` (trust.sessionBots, default none) may write ONLY this: their comment, or the body of THEIR OWN PR (prBodyReport), counts as the REPORT - nowhere else in this file.
 */
export function freshReportFor(pr, mark, actors, sessionBots = []) {
  const inPr = (pr.comments ?? []).filter((c) => byReporter(c, actors, sessionBots) && startsWith(c, mark) && after(c, pr.headDate));
  const shas = acceptShasOf(pr);
  const ref = new RegExp(`(?:#|/pull/)${pr.number}(?!\\d)`);
  const inIssue = (pr.issueReports ?? []).filter((c) => byReporter(c, actors, sessionBots) && startsWith(c, mark) && after(c, pr.headDate)
    && (shas.some((s) => String(c.body).includes(s)) || ref.test(String(c.body))));
  const inBody = prBodyReport(pr, mark, actors, sessionBots);
  return newest([...inPr, ...inIssue, ...(inBody ? [inBody] : [])]);
}

/**
 * Id of the cue in a key: the comment `id`, without an id its time of creation (synthetic snapshots in tests). Never the text of the comment.
 * POUCENI(#1004): the key of the reviewer = `<H>:<cue>` - a new `chat-ok` or REPORT for the same head = a new key.
 */
export const cueOf = (c) => (c ? String(c.id ?? (Number.isFinite(ms(c.created_at)) ? ms(c.created_at) : 'x')) : 'x');

/** REPORT for Chat by an actor in the PR created AFTER the comment `since` (Dorovnání / Opravář after a review). */
export const reportAfter = (pr, mark, since, actors, sessionBots = []) => newest((pr.comments ?? []).filter((c) => byReporter(c, actors, sessionBots) && startsWith(c, mark) && ms(c.created_at) > ms(since?.created_at)));

/**
 * MODEL-USPORA-1: the facts `docsVerifyDone` / `prTestsDone` of the snapshot. Only exactly `false` (an unfinished run on the head) postpones the review;
 * no run (derived head) / unknown shape / API error = `true`, the review runs as before (no silent block).
 * POUCENI(#2228): the token of the Dispatcher may lack the Checks permission (`/check-runs` = 403 -> "done", the Reviewer started before the tests), so the workflow runs
 * (`actions/runs`, Actions: read) are read first, by the name of the WORKFLOW. A run waiting in a concurrency group is there too, it has no check run yet (#2166).
 */
export const DOCS_VERIFY_WORKFLOW = 'Docs Verify';
export const PR_TESTS_WORKFLOW = 'PR Tests';
// Port change (T94d): a project may name its workflow differently, so a fact without a workflow run falls back to the check runs by the name of the JOB (the read before #2228).
const DOCS_VERIFY_JOB_PREFIX = 'Docs Verify (';
const PR_TESTS_JOB = 'PR testy';

/** Done = every matching run is completed; null = there is no matching run. */
const doneOf = (runs, match) => {
  const own = runs.filter((r) => match(String(r?.name ?? '')));
  return own.length === 0 ? null : own.every((r) => r.status === 'completed');
};
const listOf = async (gh, path, key) => {
  try { const list = (await gh.call('GET', path))?.[key]; return Array.isArray(list) ? list : []; } catch { return []; }
};

/** One read of the workflow runs of the head for both facts; the check runs only when a fact has no workflow run. */
export async function headChecks(gh, sha) {
  // Port change (T94d): no `event=pull_request` filter - the undo task starts the PR tests of the revert PR by `workflow_dispatch` (T12b2).
  const runs = await listOf(gh, `/actions/runs?head_sha=${sha}&per_page=50`, 'workflow_runs');
  let docs = doneOf(runs, (n) => n === DOCS_VERIFY_WORKFLOW);
  let tests = doneOf(runs, (n) => n === PR_TESTS_WORKFLOW);
  if (docs === null || tests === null) {
    const jobs = await listOf(gh, `/commits/${sha}/check-runs?per_page=100`, 'check_runs');
    docs ??= doneOf(jobs, (n) => n.startsWith(DOCS_VERIFY_JOB_PREFIX));
    tests ??= doneOf(jobs, (n) => n === PR_TESTS_JOB);
  }
  return { docsVerifyDone: docs ?? true, prTestsDone: tests ?? true };
}
export const docsVerifyDone = async (gh, sha) => (await headChecks(gh, sha)).docsVerifyDone;
export const prTestsDone = async (gh, sha) => (await headChecks(gh, sha)).prTestsDone;
