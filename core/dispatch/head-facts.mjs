// Ported from <upstream> scripts/ops/lib/head-facts.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): everything EXCEPT `resolveRealHead` (that lives in core/train/real-head.mjs since T2g2b).
// Facts for the head of a PR the Dispatcher decides from (not from the order of comments). PURE functions over the PR snapshot, plus the read-only check-run helpers.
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
 * MODEL-USPORA-1: the fact `docsVerifyDone` of the snapshot. Only exactly `false` (a check run "Docs Verify (…)" of the head exists and is not `completed`) postpones the review;
 * a missing fact / API error / no check run (derived head) = the review runs as before. POUCENI(#1466): GitHub filters `check_name` by an exact match, so all runs are read and filtered by prefix.
 */
export const DOCS_VERIFY_PREFIX = 'Docs Verify (';
export const PR_TESTS_NAME = 'PR testy';
const allCompleted = (runs, match) => runs.filter((r) => match(String(r?.name ?? ''))).every((r) => r?.status === 'completed');

/** One read of the `check-runs` of the head for both. API error / unknown shape = `true` (the review runs as before, no silent block). */
export async function headChecks(gh, sha) {
  try {
    const runs = (await gh.call('GET', `/commits/${sha}/check-runs?per_page=100`))?.check_runs;
    if (!Array.isArray(runs)) return { docsVerifyDone: true, prTestsDone: true };
    const hasPrTests = runs.some((r) => r?.name === PR_TESTS_NAME);
    return {
      docsVerifyDone: allCompleted(runs, (n) => n.startsWith(DOCS_VERIFY_PREFIX)),
      prTestsDone: hasPrTests ? allCompleted(runs, (n) => n === PR_TESTS_NAME) : !(await prTestsQueued(gh, sha)), // POUCENI(#1925): the exact name "PR testy"
    };
  } catch { return { docsVerifyDone: true, prTestsDone: true }; }
}

// POUCENI(#2166): a run waiting in a concurrency group has no check run yet, so "no check run" was not "done". The second read only without the "PR testy" check run:
// an unfinished run of the workflow "PR Tests" on the head = waiting; no run / API error = done as before.
export const PR_TESTS_WORKFLOW = 'PR Tests';
async function prTestsQueued(gh, sha) {
  try {
    const runs = (await gh.call('GET', `/actions/runs?head_sha=${sha}&event=pull_request&per_page=20`))?.workflow_runs;
    return Array.isArray(runs) && runs.some((r) => r?.name === PR_TESTS_WORKFLOW && r?.status !== 'completed');
  } catch { return false; }
}
export const docsVerifyDone = async (gh, sha) => (await headChecks(gh, sha)).docsVerifyDone;
export const prTestsDone = async (gh, sha) => (await headChecks(gh, sha)).prTestsDone;
