#!/usr/bin/env node
// scripts/workflows/approve-pr.mjs - task `approve-pr` of `teamwain-lib-approve.yml` (T86b3, #976): a change approved in the overview is merged and published by the project itself.
//   --check   from the event only: is it an approval of a person from `trust.actors`, or one that really came from the overview (`answerable`)? Writes `proceed`; anybody else ends here without a word and without a right to write
//   --apply   reads everything again from GitHub, decides (core/approval/overview-approval.mjs), decides ONCE MORE right before the merge, merges exactly the approved version and starts the publishing
// The settings come from the checkout of the DEFAULT BRANCH, never from the change. The comment is DATA: only its hidden first line is parsed, nothing of it is run, logged or repeated.
// Without `trust.approvalAppId` nothing is ever merged. The overview promises a reason under the change, so a person outside `trust.actors` and a project that is switched off get theirs too (T86m, #1080). A refusal = one sentence under the change and nothing else changed. Logs carry only numbers and reasons, never a login or a text.
// Exit: 0 = merged, refused with a sentence, or nothing to do; 1 = something broke (merged but not published, GitHub did not answer); 2 = wrong wiring.
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dispatchCleanup, dispatchDeploy } from '#adapters/deploy-pages/lib/preview-announce.mjs';
import { approvalAppId, viaOverview } from '#core/approval/overview-app.mjs';
import { decideApproval, parseApproval } from '#core/approval/overview-approval.mjs';
import { collect } from '#core/approval/overview-facts.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { loadProjectConfig, loadProjectFile, protectedProjectPaths, projectRoot } from '#core/config/index.mjs';
import { isDirectRun } from '#core/direct-run.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { loadRiskConfig } from '#core/risk/pr-risk.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { dispatchAll } from '#core/train/after-merge.mjs';
import { convertToDraft } from '#core/train/captain.mjs';
import { afterNames } from '#core/train/names.mjs';
import { squashSubject } from '#core/train/train.mjs';
import { mergedLabelLines, syncMergedPr } from './prompt-label-sync.mjs';

/** Hidden first line of the one answer to an approval: a repeated run of the same comment finds it and does nothing. */
export const answerMark = (commentId) => `<!-- teamwain-overview-answer v1 comment=${commentId} -->`;
const MARK_READY = 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }';
/** The watcher of the default branch under its installed name; a merge by the token of the run does not start it. */
const WATCHER = 'master-health.yml';
/** What GitHub calls a person who belongs to the repository (`author_association` of the comment). */
const INSIDE = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);
const isId = (n) => Number.isSafeInteger(n) && n > 0;

const headOf = (root) => execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const quiet = (fn, other) => { try { return fn(); } catch { return other; } };

/** Which comment under which change; null = not a new comment under a change. */
function idsOf(event) {
  const [number, commentId] = [event?.issue?.number, event?.comment?.id];
  return event?.action === 'created' && event.issue?.pull_request && isId(number) && isId(commentId) ? { number, commentId } : null;
}

/**
 * Is there somebody to answer? It decides about the sentence only, never about the merge (that is `decideApproval`). A mark pasted by a stranger gets no word: anybody can write a comment, but not through our app.
 * With the approving switched off the number of the app is not known, so an app and a person of the project are asked for instead.
 */
function answerable({ comment }, trust) {
  if (parseApproval(comment.body) === null || comment.user?.type !== 'User') return false;
  const appId = approvalAppId(trust), known = isActor(comment.user.login, trust?.actors ?? []);
  if (appId !== null) return known || viaOverview(comment, appId);
  return Number.isSafeInteger(comment.performed_via_github_app?.id) && (known || INSIDE.includes(comment.author_association));
}

/** The token of the run merges without starting any workflow, so the publishing and the checks of the default branch are started here. */
async function publish(gh, { config, root, out }) {
  const branch = config.project.defaultBranch;
  const given = quiet(() => { const train = loadProjectFile('releaseTrain', root); return train.names?.afterMergeWorkflows ? afterNames(train).names.afterMergeWorkflows : null; }, null);
  const { warnings } = await dispatchAll(gh, given ?? [WATCHER], branch);
  if (warnings.length) out(`::warning::approve-pr: ${warnings.length} check(s) of the default branch did not start`);
  if (config.adapters.deploy !== 'pages') return 'done'; // another way of deploying keeps its own window and its own approval
  // T185 (#1391): the pictures of this change become the state "now" of the next one. It never decides about the result: a project of an older version has no such workflow.
  try { await dispatchCleanup(gh, branch); } catch (e) { if (e?.status !== 404) out(`::warning::approve-pr: the pictures of the current state were not renewed (HTTP ${e?.status ?? '?'}), the weekly run will do it`); }
  try { await dispatchDeploy(gh, branch); return 'donePublishing'; } catch { return 'publishFailed'; }
}

/**
 * One request, never repeated. `sha` = GitHub itself refuses when anything was added to the change since the last read. A lost answer is confirmed by reading the change;
 * a refusal of a change that is merged by then means another run did it, and that run also publishes.
 * @returns {Promise<{ result: 'merged'|'already'|'refused'|'unknown', commit?: string }>}
 */
async function merge(gh, number, sha, title) {
  let status = 0;
  try {
    const r = await gh.raw('PUT', `/pulls/${number}/merge`, { sha, merge_method: 'squash', commit_title: squashSubject(title, number), commit_message: '' });
    if (r.status === 200) return { result: 'merged', commit: r.data?.sha };
    status = r.status;
  } catch { /* no answer */ }
  const lost = status === 0 || status >= 500;
  try {
    const pr = await gh.call('GET', `/pulls/${number}`);
    if (pr.merged === true && pr.head.sha === sha) return lost ? { result: 'merged', commit: pr.merge_commit_sha } : { result: 'already' };
  } catch { return { result: lost ? 'unknown' : 'refused' }; }
  return { result: lost ? 'unknown' : 'refused' };
}

