// core/approval/overview-approval.mjs — T86b3 (#976, design #791 parts 3-5): may a change approved in the overview be merged? PURE: comment + state of the change -> yes, or the reason why not.
// Our server only writes the comment "this person approved this version"; the project checks everything again here. Every fact comes from the GitHub API or from the default branch, none from the text of a person.
// 🔴 FAIL CLOSED: a condition holds only when it is exactly `true`. A missing, unreadable or odd fact is a "no"; no reason carries a text of the comment.
import { AI_CONTROL_PATHS } from '#core/risk/risk.mjs';
import { PR_TESTS_CHECK } from '#core/github/ruleset.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { reviewState, testsState } from '#core/ui/pulpit.mjs';
import { approvalAppId, viaOverview } from './overview-app.mjs';
import { hasRole } from './team.mjs';

/** Start of the hidden first line; the workflow looks for it before it starts a runner. */
export const OVERVIEW_MARK = '<!-- teamwain-overview-approve v1 ';
const MARK_RE = /^<!-- teamwain-overview-approve v1 pr=([1-9]\d{0,8}) sha=([0-9a-f]{40}) -->(?:\n|$)/;
const SHA_RE = /^[0-9a-f]{40}$/;
/** An approval is used at once; a repeated old run never merges. A small shift of the clocks is not a comment from the future. */
export const FRESH_MS = 15 * 60 * 1000;
export const CLOCK_SHIFT_MS = 2 * 60 * 1000;
/** `GET /compare` lists at most this many files; as many = the list may be cut off. */
export const COMPARE_FILES_CAP = 300;
/** A list of GitHub is read as one full page; more = something may be unread. */
export const PAGE = 100;

/** The comment the server writes (T86b4). `text` = the sentence people see. */
export const approvalBody = ({ number, sha, text }) => `${OVERVIEW_MARK}pr=${number} sha=${sha} -->\n${text}`;
/** @returns {{ number: number, sha: string } | null} which version of which change the comment names; proves nothing by itself */
export function parseApproval(body) {
  const m = MARK_RE.exec(String(body ?? '').replace(/\r\n?/g, '\n'));
  return m && { number: Number(m[1]), sha: m[2] };
}

const PROTECTED = Object.freeze(['.github', '.github/**', '.claude', '.claude/**', '.teamwain', '.teamwain/**', ...AI_CONTROL_PATHS]);
/** Does a file belong to what steers the project (`settings` = `protectedProjectPaths`)? Letter case never helps to get around it. */
export function touchesControl(files, settings) {
  const res = [...PROTECTED, ...settings].map((g) => globToRegExp(g, { ignoreCase: true }));
  return files.flatMap((f) => [f.filename, f.previous_filename]).some((p) => p !== undefined && res.some((re) => re.test(p)));
}

/** Everything ran to the end and nothing failed, and the tests of the change themselves passed in GitHub Actions. */
function testsGreen({ checks, statuses, runs }) {
  const whole = (list, total) => Array.isArray(list) && Number.isInteger(total) && total === list.length && total <= PAGE;
  if (!whole(checks?.check_runs, checks?.total_count) || !whole(statuses?.statuses, statuses?.total_count) || !whole(runs?.workflow_runs, runs?.total_count)) return false;
  if (testsState(checks.check_runs) !== 'ok') return false;
  if (!checks.check_runs.some((r) => r.name === PR_TESTS_CHECK && r.app?.slug === 'github-actions' && r.status === 'completed' && r.conclusion === 'success')) return false;
  return statuses.statuses.every((s) => s.state === 'success') && runs.workflow_runs.every((r) => r.status === 'completed');
}

/** reason -> what must hold, in the order a person would ask. `f` = the facts of `collect` (overview-facts.mjs), `a` = the parsed approval. */
const CONDITIONS = Object.freeze({
  off: (f) => approvalAppId(f.trust) !== null,
  mark: (f, a) => a.number === f.number && f.comment.id === f.commentId && f.comment.issue_url.toLowerCase().endsWith(`/repos/${f.repo}/issues/${f.number}`.toLowerCase()),
  app: (f) => viaOverview(f.comment, approvalAppId(f.trust)),
  person: (f) => f.comment.user.type === 'User' && hasRole(f.comment.user.login, 'approvers', f.trust), // the role is always a part of `trust.actors`
  access: (f) => f.access.user.login === f.comment.user.login && ['admin', 'write'].includes(f.access.permission),
  edited: (f) => typeof f.comment.created_at === 'string' && f.comment.created_at === f.comment.updated_at,
  fresh: (f) => { const age = f.now - Date.parse(f.comment.created_at); return age >= -CLOCK_SHIFT_MS && age <= FRESH_MS; },
  open: (f) => f.pr.number === f.number && f.pr.state === 'open' && f.pr.merged === false,
  here: (f) => f.pr.base.ref === f.defaultBranch && [f.pr.base, f.pr.head].every((s) => s.repo.full_name.toLowerCase() === f.repo.toLowerCase()),
  version: (f, a) => f.pr.head.sha === a.sha && f.readSha === a.sha, // `readSha` = the version the tests below were read for
  // the settings, the list of people and the risk rules this run reads are those of the newest default branch
  moved: (f) => SHA_RE.test(f.mainSha) && f.mainSha === f.settingsSha,
  files: (f, a) => f.change.sha === a.sha && f.change.mainSha === f.mainSha && f.change.files.length > 0 && f.change.files.length < COMPARE_FILES_CAP
    && f.change.files.length === f.pr.changed_files && f.change.files.every((x) => typeof x.filename === 'string'),
  protected: (f) => !touchesControl(f.change.files, f.settingsPaths),
  risk: (f) => f.change.risk.level === 'A',
  tests: (f) => testsGreen(f),
  review: (f, a) => reviewState(f.comments, { sha: a.sha, trust: f.trust, authors: f.authors }) === 'ok',
  conflict: (f) => f.pr.mergeable === true,
});
export const REASONS = Object.freeze(Object.keys(CONDITIONS));

/** @returns {{ ok: true, sha: string } | { ok: false, reason: string }} the first condition that does not hold; `sha` = the only version that may be merged */
export function decideApproval(facts) {
  let approval = null;
  for (const reason of REASONS) {
    let holds = false;
    try {
      approval ??= parseApproval(facts.comment?.body);
      holds = CONDITIONS[reason](facts, approval);
    } catch { /* a missing fact */ }
    if (holds !== true) return { ok: false, reason };
  }
  return { ok: true, sha: approval.sha };
}
