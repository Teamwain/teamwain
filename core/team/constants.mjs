// core/team/constants.mjs — the one place for names and limits of `teamwain team` (T8e, issue #220). Nothing here is project data.

/** GitHub repository roles, strongest first (the roles the team view maps to; no own role list). */
export const GITHUB_ROLES = Object.freeze(['admin', 'maintain', 'write', 'triage', 'read']);
/** Roles that can push to the repository = can act as a factory actor in practice. */
export const WRITE_LEVEL = Object.freeze(['admin', 'maintain', 'write']);
/** Queue states in the order of the output (ids of the work-queue data; the label text comes from `accepts('label.<id>')`). */
export const QUEUE_STATES = Object.freeze(['navrh', 'veFronte', 'pripraveno', 'bezi', 'review', 'slouceno', 'blokovano']);

/** The window of the usage section (days of the dispatch ledger). */
export const USAGE_DAYS = 7;

export const LIMITS = Object.freeze({
  maxOpenPulls: 50, // comments are read for this many open PRs (more = noted as unreadable, never silent)
  recentClosedPulls: 10, // closed PRs searched for the last `chat-ok`
  runsPerPage: 30, // workflow runs looked at for deployment approvals
  approvalRuns: 10, // of those, how many get an `/approvals` call
  maxTeams: 20, // environment-reviewer teams whose members are read
  titleWidth: 60, // PR / issue titles are cut to this many characters
  verdictWidth: 80, // first line of a review verdict
});

/** Exit codes of `teamwain team`: 0 = report without errors, 1 = differences / incomplete read, 2 = bad usage, 3 = cannot read (token, access, gh missing). */
export const EXIT = Object.freeze({ ok: 0, differences: 1, usage: 2, unreadable: 3 });
