// core/train/cli/mobile-trial.mjs: the version is with the testers, a person tries it and answers once (T95d1, #925). Each step in its own job; the logic is in core/mobile/trial.mjs.
//   --look    did the finished run approve a version? Reads only, says nothing: a run started by a comment of anybody ends here. Output `proceed`. Key: no.
//   --open    (after the run that watched the build) reads the checks of the build service again and opens ONE issue for every platform that is with the testers or uploaded as a draft; repeated, a new one only in place of an issue whose text somebody changed. Key: yes.
//   --check   is the comment a "yes", a fault or a word that counts for nothing, of a person who may approve? Reads only, says nothing. Output `proceed`. Key: no.
//   --answer  reads the same again: "yes" = ready to be sent (nothing is sent), a fault = this version goes no further and a task to fix it is made (one for each trial), a word that counts for nothing = an advice how to answer (once; an edited comment always). Key: yes.
//   --remind  (a step of the morning summary, `teamwain-lib-night-summary.yml`) one reminder under a trial nobody answered, never a second one. Key: no.
// The same for both ways of approving a release (buttons, an issue). There is no step that creates a tag, starts a build or sends anything to a store. Off (`mobile.release`) = every step ends at once.
import { readFileSync } from 'node:fs';
import { t, pickLanguage } from '#core/i18n/index.mjs';
import { clip } from '#core/messages/pr-ref.mjs';
import { isPersonal } from '#core/dispatch/approve-reply.mjs';
import { roleMembers } from '#core/approval/team.mjs';
import { tapActor } from '#core/approval/b-approval.mjs';
import { hasKey } from '#core/approval/b-approval-ok.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { STATE, stateFromChecks } from '#core/mobile/index.mjs';
import { MR_KEY_NAME, checkApproved, readApproved } from '#core/mobile/approval.mjs';
import { tagSha } from '#core/mobile/create-tag.mjs';
import { checkRunsAt } from '#core/mobile/gate.mjs';
import { tagsOf, whatIsNew } from '#core/mobile/news.mjs';
import { plain } from '#core/mobile/question.mjs';
import { answersOf, byBot, closeOlder, newerRequest, parseMark, readReply, tellIssue } from '#core/mobile/reply.mjs';
import { releaseSettings } from '#core/mobile/settings.mjs';
import { CLOSED_MARK, HINT_MARK, REMIND_AFTER_MS, REMIND_MARK, TRIAL_MARK, askTrial, checkTrial, confirmTrial, faultOf, isFault, issuesOf, lostReply, needsReminder, parseTrial, refuseTrial, trialKind, trialLine, trialOf } from '#core/mobile/trial.mjs';
import { askedKey, faultTask, faultWords, isTaskOf, trialIssue, whereKey } from '#core/mobile/trial-text.mjs';
import { checkEnvironment } from '#core/train/workflows-path.mjs';
import { clientOf, loadNotify, makeNotify, outputsTo, parseArgs, runUrlOf, summaryTo } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { isTrustedRun } from './mobile-release.mjs';

const EVENTS = { '--look': 'workflow_run', '--open': 'workflow_run', '--check': 'issue_comment', '--answer': 'issue_comment', '--remind': 'schedule' };
const WITH_KEY = ['--open', '--answer'];
/** What the person hears when the step stops on an error; the others stay silent (a red run). */
const SPEAKS = { '--open': 'trial.openFailed', '--answer': 'trial.failed' };
/** Two faults written right after each other run side by side: the later one gives the earlier one this long to make the task. */
const TASK_ROUNDS = 6;
const TASK_WAIT_MS = 10_000;
/** A fault whose comment GitHub does not show in the list yet is looked for again. */
const COMMENT_ROUNDS = 4;
const COMMENT_WAIT_MS = 5000;
/** The first line of the issue until its number is known; it is no request. A run that crashes there leaves it, and the repeated run finds it by it. */
const draftLine = (mark) => `${TRIAL_MARK} preparing platform=${mark.platform} run=${mark.run} -->`;
const READY = [STATE.testers, STATE.draft];

