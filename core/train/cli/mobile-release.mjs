// core/train/cli/mobile-release.mjs: the release of one version of a mobile app (T95c2, #924), each step in its own job; the logic is in core/mobile/**.
//   --request  (by hand, default branch) version + what is new + the exact commit + green tests -> a pending status and ONE message with two buttons (`approve.deliver`, kind `release`). Key: yes.
//   --tap      (after a tap) everything is checked again; a final status on the commit. Output `approved`. Key: yes.
//   --tag      (same run, after an approval) checks the mark of the approval and creates the tag once. Key: yes. The only step with the right to write contents; no code of the project runs.
//   --watch    (same run) reads the checks of the build service and tells the person how each platform ended. No key. Teamwain publishes nothing; the service may upload the app to the testers or as a draft.
// Without a channel with buttons (T95c4, #936) the request is an issue and `--tap` is replaced by two steps of a run started by a comment; a project has one of the two ways, never both:
//   --check    is the comment a "yes" / "no" of a person who may approve? Reads only, says nothing. Output `proceed`. Key: no.
//   --answer   reads the same again and goes through the very same approval as a tap. Output `approved`. Key: yes. The results then come into the issue.
// Off (`mobile.release` missing or `enabled: false`) = every step ends at once. The one-time code comes only from the event file and never reaches a log, an output or a message.
import { readFileSync } from 'node:fs';
import { t, pickLanguage } from '#core/i18n/index.mjs';
import { clip } from '#core/messages/pr-ref.mjs';
import { isNo } from '#core/dispatch/approve-reply.mjs';
import { roleMembers } from '#core/approval/team.mjs';
import { tapActor } from '#core/approval/b-approval.mjs';
import { hasKey } from '#core/approval/b-approval-ok.mjs';
import { STATE, nextTag, summarize, summaryText } from '#core/mobile/index.mjs';
import { higherVersion } from '#core/mobile/tag.mjs';
import { VERSION_RE, WATCH_RUN } from '#core/mobile/constants.mjs';
import { readVersionFiles } from '#core/mobile/version-files.mjs';
import { answersByReply, releaseSettings, settingsProblems } from '#core/mobile/settings.mjs';
import { checkRunsAt, gateProblem } from '#core/mobile/gate.mjs';
import { MR_KEY_NAME, applyTap, checkApproved, parseTapInputs, readApproved, requestApproval, requestOf } from '#core/mobile/approval.mjs';
import { ANSWER_MS, answersOf, closeOlder, markLine, newerRequest, parseMark, readReply, replyCodes, tellIssue } from '#core/mobile/reply.mjs';
import { plainNames, requestIssue } from '#core/mobile/question.mjs';
import { tagsOf, whatIsNew } from '#core/mobile/news.mjs';
import { createTag, tagSha } from '#core/mobile/create-tag.mjs';
import { isDecided, watchBuild } from '#core/mobile/watch.mjs';
import { readDispatchInputs } from '#core/train/dispatch-inputs.mjs';
import { checkEnvironment } from '#core/train/workflows-path.mjs';
import { announceSettled, clientOf, loadApprove, loadNotify, makeNotify, outputsTo, parseArgs, runUrlOf, summaryTo } from './common.mjs';
import { loadTrainContext, makeRefReader } from './context.mjs';

const STEPS = ['--request', '--tap', '--tag', '--watch', '--check', '--answer'];
const WITH_KEY = ['--request', '--tap', '--tag', '--answer'];
/** The steps only the other way of answering has: never run in a project of this one. */
const FOREIGN = { buttons: ['--check', '--answer'], reply: ['--tap'] };
/** Texts that speak about a button have a twin for an answer in words. */
const REPLY_TEXTS = ['no.foreign', 'no.dead', 'no.repeated'];

const REQUEST_WORKFLOW = 'mobile-release-request.yml';