async function apply({ gh, config, root, ids, out, say, wait, now, readHead, trialBuild }) {
  const { number, commentId } = ids;
  const branch = config.project.defaultBranch;
  const o = {
    ...ids, repo: config.project.repo, defaultBranch: branch, trust: config.trust, office: config.office, settingsSha: quiet(() => readHead(root)),
    settingsPaths: protectedProjectPaths(root), riskConfig: loadRiskConfig(() => loadRisk(root)),
  };
  const facts = await collect(gh, o, { now, wait });
  if (facts.pr?.merged === true) { out(`approve-pr: #${number} is merged already, nothing to do`); return 0; }
  if (!Array.isArray(facts.comments)) { out(`::error::approve-pr: #${number}: the comments cannot be read, nothing changed`); return 1; }
  if (facts.comments.some((c) => c.user?.login === INSTALL_BOT_LOGIN && String(c.body ?? '').startsWith(answerMark(commentId)))) { out(`approve-pr: #${number}: this approval was answered already`); return 0; }

  let drafted = false; // true = we took the change out of the draft state, so a refusal must put it back
  const refuse = async (reason) => {
    if (drafted) { try { await convertToDraft(gh, { ...facts.pr, draft: false }); } catch { out(`::warning::approve-pr: #${number} could not be put back to a draft`); } }
    out(`approve-pr: #${number} not merged (${reason})`);
    await say(number, commentId, 'no', { why: `overview.why.${reason}` });
    return 0;
  };
  const verdict = decideApproval(facts, { trialBuild });
  if (!verdict.ok) return refuse(verdict.reason);
  if (facts.pr.draft) {
    drafted = true;
    try { await gh.graphql(MARK_READY, { id: facts.pr.node_id }); } catch { return refuse('merge'); }
  }
  const latest = await collect(gh, o, { before: facts, now, wait });
  const final = decideApproval(latest, { trialBuild });
  if (!final.ok) return refuse(final.reason);
  if (latest.pr.draft) return refuse('merge');
  const merged = await merge(gh, number, final.sha, latest.pr.title);
  if (merged.result === 'already') { out(`approve-pr: #${number} was merged by somebody else meanwhile, nothing to do`); return 0; }
  if (merged.result === 'unknown') { await refuse('broken'); return 1; }
  if (merged.result !== 'merged') return refuse('merge');
  out(`approve-pr: #${number} merged at ${final.sha.slice(0, 8)}`);

  const result = await publish(gh, { config, root, out });
  const cfg = quiet(() => loadWorkQueue(root), null);
  if (cfg) for (const line of mergedLabelLines(await syncMergedPr({ gh, n: number, cfg, merged: { ...latest.pr, merge_commit_sha: merged.commit }, defaultBranch: branch, lang: pickLanguage({ config }) }))) out(line);
  await say(number, commentId, result);
  return result === 'publishFailed' ? 1 : 0;
}

/** @param {{ env?: object, argv?: string[], client?: object, out?: (line: string) => void, wait?: Function, now?: () => number, readHead?: Function, trialBuild?: object|null }} o the last five are injected by the tests */
export async function run({ env = process.env, argv = process.argv.slice(2), client, out = console.log, wait, now = Date.now, readHead = headOf, trialBuild } = {}) {
  const fail = (msg) => { out(`::error::approve-pr: ${msg}`); return 2; };
  const mode = argv.length === 1 ? argv[0] : null;
  if (!['--check', '--apply'].includes(mode)) return fail('exactly one of --check | --apply');
  const root = projectRoot(env);
  const config = quiet(() => loadProjectConfig(root), null);
  if (!config) return fail('teamwain.config.json of the default branch cannot be read');
  const proceed = (yes) => { if (mode === '--check' && env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `proceed=${yes}\n`); return 0; };
  if (approvalAppId(config.trust) === null) out('approve-pr: approving from the overview is switched off (no trust.approvalAppId)');
  const { repo } = config.project;
  if (String(env.GITHUB_REPOSITORY ?? '').toLowerCase() !== repo.toLowerCase()) return fail('this run is in another repository than the settings');
  const event = quiet(() => JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8')), null);
  if (!event) return fail('the event (GITHUB_EVENT_PATH) cannot be read');
  const ids = idsOf(event);
  if (ids === null || !answerable(event, config.trust)) { out('approve-pr: not an approval to answer'); return proceed(false); }
  if (mode === '--check') { out(`approve-pr: #${ids.number}: an approval to check`); return proceed(true); }

  if (!client && !env.GH_TOKEN) return fail('GH_TOKEN is missing');
  const gh = client ?? ghClient({ token: env.GH_TOKEN, repo });
  const lang = pickLanguage({ config });
  const tr = (key) => t(`approval.${key}`, {}, lang);
  const say = async (number, commentId, key, { why } = {}) => {
    const text = t(`approval.overview.${key}`, why ? { why: tr(why) } : {}, lang);
    try { await gh.call('POST', `/issues/${number}/comments`, { body: `${answerMark(commentId)}\n${text}` }); } catch (e) { out(`::warning::approve-pr: the answer cannot be written (HTTP ${e?.status ?? '?'})`); }
  };
  try { return await apply({ gh, config, root, ids, out, say, wait, now, readHead, trialBuild }); } catch (e) {
    out(`::error::approve-pr: #${ids.number}: stopped (HTTP ${e?.status ?? '?'})`);
    await say(ids.number, ids.commentId, 'no', { why: 'overview.why.broken' });
    return 1;
  }
}

if (isDirectRun(import.meta.url)) process.exitCode = await run();
