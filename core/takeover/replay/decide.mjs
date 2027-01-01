// core/takeover/replay/decide.mjs — T94g1 (#911): what Teamwain would decide about an old PR and how that differs from what happened. PURE.
// The rules are the ones the captain uses (core/risk, core/train, core/approval); here they are only put together.
// A fact that could not be read goes to `missing` and ends as 'unknown', never as 'same'.
import { vetoMode } from '#core/approval/veto-paths.mjs';
import { isTrustedActor } from '#core/approval/review-record.mjs';
import { applyRiskGate } from '#core/risk/pr-risk.mjs';
import { isRegenPr, redCheckVerdict } from '#core/train/cli/plan-lib.mjs';
import { ensureDocsSkip } from '#core/train/train.mjs';
import { touchesWorkflows } from '#core/train/workflows-path.mjs';

/** The most serious first: this is the order of the output. */
export const RESULTS = Object.freeze(['looser', 'stricter', 'unknown', 'same']);

const ANY_CHECK = ['']; // the captain watches names by their beginning: an empty one is every check

/** Without `redCheckWatch` nobody knows which check is a test, so every check counts as one; the report says so (`notes`). */
export const watchesChecks = (cfg) => Boolean(cfg.redCheckWatch?.length);

/** @returns {'green' | 'red' | 'running' | 'none'} no successful test = 'none': the gate of Teamwain would run its own and nobody knows how it would end */
function testsOf(checks, cfg) {
  const watch = watchesChecks(cfg) ? cfg.redCheckWatch : ANY_CHECK;
  const { state } = redCheckVerdict(checks, watch);
  if (state !== 'ok') return state;
  return checks.some((c) => c.conclusion === 'success' && watch.some((w) => c.name.startsWith(w))) ? 'green' : 'none';
}

/** Must a person approve? 'veto' = the reviewer may sign instead of the person, and that signature cannot be replayed. */
function approvalOf({ risk, files }, cfg) {
  const workflows = touchesWorkflows(files);
  const waits = applyRiskGate([{ risk: risk.level, riskReasons: risk.reasons }], cfg).deferred.length > 0;
  if (!workflows && !waits) return 'none';
  return vetoMode(cfg) === 'veto' || (workflows && cfg.riskB?.workflowVeto === true) ? 'veto' : 'person';
}

/**
 * @param {object} facts `{ pull, files, risk, scope, scopeRead, labels, checks, commits }` at the moment of the merge; null = could not be read
 * @param {{ cfg: object, defaultBranch: string, stopLabels: string[] }} rules
 * @returns {{ mayMerge: 'yes' | 'no' | 'unknown', approval: 'none' | 'person' | 'veto' | 'unknown', stops: string[], missing: string[] }}
 */
export function decide({ pull, files, risk, scope, scopeRead, labels, checks, commits }, { cfg, defaultBranch, stopLabels }) {
  const stops = [];
  const missing = [];
  if (pull.head.repo?.full_name !== pull.base.repo.full_name) stops.push('fork');
  if (pull.base.ref !== defaultBranch) stops.push('otherBase');
  if (isRegenPr(pull, cfg.regenBranches)) missing.push('botPull');

  if (!labels) missing.push('labels');
  else {
    if (stopLabels.some((l) => labels.has(l))) stops.push('stopLabel');
    // The label of the reviewer counts only from a trusted account; one given by a bot after a tap needs a record signed with a key nobody has here.
    if (labels.has(cfg.labels.ready) && !isTrustedActor(labels.get(cfg.labels.ready), cfg.trust)) (labels.get(cfg.labels.ready)?.endsWith('[bot]') ? missing : stops).push('readyLabel');
  }

  if (scope.status === 'outside' && scope.mode === 'block') stops.push('scope');
  if (!scopeRead && scope.mode === 'block') missing.push('scope');

  if (!commits) missing.push('commits');
  else if (ensureDocsSkip(pull.title, commits).problem) stops.push('docsSkip');

  const tests = checks ? testsOf(checks, cfg) : null;
  if (tests === 'red') stops.push('redTests');
  else if (tests === 'running') stops.push('runningTests');
  else if (tests === 'none') missing.push('noTests');
  else if (tests === null) missing.push('tests');

  const known = files !== null && risk.level !== null;
  if (!known) missing.push('risk');
  return { mayMerge: stops.length ? 'no' : missing.length ? 'unknown' : 'yes', approval: known ? approvalOf({ risk, files }, cfg) : 'unknown', stops, missing };
}

/**
 * @param {ReturnType<typeof decide>} teamwain
 * @param {{ merged: boolean, approvals: { counts: boolean, person: boolean } | null, byTrusted: boolean | null }} reality `byTrusted` = merged by an account from `trust.actors`; null = unknown
 * @returns {{ result: string, reasons: string[] }}
 */
export function compare(teamwain, { merged, approvals, byTrusted }) {
  const { mayMerge, approval, stops, missing } = teamwain;
  // Running tests only put a PR off to the next run of the captain. The project closed it meanwhile, so nobody knows how it would end.
  const refused = stops.filter((s) => s !== 'runningTests');
  if (mayMerge === 'no' && !merged && !refused.length) return { result: 'unknown', reasons: [...stops, ...missing] };
  if (mayMerge === 'no') return { result: merged ? 'stricter' : 'same', reasons: merged ? stops : refused };
  if (mayMerge === 'unknown') return { result: 'unknown', reasons: missing };
  if (!approvals) return { result: 'unknown', reasons: ['approvals'] };
  if (approval === 'none') {
    if (!merged) return { result: 'looser', reasons: ['nothingStops'] };
    return approvals.person ? { result: 'looser', reasons: ['noPersonNeeded'] } : { result: 'same', reasons: [] };
  }
  if (approvals.counts) return merged ? { result: 'same', reasons: [] } : { result: 'looser', reasons: ['approvedNotMerged'] };
  if (approval === 'veto') return { result: 'unknown', reasons: ['veto'] };
  if (!merged) return { result: 'same', reasons: ['waitsForPerson'] };
  // A trusted account merged it without a recorded approval: a person, or an automation with the key of that person? The record does not say.
  return byTrusted === false ? { result: 'stricter', reasons: ['waitsForPerson'] } : { result: 'unknown', reasons: ['whoApproved'] };
}
