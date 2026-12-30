// Ported from <upstream> scripts/ops/lib/head-facts.mjs @ adc4f4b7d587f9ad49330146a7f6c59332001cf9 (UPSTREAM.md): everything EXCEPT `resolveRealHead` (that lives in core/train/real-head.mjs since T2g2b).
// Facts for the head of a PR the Dispatcher decides from (not from the order of comments). PURE functions over the PR snapshot, plus the read-only helpers for the runs of the head.
// 🔴 The text of comments is never used as an instruction: only the author (`actors`), the mark at the start, the SHA in the HTML mark, the time and the id decide.
// Port change (T2l2): OWNER_LOGIN (a constant upstream) = `actors` (trust.actors), the LAST parameter of every function that checks an author; an empty / missing list = nobody
// (no review, no chat-ok, no report counts, so nothing starts - never a silent guess). Everything else 1:1.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { countsAsChatOk, isEdited, isTeam } from '#core/approval/team.mjs';
import { byReporter, prBodyReport } from './session-bots.mjs';
import { DECISION_MARK } from '#core/approval/recenzent-retry.mjs';
import { accepts, markPattern, startsWithMark } from '#core/protocol/tokens.mjs';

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

/** Valid Chat marks: by an actor, start with `## RECENZE — OK`, `chat-ok:<sha of acceptShas>`, newer than the (real) head, never edited (T267). */
export const chatOksForHead = (pr, actors) => {
  const shas = acceptShasOf(pr);
  if (shas.length === 0) return [];
  const valid = (pr.comments ?? []).filter((c) => byOwner(c, actors) && startsWith(c, accepts('review.ok')) && hasMarkFor(c, 'chat-ok', shas) && after(c, pr.headDate) && !isEdited(c));
  // T8g: a team (pr.teamTrust from the snapshot, or 2+ actors) — only a reviewer who is not the author of the task; one actor = unchanged.
  const trust = pr.teamTrust ?? { actors };
  if (!isTeam(trust)) return valid;
  return valid.filter((c) => shas.some((sha) => countsAsChatOk(c, { sha, authors: pr.issueAuthors ?? null, trust })));
};

/** T267 (#1604): a `## RECENZE — OK` somebody edited after it was written. It is no review, so whoever waits for a review goes on waiting. An edited finding stays one. */
export const isEditedOk = (c) => startsWith(c, accepts('review.ok')) && isEdited(c);

/** T267: does this head have a valid positive review newer than the comment `since`? A `chat-ok`; at risk A also an unedited `schváleno` (at risk B it does not stand in for the chat-ok). */
export const approvedAfter = (pr, since, actors) => [...chatOksForHead(pr, actors), ...(pr.risk === 'A' ? reviewsForHead(pr, actors).filter((c) => startsWith(c, accepts('review.approved')) && !isEdited(c)) : [])]
  .some((c) => ms(c.created_at) > ms(since?.created_at));

/** T267: the newest edited OK written for the (real) head while the head has no valid chat-ok; null = there is nothing to replace. */
export const editedOkFor = (pr, actors) => (chatOksForHead(pr, actors).length > 0 ? null
  : newest((pr.comments ?? []).filter((c) => byOwner(c, actors) && isEditedOk(c) && after(c, pr.headDate))));

/**
 * T267: the reviews by an actor that end the waiting for a review by Chat: every one except an edited OK. At risk B with an edited OK and no valid one ONLY a finding ends it:
 * no other kind of review, known today or added later, stands in for the missing chat-ok.
 * T270 (#1618): `several` = the project has several AIs. A review that only waits ends nothing there, else nobody would learn that no AI may judge the change. One AI = unchanged.
 */
export function endingReviews(pr, actors, { several = false } = {}) {
  const reviews = (pr.comments ?? []).filter((c) => byOwner(c, actors) && startsWith(c, accepts('heading.review')) && !isEditedOk(c) && !(several && isWaitingReview(c)));
  if (pr.risk === 'A' || !editedOkFor(pr, actors)) return reviews;
  return reviews.filter((c) => startsWith(c, accepts('review.fix')));
}