const statusesAt = (gh, sha) => gh.paginate(`/commits/${sha}/statuses`, { strict: true });
const issueUrl = (gh, n) => `https://github.com/${gh.repo}/issues/${n}`;
const quietly = (why) => { console.log(`nothing to do: ${why}`); return 0; };

/** The commit the finished run was about, from its name (`run-name` of our two workflows; numbers and a commit only). It proves nothing: the approval of that very run is checked on the commit. */
async function releasedSha(gh, run) {
  const name = String(run?.display_title ?? '');
  const sha = / sha=([0-9a-f]{40})$/.exec(name)?.[1];
  const issue = / \(answer in #([1-9]\d{0,9})\) \(c=\d+\)$/.exec(name)?.[1];
  return sha ?? (issue ? parseMark((await gh.call('GET', `/issues/${issue}`)).body)?.sha : undefined);
}

/** Without the key and without a word: whether the finished run approved a version. Most of these runs are comments that approved nothing. */
async function look({ gh, env, event }) {
  const run = event.workflow_run;
  const sha = await releasedSha(gh, run);
  const ok = Boolean(sha) && readApproved(await statusesAt(gh, sha), { repo: gh.repo, runId: run.id }).ok;
  console.log(ok ? 'the run approved a version' : 'the run approved no version');
  outputsTo(env)({ proceed: String(ok) });
  return 0;
}

async function open(x) {
  const { gh, key, settings, event, approvers } = x;
  const run = event.workflow_run;
  const sha = await releasedSha(gh, run);
  if (!sha) return quietly('the run was no answer to a release');
  const statuses = await statusesAt(gh, sha);
  const a = checkApproved(statuses, { key, sha, repo: gh.repo, runId: run.id, ttl: Infinity });
  if (!a.ok) return quietly('the run approved no version');
  const release = { sha, tag: a.tag, tagAt: new Date(a.at), tagSha: await tagSha(gh, a.tag) };
  const checks = await checkRunsAt(gh, sha);
  const ready = settings.platforms.map((platform) => ({ platform, state: stateFromChecks({ checks, platform, release, settings: settings.service }).state })).filter((r) => READY.includes(r.state));
  if (ready.length === 0) return quietly('no platform is with the testers');
  if (approvers.length === 0) return x.say(x.tr('no.nobody'), 1);
  const news = await whatIsNew(x, { version: a.version, tags: await tagsOf(gh), sha });
  let code = 0;
  for (const r of ready) { // each platform alone: a failure of one never hides the other
    const mark = { platform: r.platform, sha, run: String(run.id) };
    try {
      const asked = trialOf(statuses, mark);
      // asked about already: once more only when it still waits and the text of its issue was changed (or the issue is gone), so that no answer there can count
      const known = asked ? await trialIssues(x, { statuses, mark, since: new Date(a.at).toISOString() }) : null;
      if (known && (!asked.waiting || known.intact)) { quietly(`${r.platform} was already asked about`); continue; }
      code = Math.max(code, await openOne(x, { ...news, ...r, mark, version: a.version, tag: a.tag, at: a.at, spoiled: known?.own ?? [] }));
    } catch (err) {
      console.error(`${r.platform}: ${clip(err?.message, 200)}`);
      code = await x.say(x.tr('trial.notOpened', { version: a.version, platform: x.tr(`name.${r.platform}`) }), 1);
    }
    x.room.issue = null;
  }
  return code;
}

const trialIssues = async ({ gh, key }, { statuses, mark, since }) => issuesOf(await gh.paginate(`/issues?state=all&since=${encodeURIComponent(since)}`, { strict: true }), statuses, { key, mark });

/** The text of the issue was changed, so no "yes" in it can count: where to go on. The new issue when there is one already, else the run that makes it when it is repeated. */
async function goOn(x, { statuses, mark, url }) {
  // counted from the request, not from this issue: a copy is younger than the original
  const since = new Date((Number(trialOf(statuses, mark).t) - 3600) * 1000).toISOString();
  const { intact } = await trialIssues(x, { statuses, mark, since });
  return intact ? `${x.tr('trial.no.replaced')} ${issueUrl(x.gh, intact.number)}` : x.tr('trial.no.changed', { url });
}

async function openOne(x, { mark, at, spoiled, ...o }) {
  const { gh, key, tr, say, room, approvers, lang } = x;
  const kind = trialKind(mark.platform);
  // a repeated look at an old release must not take the place of a newer one
  if (await newerRequest(gh, { key, issue: { created_at: new Date(at).toISOString() }, run: mark.run, kind })) return quietly('a newer version is already being tried');
  const made = await gh.raw('POST', '/issues', trialIssue({ ...o, line: draftLine(mark), sha: mark.sha, approvers, lang }));
  if (made.status === 410) return say(tr('trial.noIssues'), 1);
  if (made.status !== 201 || !Number.isSafeInteger(made.data?.number)) throw new Error(`the issue was not created (HTTP ${made.status})`);
  room.issue = made.data.number;
  // the hidden line names its own issue, so it is written only when the number is known; the status then holds the final text
  const line = trialLine(key, { ...mark, number: made.data.number });
  const issue = await gh.call('PATCH', `/issues/${made.data.number}`, { body: made.data.body.replace(draftLine(mark), () => line) });
  await askTrial(gh, { key, mark, version: o.version, tag: o.tag, issue, url: runUrlOf(x.env) });
  if (trialOf(await statusesAt(gh, mark.sha), mark)?.state === 'failure') { // a fault was written meanwhile (a repeated run): it stays the last status too
    await refuseTrial(gh, { mark, url: runUrlOf(x.env) });
    return say(tr('trial.faultBefore', { version: o.version, platform: tr(`name.${mark.platform}`) }), 0);
  }
  room.issue = null; // the question stands alone in the issue
  const url = issueUrl(gh, made.data.number);
  for (const old of spoiled) if (old.state === 'open') await tellIssue(gh, { issue: old.number, text: `${tr('trial.no.replaced')} ${url}`, close: true });
  await closeOlder(gh, { key, run: mark.run, kind, text: tr('trial.replaced', { url }) });
  try { // what an earlier run of this very trial left half-made; never our own issue: the list may still show the text it had before the signed line
    for (const i of await gh.paginate('/issues?state=open', { strict: true })) if (i.number !== made.data.number && byBot(i) && String(i.body).startsWith(draftLine(mark))) await tellIssue(gh, { issue: i.number, text: `${tr('trial.no.replaced')} ${url}`, close: true });
  } catch (err) { console.log(`::warning::half-made issues were not closed (HTTP ${err?.status ?? '?'})`); }
  return say([tr(askedKey(o.state), { version: o.version, platform: tr(`name.${mark.platform}`), url }), tr(whereKey(o.state, mark.platform))].join('\n'), 0, { attention: 'waiting' });
}

const whoOf = (x) => ({ event: x.event, actor: tapActor(x.env, x.ctx.cfg.trust), approvers: x.approvers });
const replyOf = (x) => readReply(x.gh, { ...whoOf(x), parse: parseTrial, refuses: isFault, keepEdited: true });

/** Is the comment of this event, as GitHub sent it, a fault written by the person who may approve and started this run? */
function isOwnFault(x) {
  const { event, actor, approvers } = whoOf(x);
  return event.action === 'created' && isFault(event.comment?.body) && isPersonal({ ...event.comment, updated_at: event.comment.created_at }, approvers) && event.comment.user.login === actor && byBot(event.issue);
}

/** The comment as an answer (`a`) or as a word that counts for nothing (`lost`). `missing` = a fault that came with the event but is not among the comments, not even after a while: it must never end quietly. */
async function readWords(x) {
  const sleep = x.deps.sleep ?? ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  for (let round = 1; ; round += 1) {
    const a = await replyOf(x);
    const lost = a.ok ? null : await lostReply(x.gh, whoOf(x));
    if (a.ok || lost || !isOwnFault(x)) return { a, lost, missing: false };
    if (round >= COMMENT_ROUNDS) return { a, lost, missing: true };
    await sleep(COMMENT_WAIT_MS);
  }
}

/** Without the key and without a word: a comment of anybody else ends here, and no job with the key or with a right to write starts. */
async function check(x) {
  const { a, lost, missing } = await readWords(x);
  if (missing) { console.error('a fault was reported but its comment cannot be read: look into the issue and write it again'); return 1; }
  console.log(a.ok ? 'an answer of a person who may approve' : lost ? `a word of a person who may approve that does not count: ${lost.kind}` : `not an answer: ${a.reason}`);
  outputsTo(x.env)({ proceed: String(a.ok || Boolean(lost)) });
  return 0;
}

/** The person wrote something that does not count, so they hear what to do: once under a trial that still waits, and after an edited comment always, with the truth about the version. */
async function hint(x, reason, lost) {
  const { gh, key, tr } = x;
  if (lost?.kind === 'orphan') return x.say(tr('trial.no.noTrial'), 1);
  const statuses = lost && await statusesAt(gh, lost.mark.sha);
  const asked = lost && checkTrial(statuses, { key, ...lost });
  // a copy of the line in another issue: whatever is written here stops and confirms nothing
  if (lost && lost.kind !== 'closed' && asked.reason === 'changed' && !asked.signed) return x.say(await goOn(x, { ...lost, statuses, url: asked.url }), 1);
  if (lost?.kind === 'edited' && asked.state !== 'pending') {
    const named = { version: asked.version, platform: tr(`name.${lost.mark.platform}`) };
    const text = { success: 'trial.editedConfirmed', failure: 'trial.editedStopped' }[asked.state];
    return x.say(text ? tr(text, named) : tr(`trial.no.${asked.reason}`), asked.state === 'failure' ? 0 : 1, { more: true });
  }
  if (asked?.state !== 'pending') return quietly(`not an answer: ${reason}`);
  let text = `${HINT_MARK}\n${tr('trial.hint')}`;
  if (lost.kind === 'closed') {
    // closed because a newer version took its place: the issue says so already
    if (await newerRequest(gh, { key, issue: lost.issue, run: lost.mark.run, kind: trialKind(lost.mark.platform) })) return quietly('a newer version is already being tried');
    text = `${CLOSED_MARK}\n${asked.ok ? tr('trial.closed') : await goOn(x, { ...lost, statuses, url: asked.url })}`;
  }
  return await tellIssue(gh, { issue: lost.issue.number, text, close: false }) ? 0 : 1;
}

async function answer(x) {
  const { gh, env, key, tr, say } = x;
  const { a, lost, missing } = await readWords(x);
  if (missing) return say(tr('trial.failed'), 1, { more: true });
  if (!a.ok) return hint(x, a.reason, lost);
  if (String(env.GITHUB_RUN_ATTEMPT) !== '1') return say(tr('trial.repeated'), 1, { more: true });
  const { mark, issue } = a;
  const statuses = await statusesAt(gh, mark.sha);
  const asked = checkTrial(statuses, { key, mark, issue });
  // whoever changed the text of the issue, a fault still stops the version: which one is read from the commit, and the hidden line is signed
  if (!asked.ok && !asked.signed) return say(asked.reason === 'changed' ? await goOn(x, { statuses, mark, url: asked.url }) : tr(`trial.no.${asked.reason}`), 1);
  const named = { version: asked.version, platform: tr(`name.${mark.platform}`), tag: asked.tag };
  if (a.own === 'no') return fault(x, a, named);
  const url = runUrlOf(env);
  if (a.action === 'reject' || asked.state === 'failure') { // also a fault whose own run failed
    if (asked.state !== 'failure') await refuseTrial(gh, { mark, url });
    return say(tr('trial.faultBefore', named), 0);
  }
  const confirmed = (state) => say([tr('trial.confirmed', named), tr(`${mark.platform}.${state}`), tr('trial.nothingSent')].join('\n'), 0);
  if (asked.state === 'success') return confirmed(STATE.toSubmit); // an earlier run wrote it and did not get to say it
  if (!asked.ok) return say(await goOn(x, { statuses, mark, url: asked.url }), 1);
  if (a.edited) return say(tr('trial.failed'), 1, { more: true }); // the text is the right one again, but it was another one when the person answered
  const newer = await newerRequest(gh, { key, issue, run: mark.run, kind: trialKind(mark.platform) });
  if (newer) return say(tr('trial.replaced', { url: issueUrl(gh, newer.number) }), 1);
  if (await tagSha(gh, asked.tag) !== mark.sha) return say(tr('tagMoved', { tag: asked.tag }), 1);
  const state = await confirmTrial(gh, { key, mark, version: asked.version, tag: asked.tag, runId: env.GITHUB_RUN_ID, url });
  // a fault written meanwhile (its comment, or already its status): its own run makes the task, but whichever status came last, the version must not stay confirmed
  if (trialOf(await statusesAt(gh, mark.sha), mark)?.state === 'failure' || (await answersOf(gh, { issue, approvers: x.approvers, refuses: isFault })).some((c) => isFault(c.body))) {
    await refuseTrial(gh, { mark, url });
    return say(tr('trial.faultBefore', named), 0);
  }
  return confirmed(state);
}

/** The task of this trial, when it was made already. `earlier` = another fault was written before, so its run may be making it right now. */
async function taskOf({ gh, deps }, issue, earlier) {
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  for (let round = 0; ; round += 1) {
    const list = await gh.paginate(`/issues?state=all&since=${encodeURIComponent(issue.created_at)}`, { strict: true });
    const found = list.find((i) => byBot(i) && isTaskOf(i.body, issue.number));
    if (found || !earlier || round >= TASK_ROUNDS) return found ?? null;
    await sleep(TASK_WAIT_MS);
  }
}

/** First the version is stopped, then the task is made: a failure in between leaves it stopped. One trial has one task; what a later fault says is added to it. */
async function fault(x, { mark, issue, earlier }, named) {
  const { gh, tr, say, event, env, lang } = x;
  await refuseTrial(gh, { mark, url: runUrlOf(env) });
  let task = null;
  try {
    const words = faultOf(event.comment.body);
    const known = await taskOf(x, issue, earlier.some((c) => isFault(c.body)));
    if (known) {
      const at = { ...named, url: issueUrl(gh, known.number) };
      const closed = known.state !== 'open';
      const written = !words || await tellIssue(gh, { issue: known.number, text: faultWords(words, lang).join('\n\n'), close: false });
      if (!(closed ? await reopen(x, known) : true) || !written) return say(tr('trial.faultNotAdded', at), 1);
      return say(tr(closed ? 'trial.faultReopened' : 'trial.faultKnown', at), 0);
    }
    const made = await gh.call('POST', '/issues', faultTask({ ...named, platform: mark.platform, trial: issue.number, sha: mark.sha, fault: words, issueUrl: issueUrl(gh, issue.number), queue: queueOf(x), lang }));
    task = made?.number;
  } catch (err) { console.error(`the task was not created (HTTP ${err?.status ?? '?'})`); }
  if (!Number.isSafeInteger(task)) return say(tr('trial.faultNoTask', named), 1);
  return say(tr('trial.fault', { ...named, url: issueUrl(gh, task) }), 0);
}

/** A task that was closed goes back among the proposals: nobody returns to a closed one, and a label it was closed with must not start it. */
async function reopen({ gh, ...x }, task) {
  const { state, prompt } = queueOf(x)?.labels ?? {};
  const names = (task.labels ?? []).map((l) => l?.name ?? l);
  const labels = state ? [...new Set([...names.filter((l) => !Object.values(state).includes(l)), prompt, state.navrh])] : names;
  try { await gh.call('PATCH', `/issues/${task.number}`, { state: 'open', labels }); return true; } catch (err) { console.error(`the task was not opened again (HTTP ${err?.status ?? '?'})`); return false; }
}

/** The queue data of the project, or null: a project without them gets a plain issue. */
function queueOf({ deps }) {
  try { return loadWorkQueue(deps.root); } catch { return null; }
}

async function remind(x) {
  const { gh, approvers, tr, notify, env } = x;
  let code = 0;
  for (const issue of await gh.paginate('/issues?state=open', { strict: true })) {
    if (!parseTrial(issue.body) || Date.now() - Date.parse(issue.created_at) < REMIND_AFTER_MS) continue;
    try { // whatever cannot be read whole means no reminder: rather none than a second one
      const comments = await gh.paginate(`/issues/${issue.number}/comments`, { strict: true });
      const answers = await answersOf(gh, { issue, approvers, refuses: isFault });
      if (!needsReminder({ issue, comments, answers })) continue;
      const text = tr('trial.remind');
      await gh.call('POST', `/issues/${issue.number}/comments`, { body: `${REMIND_MARK}\n${text}` });
      await notify(`📱 ${plain(issue.title, 120)}\n${text}\n${issueUrl(gh, issue.number)}`, { detail: runUrlOf(env), level: 'info', attention: 'waiting' });
    } catch (err) { console.error(`#${issue.number}: no reminder (${clip(err?.message, 200)})`); code = 1; }
  }
  return code;
}

const RUN = { '--look': look, '--open': open, '--check': check, '--answer': answer, '--remind': remind };

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  const step = Object.keys(RUN).find((s) => flag(s));
  if (!step) { console.error(`usage: mobile-trial ${Object.keys(RUN).join(' | ')}`); return 2; }
  const key = env[MR_KEY_NAME] ?? '';
  delete env[MR_KEY_NAME];
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
  const settings = releaseSettings(ctx.project);
  if (!settings) return quietly('mobile.release is off');
  if (!isTrustedRun(env, ctx.defaultBranch, EVENTS[step])) { console.error(`only a run of \`${EVENTS[step]}\` on the default branch of this repository`); return 1; }
  const lang = pickLanguage({ config: ctx.project });
  const tr = (name, vars) => t(`mobile.${name}`, vars, lang);
  const summary = summaryTo(env);
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const room = { issue: step === '--answer' ? event.issue?.number : null };
  /** One message to the person, the same text into the summary of the run and into the issue (`more` not set = the last word, it closes the issue); returns the exit code: red when the issue could not be written, so that nobody stays without an answer unnoticed. */
  const say = async (text, code, { more = false, attention } = {}) => {
    console.log(text);
    summary(text);
    const told = !room.issue || await tellIssue(gh, { issue: room.issue, text: `${text}\n\n${runUrlOf(env)}`, close: !more });
    await notify(text, { detail: runUrlOf(env), level: code || !told ? 'warn' : 'info', attention });
    return told ? code : 1;
  };
  const x = { env, deps, gh, ctx, settings, key, lang, tr, say, notify, event, room, approvers: roleMembers(ctx.cfg.trust, 'approvers') };
  if (WITH_KEY.includes(step)) {
    if (!hasKey(key)) return say(tr('trial.noKey'), 1, { more: true });
    const e = await checkEnvironment(gh, { names: ctx.names, defaultBranch: ctx.defaultBranch });
    if (!e.ok) { console.log(e.reason); return say(tr('trial.noKey'), 1, { more: true }); }
  }
  try { return await RUN[step](x); } catch (err) {
    console.error(`${step} failed: ${clip(err?.message, 200)}`);
    return step in SPEAKS ? say(tr(SPEAKS[step]), 1, { more: true }) : 1;
  }
}
