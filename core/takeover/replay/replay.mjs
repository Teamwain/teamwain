// core/takeover/replay/replay.mjs — T94g1 (#911), T94g2 (#922): would Teamwain have decided about the old PRs of a project the same way? Asked before a project with its own automation is taken over (#901).
// Reads GitHub only (reader.mjs), writes nothing, runs nothing of the project. The title, the description and the comments of a PR are a stranger's data:
// only the rules of Teamwain read them (`Refs #N`, `touches`, `[docs-skip]`) and they never get into the output.
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { isTrustedActor } from '#core/approval/review-record.mjs';
import { isTeam, refsAuthors } from '#core/approval/team.mjs';
import { applyTestWeakening, prefetchReaders, PR_FILES_CAP } from '#core/risk/pr-risk.mjs';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';
import { checkScope, scopeConfig } from '#core/train/touches-scope.mjs';
import { missingChecks } from '#core/train/cli/plan-lib.mjs';
import { compareParts, DEFAULT_READY_PULLS, summarizeParts } from './by-part.mjs';
import { compare, decide, RESULTS, watchesChecks } from './decide.mjs';
import { createReader } from './reader.mjs';
import { approvalsAt, checksAt, labelsAt, mergedBy } from './state.mjs';

export const REPORT_VERSION = 1;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;
const PAGE = 100;
const MAX_PAGES = 30;
const SHOWN_REASONS = 3;
const MAX_REASON = 200;

/** A problem a person can solve: `code` + `vars` are the text `takeover.compare.error.<code>`. */
export class CompareError extends Error {
  constructor(code, vars = {}) {
    super(`takeover compare: ${code}`);
    Object.assign(this, { code, vars });
  }
}

/** Rules of the project from its config and the data files next to it, the same ones the captain would read. Throws when a needed one is missing. */
export function loadRules(root) {
  const project = loadProjectConfig(root);
  const train = loadProjectFile('releaseTrain', root);
  let repair = null;
  try { repair = loadProjectFile('prRepair', root); } catch { /* optional: without it only the label of the captain stops a PR */ }
  const cfg = { ...train, trust: train.trust ?? project.trust, riskB: normalizeRiskB(train) };
  return {
    cfg, root,
    readyPulls: project.takeover?.readyPulls ?? DEFAULT_READY_PULLS,
    repo: project.project.repo,
    defaultBranch: project.project.defaultBranch,
    riskConfig: loadRisk(root),
    scope: scopeConfig(cfg, undefined, root) ?? { mode: 'off', alwaysAllowed: [], autoExtend: null }, // switched off = still counted, never a reason to stop
    stopLabels: [train.labels.blocked, repair?.labels?.needsRebase, repair?.labels?.needsHuman].filter(Boolean),
  };
}

/** A finding about weakened tests quotes a line of the project: only its kind is shown. */
const safeReason = (r) => (r.startsWith('oslabení testů') ? 'oslabení testů' : r.slice(0, MAX_REASON));

const orNull = async (read) => { try { return await read(); } catch { return null; } };

/**
 * The newest closed PRs: exactly `limit` when a person asked for a number, otherwise at least DEFAULT_LIMIT and as many as it takes to find `readyPulls` MERGED ones, MAX_LIMIT at most.
 * @returns {Promise<{ pulls: object[], stoppedBy: 'all' | 'limit' | 'max' | 'enough' }>} why no more were read: there are no more, the person's number, our ceiling, or enough merged ones were found
 */
async function listPulls(gh, { limit, readyPulls }) {
  const cap = limit ?? MAX_LIMIT;
  const pulls = [];
  let merged = 0;
  for (let page = 1; ; page += 1) {
    const items = await gh.call('GET', `/pulls?state=closed&sort=created&direction=desc&per_page=${PAGE}&page=${page}`);
    for (const item of items) {
      if (pulls.length === cap) return { pulls, stoppedBy: cap < MAX_LIMIT ? 'limit' : 'max' };
      if (!limit && pulls.length >= DEFAULT_LIMIT && merged >= readyPulls) return { pulls, stoppedBy: 'enough' };
      pulls.push(item);
      if (item.merged_at) merged += 1;
    }
    if (items.length < PAGE) return { pulls, stoppedBy: 'all' };
  }
}

async function onePull(gh, number) {
  let pull;
  try { pull = await gh.call('GET', `/pulls/${number}`); } catch (err) { throw err.status === 404 ? new CompareError('notFound', { number }) : err; }
  if (!pull.closed_at) throw new CompareError('notClosed', { number });
  return [pull];
}

/** All check runs of a commit, not only the latest: a test repeated after the merge must not hide the one people saw. */
async function allCheckRuns(gh, sha) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { check_runs: items } = await gh.call('GET', `/commits/${sha}/check-runs?filter=all&per_page=${PAGE}&page=${page}`);
    out.push(...items);
    if (items.length < PAGE) return out;
  }
  throw new Error('too many check runs');
}

/**
 * Risk from the diff, as `computePrRisk` (core/risk) counts it, with two differences: the base is the commit from the time of the PR (the branch has moved since),
 * and risk B caused only by a failed read is `level: null` (the captain has to be careful, a comparison has to say it does not know).
 * Weakened tests are judged with the messages of all commits: `commits` null = some are missing, so only risk B from the files is certain.
 */