// `## RECENZE — čeká na …`, `## RECENZE (Chat): čeká na nezávislou kontrolu`, `## REVIEW — pending …`: the first line itself says that the review is not finished.
// Our own heading `review.riskB` (`## RECENZE — riziko B, review dělá Chat`) only hands the work to the Chat, so it waits too; its words come from the registry.
const WAIT_START = `^\\s*(?:${markPattern('heading.review')})(?:[ \\t]*\\([^)\\n]*\\))?[ \\t]*[—–:-][ \\t]*`;
const WAIT_WORDS = 'čeká na|waiting for|waits for|pending|wartet auf';
const RISK_B_WORDS = accepts('review.riskB').map((m) => m.slice(m.indexOf('—') + 1).trim()).join('|');
const WAITING_RE = new RegExp(`${WAIT_START}(?:${WAIT_WORDS}|${RISK_B_WORDS})(?![\\p{L}\\p{N}])`, 'iu');
// `review.waitSha` and `review.dropped`: the review itself is done, only the status is missing, and an approval may follow.
const WAITS_FOR_SHA_RE = new RegExp(`${WAIT_START}(?:${WAIT_WORDS})[ \\t]+review-sha(?![\\p{L}\\p{N}])`, 'iu');
/** T270 (#1618): a review that only waits for something (an independent check, a review-sha) decides nothing yet. */
export const isWaitingReview = (c) => WAITING_RE.test(String(c?.body ?? ''));
const waitsForSha = (c) => WAITS_FOR_SHA_RE.test(String(c?.body ?? ''));

/** The newest comment by time of creation (same time → higher id); empty = null. */
export function newest(list) {
  let best = null;
  for (const c of list ?? []) {
    if (!c) continue;
    if (!best || ms(c.created_at) > ms(best.created_at) || (ms(c.created_at) === ms(best.created_at) && Number(c.id ?? 0) > Number(best.id ?? 0))) best = c;
  }
  return best;
}

/** T236: the hidden mark of the one message for a person about a stopped change (written by the Chat watch, `hlidka-chatu.md` point 3b). */
export const PERSON_TOLD_KIND = 'hlidka-clovek';

// The mark counts only where the guide writes it: alone on line 2, under a first line that is no heading. A REPORT or a review that quotes the mark is no message.
const TOLD_RE = new RegExp(`^\\s*(?!#)\\S[^\\n]*\\n[ \\t]*<!-- ${PERSON_TOLD_KIND}:([0-9a-f]{40}) -->[ \\t]*(?:\\n|$)`);
const toldShaOf = (c) => TOLD_RE.exec(String(c?.body ?? '').replace(/\r\n?/g, '\n'))?.[1] ?? null;

/** The message for a person about a change stopped on this head (any SHA of acceptShas), by an actor; null = nobody has been told yet. */
export const personToldFor = (pr, actors) => {
  const shas = acceptShasOf(pr);
  return newest((pr.comments ?? []).filter((c) => byOwner(c, actors) && shas.includes(toldShaOf(c))));
};

/** A person was told about an OLDER head and not about this one: the label from that message belongs to a version that is gone. */
export const personToldBefore = (pr, actors) => acceptShasOf(pr).length > 0 && !personToldFor(pr, actors)
  && (pr.comments ?? []).some((c) => byOwner(c, actors) && toldShaOf(c) !== null);

/**
 * T236 (#1520): the ONE condition of "needs Chat is the newest review of today's head", for the Dispatcher (`cueFor`, `stoppedCue`) and for the facts of the Chat watch.
 * `afterOk` - newer than the last chat-ok of the head (risk A and B): Chat decides about the scope. T267: also risk B whose only chat-ok was edited, in any order.
 * `stopped` - risk A without a chat-ok and without a later `## Rozhodnutí Chatu`: nothing passes without a person. Risk B or an unknown risk without any chat-ok = null.
 * T270 (#1618): with `several` AIs a later review that only waits does not hide "needs Chat", except one that waits for the review-sha. One AI = unchanged.
 * `several` comes from the caller, or from the snapshot (`pr.severalAis`) for a caller that has no settings of the Dispatcher at hand (`untoldStop`, the state).
 * @returns {{ kind: 'afterOk'|'stopped', review: object } | null}
 */
export function needsChatFor(pr, actors, mark = accepts('review.needsChat'), { several = pr?.severalAis === true } = {}) {
  if (!mark?.length) return null;
  const comments = (pr.comments ?? []).filter((c) => byOwner(c, actors));
  const review = newest(comments.filter((c) => startsWith(c, accepts('heading.review')) && !isEditedOk(c) && !(several && isWaitingReview(c) && !waitsForSha(c))));
  if (!review || !startsWith(review, mark) || !hasMarkFor(review, 'recenzent', acceptShasOf(pr))) return null;
  const ok = newest(chatOksForHead(pr, actors));
  if (ok) return ms(review.created_at) > ms(ok.created_at) ? { kind: 'afterOk', review } : null;
  if (pr.risk !== 'A') return editedOkFor(pr, actors) ? { kind: 'afterOk', review } : null;
  if (comments.some((c) => startsWith(c, DECISION_MARK) && ms(c.created_at) > ms(review.created_at))) return null;
  return { kind: 'stopped', review };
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
