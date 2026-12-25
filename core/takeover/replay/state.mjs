// core/takeover/replay/state.mjs — T94g1 (#911): what was true about a PR at the moment it was merged or closed. PURE functions over answers of GitHub.
// Everything newer than that moment is left out: a label added later, a check that finished later and an approval given later did not help anybody decide.
import { approvedHint } from '#core/approval/b-approval.mjs';
import { selfApproval } from '#core/approval/team.mjs';
import { isTrustedActor } from '#core/approval/review-record.mjs';
import { statusChecks } from '#core/train/cli/plan-lib.mjs';

const ms = (iso) => Date.parse(iso ?? '');
const until = (iso, at) => ms(iso) <= ms(at);

/** Events before the PR was merged or closed. Times of GitHub are whole seconds, so the order of the events decides within the last second. */
function eventsBefore(events, at) {
  const end = events.findIndex((e) => !until(e.created_at, at) || e.event === 'merged' || (e.event === 'closed' && ms(e.created_at) === ms(at)));
  return end === -1 ? events : events.slice(0, end);
}

/** Labels at the moment `at` → who added them. */
export function labelsAt(events, at) {
  const labels = new Map();
  for (const e of eventsBefore(events, at)) {
    if (e.event === 'labeled') labels.set(e.label?.name, e.actor?.login ?? null);
    if (e.event === 'unlabeled') labels.delete(e.label?.name);
  }
  return labels;
}

export const mergedBy = (events) => events.find((e) => e.event === 'merged')?.actor?.login ?? null;

/**
 * Checks of the head at the moment `at`, the newest of each name in one check suite, in the shape of check runs. A check that finished later was still running.
 * Two workflows (or push + pull_request) may have a check of the same name: a green one must not hide a red one.
 * Commit statuses are read the same way as the captain reads them (`statusChecks`).
 */
export function checksAt({ checkRuns, statuses }, at) {
  const newest = new Map();
  const keep = (key, run, time) => { if (!newest.has(key) || newest.get(key).time <= time) newest.set(key, { run, time }); };
  const runs = checkRuns.filter((r) => !r.started_at || until(r.started_at, at)).sort((a, b) => a.id - b.id);
  for (const r of runs) {
    const done = r.status === 'completed' && until(r.completed_at, at);
    keep(`run ${r.check_suite?.id ?? ''} ${r.name}`, { name: r.name, status: done ? 'completed' : 'in_progress', conclusion: done ? r.conclusion : null }, ms(r.started_at) || 0);
  }
  return [...[...newest.values()].map((x) => x.run), ...statusChecks(statusesAt(statuses, at))];
}

/** Newest first, as GitHub returns them (`approvedHint` and `statusChecks` rely on it). */
const statusesAt = (statuses, at) => statuses.filter((s) => until(s.created_at, at));

const WRITERS = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/**
 * GitHub rewrites the state of a dismissed review for good; the event says when it happened and what the review was before.
 * @returns {string | null} null = nobody knows
 */
function stateAt(review, events, at) {
  if (review.state !== 'DISMISSED') return review.state;
  const isIt = (e) => e.event === 'review_dismissed' && e.dismissed_review?.review_id === review.id;
  if (eventsBefore(events, at).some(isIt)) return 'DISMISSED';
  return events.find(isIt)?.dismissed_review.state?.toUpperCase() ?? null;
}

/**
 * Recorded approvals at the moment `at`; null = a review was dismissed and nobody knows when.
 * `counts` = Teamwain would accept it as the approval of a person (someone from `trust.actors`, this very head, not one's own task);
 * `person` = a person with write access approved the PR on GitHub, on any head.
 */
export function approvalsAt({ reviews, statuses, events, head, authors, trust }, at) {
  const last = new Map();
  for (const r of reviews.filter((x) => until(x.submitted_at, at))) {
    const state = stateAt(r, events, at);
    if (state === null) return null;
    if (state !== 'COMMENTED') last.set(r.user?.login, { ...r, state });
  }
  const approved = [...last.values()].filter((r) => r.state === 'APPROVED' && r.user?.type === 'User');
  const tap = approvedHint(statusesAt(statuses, at), { now: ms(at) });
  const accepted = (r) => r.commit_id === head && isTrustedActor(r.user.login, trust) && !selfApproval({ risk: 'B', login: r.user.login, authors, trust });
  return {
    counts: tap || approved.some(accepted),
    person: tap || approved.some((r) => WRITERS.includes(r.author_association) || isTrustedActor(r.user.login, trust)),
  };
}