async function riskOf(gh, pull, prFiles, { compared, commits }, riskConfig) {
  if (prFiles.length >= PR_FILES_CAP) return { level: 'B', reasons: ['seznam souborů může být neúplný'] };
  const files = [...new Set(prFiles.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean))];
  const baseSha = compared?.merge_base_commit?.sha;
  let readers = null;
  if (baseSha) {
    const before = gh.failures();
    const read = await prefetchReaders(gh, { files: riskConfig.b.contentPatterns ? files : [], headSha: pull.head.sha, baseSha, riskConfig });
    if (gh.failures() === before) readers = read;
  }
  const empty = () => '';
  const byFiles = classifyRisk(files, riskConfig, readers ?? { readFile: empty, readBase: empty });
  const risk = commits ? applyTestWeakening(byFiles, prFiles, riskConfig, commits.map((c) => c.commit.message)) : byFiles;
  return (readers && commits) || risk.level === 'B' ? risk : { level: null, reasons: [] };
}

async function replayPull(gh, pull, rules) {
  const { cfg, riskConfig } = rules;
  const merged = Boolean(pull.merged_at);
  const at = pull.merged_at ?? pull.closed_at;
  const head = pull.head.sha;
  const [prFiles, compared, events, statuses, checkRuns, reviews, authors] = await Promise.all([
    orNull(() => gh.paginate(`/pulls/${pull.number}/files`)),
    orNull(() => gh.call('GET', `/compare/${pull.base.sha}...${head}`)),
    orNull(() => gh.paginate(`/issues/${pull.number}/events`, { strict: true })),
    orNull(() => gh.paginate(`/commits/${head}/statuses`, { strict: true })),
    orNull(() => allCheckRuns(gh, head)),
    orNull(() => gh.paginate(`/pulls/${pull.number}/reviews`, { strict: true })),
    refsAuthors(gh, pull.body),
  ]);

  const commits = compared && compared.commits.length === compared.total_commits ? compared.commits : null; // GitHub returns 250 at most
  const risk = prFiles ? await riskOf(gh, pull, prFiles, { compared, commits }, riskConfig) : { level: null, reasons: [] };
  const before = gh.failures();
  const { mode, alwaysAllowed, autoExtend } = rules.scope;
  const scope = prFiles
    ? { ...await checkScope({ ...gh, paginate: async () => prFiles }, pull.number, { pull, alwaysAllowed, autoExtend }), mode }
    : { status: 'unknown', outside: [], mode };
  const checks = checkRuns && statuses && checksAt({ checkRuns, statuses }, at);
  const teamwain = decide({
    pull, risk, scope,
    scopeRead: prFiles !== null && gh.failures() === before,
    files: prFiles && prFiles.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean),
    labels: events && labelsAt(events, at),
    checks,
    commits: commits && commits.map((c) => c.commit.message.split('\n')[0]),
  }, rules);
  const who = events && mergedBy(events);
  const byTrusted = who ? isTrustedActor(who, cfg.trust) : null;
  const approvals = reviews && statuses && !(authors === null && isTeam(cfg.trust)) && approvalsAt({ reviews, statuses, events: events ?? [], head, authors, trust: cfg.trust }, at);
  const reality = { merged, approvals, byTrusted };
  const { result, reasons } = compare(teamwain, reality);
  return {
    number: pull.number, merged, at, result, reasons,
    parts: compareParts(teamwain, reality, { watched: watchesChecks(cfg) }),
    missingChecks: checks ? missingChecks(checks, cfg.redCheckWatch ?? []) : [],
    recordedApproval: approvals ? approvals.counts || approvals.person : null,
    mergedByTrusted: byTrusted,
    teamwain: { risk: risk.level ?? 'unknown', riskReasons: risk.reasons.slice(0, SHOWN_REASONS).map(safeReason), approval: teamwain.approval, mayMerge: teamwain.mayMerge, scope: scope.status, outside: scope.outside.length },
  };
}

/**
 * @param {{ gh: ReturnType<typeof import('./reader.mjs').createReader>, rules: ReturnType<typeof loadRules>, limit?: number, pull?: number }} o `pull` = only this one, without a summary of the parts (one PR proves nothing about them)
 * Without `limit` enough closed PRs are read to find `readyPulls` merged ones (listPulls).
 * A PR during which the reader stopped is left out: half of its facts would look like an answer.
 */
export async function replay({ gh, rules, pull: only, limit }) {
  const rows = [];
  let [pulls, stoppedBy] = [[], null];
  try {
    if (only) pulls = await onePull(gh, only);
    else ({ pulls, stoppedBy } = await listPulls(gh, { limit, readyPulls: rules.readyPulls }));
  } catch (err) { if (!gh.stopped()) throw err; }
  const real = pulls[0]?.base.repo.default_branch;
  if (real && real !== rules.defaultBranch) throw new CompareError('defaultBranch', { config: rules.defaultBranch, real });
  for (const pull of pulls) {
    const row = await replayPull(gh, pull, rules);
    if (gh.stopped()) break;
    rows.push(row);
  }
  const complete = !gh.stopped();
  return {
    version: REPORT_VERSION, repo: rules.repo, complete, ...(only ? { pull: only } : { limit: limit ?? Math.max(DEFAULT_LIMIT, rules.readyPulls, pulls.length), stoppedBy }), found: pulls.length, calls: gh.calls(), failedReads: gh.failures(),
    notes: watchesChecks(rules.cfg) ? [] : ['noCheckWatch'],
    counts: Object.fromEntries(RESULTS.map((r) => [r, rows.filter((x) => x.result === r).length])),
    ...(only ? {} : { readyPulls: rules.readyPulls, parts: summarizeParts(rows, { readyPulls: rules.readyPulls, complete }) }),
    pulls: rows.sort((a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result) || b.number - a.number),
  };
}

/** The replay of the project in `root` with a reader of its own repository; `token` only reads. */
export async function compareProject({ root, token, limit, pull, fetchImpl, backoffMs }) {
  const rules = loadRules(root);
  return replay({ gh: createReader({ token, repo: rules.repo, fetchImpl, backoffMs }), rules, limit, pull });
}