const readEvent = (env) => { try { return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')); } catch { return {}; } };

/** Only a run started by hand (`event`: or by a comment, for the answer in words) on the default branch of this very repository, never a pull request or a fork (the workflow says the same; this is the second lock). */
export function isTrustedRun(env, defaultBranch, event = 'workflow_dispatch') {
  const repo = readEvent(env).repository;
  return env.GITHUB_EVENT_NAME === event && env.GITHUB_REF === `refs/heads/${defaultBranch}` && repo?.fork === false && repo.full_name === env.GITHUB_REPOSITORY;
}

/** A repeated run keeps its number, so its button would look used, and a repeated tag would need no new approval. */
const isRepeated = (env) => String(env.GITHUB_RUN_ATTEMPT) !== '1';

const readGate = async ({ gh, settings }, sha) => gateProblem({
  checks: await checkRunsAt(gh, sha), statuses: await gh.paginate(`/commits/${sha}/statuses`, { strict: true }), tests: settings.tests, serviceApp: settings.service.app, sha,
});

/** The version to release: the given one, else the one the project files agree on. `inFiles` = what the files say (null = unclear). */
export function versionOf({ given, readings, platforms }) {
  const own = readings.filter((r) => r.field === 'version' && platforms.includes(r.platform));
  const values = [...new Set(own.map((r) => r.value))];
  const inFiles = own.length && values.length === 1 && !own.some((r) => r.problem) ? values[0] : null;
  if (given) return VERSION_RE.test(given) ? { version: given, inFiles } : { reason: 'badVersion' };
  return inFiles ? { version: inFiles, inFiles } : { reason: 'askVersion' };
}

async function request(x) {
  const { env, gh, ctx, settings, key, tr, say, summary } = x;
  if (isRepeated(env)) return say(tr('no.repeated'), 1);
  if (await isBraked(x)) return say(tr('no.brake'), 1);
  const given = String(readDispatchInputs(env.GITHUB_EVENT_PATH ?? '').version ?? '').trim();
  const sha = (await gh.call('GET', `/git/ref/heads/${ctx.defaultBranch.split('/').map(encodeURIComponent).join('/')}`)).object.sha;
  const read = makeRefReader(gh, sha);
  const files = await Promise.all(settings.versionFiles.map(async (path) => ({ path, text: await read(path) })));
  const v = versionOf({ given, readings: readVersionFiles(files), platforms: settings.platforms });
  if (v.reason) return say(tr(`no.${v.reason}`), 1);
  const gate = await readGate(x, sha);
  if (!gate.ok) return say(tr(`no.${gate.reason}`, { names: plainNames(gate.names ?? [], 200) }), 1);
  const tags = await tagsOf(gh);
  const tag = nextTag({ version: v.version, tags, pattern: settings.tagPattern });
  const { titles = [], ...news } = await whatIsNew(x, { version: v.version, tags, sha });
  const asked = { version: v.version, tag, sha, key, runId: env.GITHUB_RUN_ID, runUrl: runUrlOf(env) };
  const message = { ...news, inFiles: v.inFiles, higher: higherVersion({ version: v.version, tags, pattern: settings.tagPattern }), platforms: settings.platforms, lang: x.lang };
  if (x.byReply) return askInIssue(x, asked, { ...message, titles });
  const approve = await loadApprove(ctx.project, x.deps);
  const r = await requestApproval(gh, { ...asked, deliver: (req) => approve.deliver(req), message });
  if (r.status !== 'sent') return say(tr(`no.${r.status}`), 1);
  console.log(`request sent: ${tag} at ${sha}`);
  summary([tr('asked', { version: v.version }), ...titles.map((s) => `- \`${s}\``)].join('\n\n'));
  return 0;
}

const issueUrl = (gh, n) => `https://github.com/${gh.repo}/issues/${n}`;

/** The same request as an issue: first the issue (its number and text are a part of the codes), then the pending status. The time of the request is taken before, so no answer can be older. */
async function askInIssue(x, asked, message) {
  const { gh, key, tr, say, room } = x;
  const { version, tag, sha, runId } = asked;
  const approvers = roleMembers(x.ctx.cfg.trust, 'approvers');
  if (approvers.length === 0) return say(tr('no.nobody'), 1);
  const now = Date.now();
  const made = await gh.raw('POST', '/issues', requestIssue({ ...message, version, tag, sha, mark: markLine(key, { sha, run: runId }), approvers }));
  if (made.status === 410) return say(tr('no.noIssue'), 1);
  if ([403, 404].includes(made.status)) return say(tr('no.noIssueRight'), 1); // a workflow of the other way of answering has no right to write issues
  if (made.status !== 201 || !Number.isSafeInteger(made.data?.number)) throw new Error(`the issue was not created (HTTP ${made.status})`);
  room.issue = made.data.number;
  const r = await requestApproval(gh, { ...asked, now, codes: replyCodes(key, { issue: made.data, sha, run: runId }), deliver: async () => ({ sent: true }) });
  if (r.status !== 'sent') return say(tr(`no.${r.status}`), 1);
  room.issue = null; // the question stands alone in the issue
  const url = issueUrl(gh, made.data.number);
  await closeOlder(gh, { key, run: runId, text: tr('reply.replaced', { url }) });
  return say(tr('reply.asked', { version, url }), 0, { attention: 'waiting' });
}

/**
 * Is the platform brake pulled (an open issue with the brake label, as for the captain and the deploy window)? Then no version is asked for, approved or prepared; a build that already runs is still watched.
 * A list that cannot be read throws: the step stops and nothing starts.
 */
async function isBraked({ gh, ctx }) {
  const label = ctx.cfg.labels?.platformBrake ?? ctx.project.workflows.brakeLabel;
  return (await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(label)}`, { strict: true })).some((i) => !i.pull_request);
}

/** What changed since the request, seen from GitHub right now; null = nothing. */
async function recheck(x, { version, tag, sha, run }) {
  if (await isBraked(x)) return 'brake';
  if (!x.byReply && await newerSent(x, REQUEST_WORKFLOW, run)) return 'older';
  const cmp = await x.gh.call('GET', `/compare/${sha}...${encodeURIComponent(x.ctx.defaultBranch)}`);
  if (!['ahead', 'identical'].includes(cmp?.status)) return 'notOnMain';
  if (nextTag({ version, tags: await tagsOf(x.gh), pattern: x.settings.tagPattern }) !== tag) return 'changed';
  const gate = await readGate(x, sha);
  return gate.ok ? null : gate.reason;
}

const runsOf = async (gh, file, query) => (await gh.call('GET', `/actions/workflows/${encodeURIComponent(file)}/runs?${query}`)).workflow_runs;
/**
 * Did a later run by hand of the workflow `file` on the default branch end well? Then a newer request was most likely sent. Not surely: with the release switched off a run ends well and sends nothing, so the texts claim only the run.
 * A run that failed is not counted.
 */
const newerSent = async ({ gh, ctx }, file, run) => (await runsOf(gh, file, `event=workflow_dispatch&branch=${encodeURIComponent(ctx.defaultBranch)}&status=success&per_page=1`)).some((r) => r.id > Number(run));

/** The file of the workflow this run belongs to. */
function ownWorkflow(env) {
  const file = /\/\.github\/workflows\/([^/@]+)@/.exec(String(env.GITHUB_WORKFLOW_REF ?? ''))?.[1];
  if (!file) throw new Error('the name of the workflow is not known');
  return file;
}

/** Did an earlier run of this very workflow take the same request (`r=<run>` in its name)? `running` | `done` | null. The first one wins, so two taps at once cannot cancel each other. */
export const earlierRun = ({ gh, env }) => async (run) => {
  const earlier = (await runsOf(gh, ownWorkflow(env), 'event=workflow_dispatch&per_page=100')).filter((r) => r.id < Number(env.GITHUB_RUN_ID) && ` ${r.display_title} `.includes(` r=${run} `));
  if (earlier.length === 0) return null;
  return earlier.every((r) => r.status === 'completed') ? 'done' : 'running';
};

async function tap(x) {
  const { env, ctx, tr, say } = x;
  const inputs = readDispatchInputs(env.GITHUB_EVENT_PATH ?? '');
  if (inputs.nonce) console.log(`::add-mask::${inputs.nonce}`);
  const input = parseTapInputs(inputs);
  if (!input) { console.error('bad inputs of the tap (action, sha, run, nonce)'); return 2; }
  if (!tapActor(env, ctx.cfg.trust)) return say(tr('no.actor'), 1);
  return settle(x, input, earlierRun(x));
}

const replyOf = (x) => readReply(x.gh, { event: readEvent(x.env), actor: tapActor(x.env, x.ctx.cfg.trust), approvers: roleMembers(x.ctx.cfg.trust, 'approvers') });

/** Without the key and without a word: a comment that is no valid answer ends here, and no job with the key or with a right to write starts. */
async function check(x) {
  const a = await replyOf(x);
  console.log(a.ok ? 'an answer of a person who may approve' : `not an answer: ${a.reason}`);
  outputsTo(x.env)({ proceed: String(a.ok) });
  return 0;
}

async function answer(x) {
  const a = await replyOf(x);
  if (!a.ok) { console.log(`not an answer: ${a.reason}`); return 0; }
  const { gh, env, key, tr, say } = x;
  const { action, own, sha, run, issue } = a;
  // first the runs of the earlier answers, then what they left behind: a run that is over changes nothing any more
  const handled = await handledBy(x, a.earlier);
  const asked = requestOf(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }), run);
  if (asked?.approved && await tagSha(gh, asked.tag) !== null) return say(prepared(x, asked, own), 0, { more: true });
  if (a.closed) { console.log('nothing to do: the request is closed'); return 0; }
  if (isRepeated(env)) return say(tr('no.repeated'), 1, { more: Boolean(asked?.approved) });
  const newer = await newerRequest(gh, { key, issue, run });
  if (newer) return say(tr('reply.replaced', { url: issueUrl(gh, newer.number) }), 1);
  // the issue of a newer request may be deleted or damaged; its run is still in the list
  if (await newerSent(x, ownWorkflow(env), run)) return say(tr('reply.replacedLost'), 1);
  // approved, but no such answer is there any more: its run may still go on
  const before = asked?.approved && a.earlier.length === 0 ? 'running' : handled;
  // a "no" is read by the run of the earlier answer: before it approves, before the tag and once more after it
  if (before === 'running') return own === 'no' ? 0 : say(tr('reply.busy'), 0, { more: true });
  if (asked?.approved) return own === 'no' ? say(tr('rejected', { version: asked.version }), 0) : say(tr('reply.notBuilt', { version: asked.version }), 1); // its run ended without a tag
  return settle(x, { action, sha, run, nonce: replyCodes(key, a)[action] }, async () => before);
}

/** The tag is there: what a "no" and one more "yes" hear. */
const prepared = ({ tr, settings }, { version, tag }, own) => tr(own === 'no' ? 'reply.tooLate' : 'reply.already', { version, tag, url: settings.service.serviceUrl });

const isRunOf = (run, comment) => String(run.display_title).includes(`(c=${comment.id})`);
/** Every comment in the project makes a run of this workflow, so the runs of the answers may lie far back. GitHub lists at most 1000 of them. */
const RUN_PAGES = 10;
async function commentRuns({ gh, env }, comments) {
  const oldest = Math.min(...comments.map((c) => Date.parse(c.created_at)));
  const runs = [];
  for (let page = 1; page <= RUN_PAGES; page += 1) {
    const next = await runsOf(gh, ownWorkflow(env), `event=issue_comment&per_page=100&page=${page}`);
    runs.push(...next);
    if (next.length < 100 || Date.parse(next.at(-1).created_at) < oldest || comments.every((c) => runs.some((r) => isRunOf(r, c)))) break;
  }
  return runs;
}

/**
 * What happened to the earlier answers: `running` = one is still being handled; null = every run of theirs is over (a crashed one too), so this answer may go on: a finished run cannot approve any more,
 * a repeated one is refused, and what it did write is a final status. A run that cannot be found counts as running for a while and then as `done`: nobody takes over from it, and the text says that we do not know.
 */
async function handledBy(x, earlier) {
  if (earlier.length === 0) return null;
  const runs = await commentRuns(x, earlier);
  const states = earlier.map((c) => {
    const own = runs.filter((r) => isRunOf(r, c));
    if (own.length) return own.every((r) => r.status === 'completed') ? 'over' : 'running';
    return Date.now() - Date.parse(c.created_at) < ANSWER_MS ? 'running' : 'done';
  });
  return states.includes('running') ? 'running' : states.includes('done') ? 'done' : null;
}

/** Did a person who may approve say "no" by now? */
async function saidNo(x, issue) {
  return (await answersOf(x.gh, { issue, approvers: roleMembers(x.ctx.cfg.trust, 'approvers') })).some((c) => isNo(c.body));
}

/** The one place where an answer becomes an approval, for a button and for words. */
async function settle(x, input, usedBefore) {
  const { env, gh, tr, say, key } = x;
  const r = await applyTap(gh, { ...input, key, runId: env.GITHUB_RUN_ID, recheck: (o) => recheck(x, { ...o, run: input.run }), usedBefore });
  const approved = r.ok && r.action === 'approve';
  outputsTo(env)({ approved: String(approved) });
  if (r.ok && !x.byReply) await announceSettled({ kind: 'release', nonce: input.nonce, ctx: x.ctx, env, deps: x.deps }); // it never throws and changes nothing here
  if (r.reason === 'used') { console.log('nothing to do: this request was already answered'); return 0; }
  if (!r.ok) return say(tr('tapRefused', { why: tr(`no.${r.reason}`, { names: '' }) }), 1);
  return approved ? 0 : say(tr('rejected', { version: r.version }), 0);
}

/** Which commit this run is about; whether it was approved is read from its statuses. */
const runSha = ({ env, byReply }) => (byReply ? parseMark(readEvent(env).issue?.body) : parseTapInputs(readDispatchInputs(env.GITHUB_EVENT_PATH ?? '')))?.sha;

async function tag(x) {
  const { env, gh, key, tr, say } = x;
  if (isRepeated(env)) return say(tr('no.repeated'), 1);
  const sha = runSha(x);
  const a = sha ? checkApproved(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }), { key, sha, repo: gh.repo, runId: env.GITHUB_RUN_ID }) : { ok: false, reason: 'notApproved' };
  if (!a.ok) return say(tr(`no.${a.reason}`), 1);
  const issue = x.byReply ? await gh.call('GET', `/issues/${x.room.issue}`) : null;
  if (issue) {
    const newer = await newerRequest(gh, { key, issue, run: parseMark(readEvent(env).issue.body).run });
    if (newer) return say(tr('reply.replaced', { url: issueUrl(gh, newer.number) }), 1);
    if (await saidNo(x, issue)) return say(tr('rejected', { version: a.version }), 1); // red, so nothing is watched
  }
  if (await isBraked(x)) return say(tr('no.brake'), 1);
  const r = await createTag(gh, { tag: a.tag, sha });
  if (!r.ok) return say(tr(`no.${r.reason}`), 1);
  console.log(`tag created: ${a.tag} at ${sha}`);
  // a "no" written while the tag was being made; a reading that fails here must not hide that the tag exists
  if (issue && await saidNo(x, issue).catch(() => false)) return say(prepared(x, a, 'no'), 0, { more: true });
  return say(tr('started', { version: a.version, tag: a.tag, minutes: x.settings.startMinutes }), 0, { more: true });
}

async function watch(x) {
  const { env, gh, settings, tr, say, lang } = x;
  const sha = runSha(x);
  const a = sha ? readApproved(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }), { repo: gh.repo, runId: env.GITHUB_RUN_ID }) : { ok: false };
  if (!a.ok) return say(tr('no.notApproved'), 1);
  const names = (list) => list.map((p) => tr(`name.${p}`)).join(', ');
  const rows = await (x.deps.watchBuild ?? watchBuild)({
    settings, release: { sha, tag: a.tag, tagAt: new Date(a.at) },
    read: async () => ({ checks: await checkRunsAt(gh, sha), tagSha: await tagSha(gh, a.tag) }),
    onNotStarted: (list) => say(tr('notStarted', { platforms: names(list), minutes: settings.startMinutes, tag: a.tag, url: settings.service.serviceUrl }), 0, { more: true }),
  });
  const { platforms } = settings;
  if (platforms.some((p) => rows[p].reason === 'tagMoved')) return say(tr('tagMoved', { tag: a.tag }), 1);
  const s = summarize({ required: platforms, platforms: rows });
  const open = platforms.some((p) => !isDecided(rows[p]));
  const fell = s.failed.length > 0 || s.sharedFailed;
  const links = [...new Set(s.rows.filter((r) => r.state === STATE.failed).map((r) => rows[r.platform].url).filter(Boolean))].map((url) => tr('details', { url }));
  // While something may still run, a new request would only pay for a second build.
  const next = open ? [tr('stillOpen', { url: settings.service.serviceUrl }), tr('trial.notFollowed', { run: WATCH_RUN[x.byReply ? 'reply' : 'buttons'] })] : fell ? [tr('again')] : [];
  return say([tr('result', { version: a.version, tag: a.tag }), summaryText(s, lang), ...links, ...next, tr('nothingSent')].join('\n'), fell || s.unknown.length > 0 ? 1 : 0);
}

const RUN = { '--request': request, '--tap': tap, '--tag': tag, '--watch': watch, '--answer': answer };

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const step = STEPS.find((s) => flag(s));
  if (!step) { console.error(`usage: mobile-release ${STEPS.join(' | ')}`); return 2; }
  const key = env[MR_KEY_NAME] ?? '';
  delete env[MR_KEY_NAME];
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
  const settings = releaseSettings(ctx.project);
  if (!settings) { console.log('mobile.release is off: nothing to do'); return 0; }
  const byReply = answersByReply(ctx.project);
  if (FOREIGN[byReply ? 'reply' : 'buttons'].includes(step)) { console.log('requests are answered another way in this project: nothing to do'); return 0; }
  if (!isTrustedRun(env, ctx.defaultBranch, byReply && step !== '--request' ? 'issue_comment' : 'workflow_dispatch')) { console.error('only a run started by hand on the default branch of this repository'); return 1; }
  const lang = pickLanguage({ config: ctx.project });
  const tr = (name, vars) => t(`mobile.${name}${byReply && REPLY_TEXTS.includes(name) ? 'Reply' : ''}`, vars, lang);
  const summary = summaryTo(env);
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  // The issue of the request, when there is one: the steps after the answer write there, and a last word (`more` not set) closes it.
  const room = { issue: byReply && !['--request', '--check'].includes(step) ? readEvent(env).issue?.number : null };
  /**
   * One message to the person, the same text into the summary of the run; returns the exit code: red when the issue could not be written, so that nobody stays without an answer unnoticed.
   * Not in the job `tag`: once the tag is there, a red job would skip the watching of the build, and that is the next message the person gets.
   */
  const say = async (text, code, { more = false, attention } = {}) => {
    console.log(text);
    summary(text);
    const told = !room.issue || await tellIssue(gh, { issue: room.issue, text: `${text}\n\n${runUrlOf(env)}`, close: !more });
    await notify(text, { detail: runUrlOf(env), level: code || !told ? 'warn' : 'info', attention });
    return told || step === '--tag' ? code : 1;
  };
  const x = { env, deps, gh, ctx, settings, key, lang, tr, say, summary, byReply, room };
  if (step === '--check') return check(x);
  const problems = settingsProblems(settings);
  if (problems.length) return say([tr('setup.stop'), ...problems.map((p) => `- ${tr(`setup.${p}`)}`)].join('\n'), 1);
  if (WITH_KEY.includes(step) && !hasKey(key)) return say(tr('no.noKey'), 1);
  if (['--request', '--tap', '--answer'].includes(step)) {
    const e = await checkEnvironment(gh, { names: ctx.names, defaultBranch: ctx.defaultBranch });
    if (!e.ok) { console.log(e.reason); return say(tr('no.environment'), 1); }
  }
  try { return await RUN[step](x); } catch (err) {
    console.error(`${step} failed: ${clip(err?.message, 200)}`);
    return say(tr(step === '--watch' ? 'no.watchFailed' : 'no.failed'), 1);
  }
}
