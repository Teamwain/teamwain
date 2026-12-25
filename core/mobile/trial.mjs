// core/mobile/trial.mjs: a person tries a built version on a phone and confirms it by one answer in an issue (T95d1, #925). One issue = one version, one commit and ONE platform: a phone says nothing about the other one.
// The reading of answers is the one of reply.mjs. Everything here has its own hidden line, its own statuses and its own prefix of what the key signs (`mt-`), so an answer here never approves a release and creates no tag, and vice versa.
//   request  pending  `r=<run of the release> t=<time> v=<version> g=<tag> n=<mark>`   the mark covers the platform, the version, the tag, the commit, the number and the whole text of the issue
//   "yes"    success  `v=<version> g=<tag> ok=<mark> r=<run of the answer> at=<time>`  = the state `ceka-na-odeslani`; it sends nothing, `canSubmit` still needs a tap
//   a fault  failure  `… r=<run of the release>`   this version goes no further; it may come after a "yes" too, and it is final: whatever is written later for the same platform, commit and run changes nothing
import { hasKey, hmac, safeEqual } from '#core/approval/b-approval-ok.mjs';
import { isNo, isPersonal, isYes } from '#core/dispatch/approve-reply.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { STATUS_PREFIX } from './approval.mjs';
import { SHA40, VERSION_RE, isPlatform } from './constants.mjs';
import { byBot, textOf } from './reply.mjs';
import { STATE, advance } from './states.mjs';

/** Hidden first line of the issue; the workflow looks for its beginning too. It must never contain the line of a release (`REPLY_MARK`). */
export const TRIAL_MARK = '<!-- teamwain-mobile-trial v1';
/** Hidden first line of the one reminder. */
export const REMIND_MARK = '<!-- teamwain-mobile-trial-reminder v1 -->';
/** Hidden first line of the one advice how to answer. */
export const HINT_MARK = '<!-- teamwain-mobile-trial-hint v1 -->';
/** Hidden first line of the one word under a trial that was closed together with the "yes". */
export const CLOSED_MARK = '<!-- teamwain-mobile-trial-closed v1 -->';
/** Without an answer for this long the person is reminded, once. */
export const REMIND_AFTER_MS = 24 * 3600 * 1000;
export const TRIAL_PREFIX = `${STATUS_PREFIX}mobile-trial-`;
const MARK_RE = new RegExp(`^${TRIAL_MARK} platform=([a-z]+) sha=([0-9a-f]{40}) run=([1-9]\\d{0,14}) issue=([1-9]\\d{0,14}) sig=([0-9a-f]{32}) -->\n`);
const PENDING_RE = /^r=([1-9]\d{0,14}) t=(\d{10}) v=([\d.]+) g=([\w./+-]+) n=([0-9a-f]{32})$/;
/** After the word anything but a letter (`chyba, …`, `chyba - …`); the marks right after it do not belong to the description. */
const FAULT_RE = /^(?:chyba|error|fehler)(?![\p{L}\p{M}])[\s:;,.!*_–—-]*([\s\S]*)$/iu;
const unmarked = (body) => String(body ?? '').trim().replace(/^[*_\s]+|[*_\s]+$/g, '');
/** Which run a written fault belongs to, and which tag a written "yes": every attempt has a tag of its own. */
const FAILED_RE = / r=([1-9]\d{0,14})$/;
const CONFIRMED_RE = /^v=[\d.]+ g=([\w./+-]+) ok=/;
const MAX_DESCRIPTION = 140;
const saidByBot = (c, mark) => c.user?.login === INSTALL_BOT_LOGIN && String(c.body ?? '').startsWith(mark);
const no = (reason) => ({ ok: false, reason });
const second = (ms) => Math.floor(ms / 1000);

/** What is wrong, as the person wrote it; '' = a fault without a description, null = the comment is no fault. A bare "no" is one too: the version must not go on. */
export function faultOf(body) {
  const text = unmarked(body);
  if (isNo(text)) return '';
  const m = FAULT_RE.exec(text);
  return m && m[1].trim();
}
export const isFault = (body) => faultOf(body) !== null;

/** The number of the issue is signed too: the same line copied into another issue is not ours there. */
const signed = ({ platform, sha, run, number }) => `mt-ask:${platform}:${run}:${sha}:${number}`;
export const trialLine = (key, mark) => `${TRIAL_MARK} platform=${mark.platform} sha=${mark.sha} run=${mark.run} issue=${mark.number} sig=${hmac(key, signed(mark))} -->`;
/** Did this project write this hidden line, and into this very issue? It holds also when somebody changed the rest of the issue. */
export const isSigned = (key, mark, issue) => mark.number === issue?.number && safeEqual(mark.sig, hmac(key, signed(mark)));
/** Where the request is; proves nothing by itself. */
export function parseTrial(body) {
  const m = MARK_RE.exec(String(body ?? '').replace(/\r\n?/g, '\n'));
  return m && isPlatform(m[1]) ? { platform: m[1], sha: m[2], run: m[3], number: Number(m[4]), sig: m[5] } : null;
}

/** The statuses of one platform, the newest first; only those of the workflows of this repository. */
const statusesOf = (statuses, platform) => (statuses ?? []).filter((s) => s?.context === `${TRIAL_PREFIX}${platform}` && s.creator?.login === INSTALL_BOT_LOGIN);

/** The request of this hidden line on its commit, without the key: enough to close, never to confirm. null = there is none. */
export function trialOf(statuses, { platform, run }) {
  const own = statusesOf(statuses, platform);
  const at = own.findIndex((s) => s.state === 'pending' && PENDING_RE.exec(String(s.description ?? ''))?.[1] === String(run));
  if (at < 0) return null;
  const [, , t, version, tag, mark] = PENDING_RE.exec(own[at].description);
  const later = own.slice(0, at);
  const failed = own.some((s) => s.state === 'failure' && FAILED_RE.exec(String(s.description ?? ''))?.[1] === String(run)); // final, wherever it stands
  // results of another attempt on the same commit say nothing about this one, whichever came last
  const confirmed = later.some((s) => s.state === 'success' && CONFIRMED_RE.exec(String(s.description ?? ''))?.[1] === tag);
  const replaced = later.some((s) => s.state === 'pending');
  return { t, version, tag, mark, url: own[at].target_url, waiting: !failed && !confirmed && !replaced, replaced, state: failed ? 'failure' : confirmed ? 'success' : 'pending' };
}

/** A newer attempt on the same commit hides the older request behind its own; the issue of the older one is still open and must be closed. */
const toClose = (statuses, mark) => { const a = trialOf(statuses, mark); return a && { ...a, waiting: a.waiting || a.replaced }; };
/** For `newerRequest` and `closeOlder` of reply.mjs: the trials of one platform only. */
export const trialKind = (platform) => ({ parse: (body) => { const m = parseTrial(body); return m?.platform === platform ? m : null; }, signed, asked: toClose });

const askMark = (key, { platform, sha, run, version, tag, t, issue }) => hmac(key, `mt-wait:${platform}:${run}:${sha}:${version}:${tag}:${t}:${issue.number}:${textOf(issue)}`);
const okMark = (key, { platform, sha, version, tag, run, at }) => hmac(key, `mt-ok:${platform}:${sha}:${version}:${tag}:${run}:${at}`);
const post = (gh, { platform, sha }, state, description, url) => gh.call('POST', `/statuses/${sha}`, { state, context: `${TRIAL_PREFIX}${platform}`, description, ...(url ? { target_url: url } : {}) });

/** Writes that this issue (as GitHub returned it) waits for an answer. */
export async function askTrial(gh, { key, mark, version, tag, issue, url, now = Date.now() }) {
  if (!hasKey(key) || !isPlatform(mark.platform) || !SHA40.test(mark.sha) || !VERSION_RE.test(version)) throw new TypeError('a trial needs a key, a platform, a commit and a version');
  const t = String(second(now));
  const description = `r=${mark.run} t=${t} v=${version} g=${tag} n=${askMark(key, { ...mark, version, tag, t, issue })}`;
  if (description.length > MAX_DESCRIPTION) throw new RangeError('the label of the version is too long');
  await post(gh, mark, 'pending', description, url);
}

/**
 * Does this very issue still speak for its version? `noTrial` = no such request on the commit, `replaced` = a newer attempt on the same commit, `changed` = the text, the number, the platform or the version does not fit the mark.
 * `changed` still says which version waits (from the commit, never from the text) and whether the hidden line is ours (`signed`): enough for a fault to stop the version, never for a "yes".
 * @returns {{ ok: true, version: string, tag: string, state: 'pending'|'success'|'failure' } | { ok: false, reason: 'noTrial'|'replaced' } | { ok: false, reason: 'changed', version: string, tag: string, state: string, url: string, signed: boolean }}
 */
export function checkTrial(statuses, { key, mark, issue }) {
  const asked = trialOf(statuses, mark);
  if (!asked) return no('noTrial');
  const { version, tag, state, url } = asked;
  const same = safeEqual(asked.mark, askMark(key, { ...mark, version, tag, t: asked.t, issue }));
  if (asked.replaced) return no('replaced');
  return same ? { ok: true, version, tag, state } : { ...no('changed'), version, tag, state, url, signed: isSigned(key, mark, issue) };
}

/** The issues of one trial (the same platform, commit and run), and the one that still has the text that was asked about (`intact`, null = none: no answer can count any more). */
export function issuesOf(issues, statuses, { key, mark }) {
  const own = issues.filter((i) => { const m = byBot(i) && parseTrial(i.body); return m && m.platform === mark.platform && m.sha === mark.sha && m.run === mark.run && isSigned(key, m, i); });
  return { own, intact: own.find((issue) => checkTrial(statuses, { key, mark, issue }).ok) ?? null };
}

/** The version is ready to be sent, and nothing more: returns the new state of the platform. */
export async function confirmTrial(gh, { key, mark, version, tag, runId, url, now = Date.now() }) {
  const at = second(now);
  const { state } = advance({ state: STATE.testers }, STATE.toSubmit);
  await post(gh, mark, 'success', `v=${version} g=${tag} ok=${okMark(key, { ...mark, version, tag, run: runId, at })} r=${runId} at=${at}`, url);
  return state;
}

/** The version goes no further, for good. */
export const refuseTrial = (gh, { mark, url }) => post(gh, mark, 'failure', `a fault was found on a phone r=${mark.run}`, url);

/**
 * A comment of a person who may approve that counts for nothing. Reads only; confirms nothing. `unclear` and `closed` get one word under each trial, the others always: nobody may think that a fault was taken when it was not.
 *   `unclear`  under an open trial: neither a "yes" nor a fault
 *   `closed`   a "yes" under a closed trial (the button "Close with comment")
 *   `edited`   edited before we read it: anything under an open trial, a fault (as it was written, or as it reads now) under a closed one
 *   `orphan`   under an issue that began as a trial but whose hidden line cannot be read (the run that made it crashed); `mark` = null
 * @returns {{ issue: object, mark: object|null, kind: 'unclear'|'closed'|'edited'|'orphan' } | null}
 */
export async function lostReply(gh, { event, actor, approvers }) {
  const [n, id] = [event?.issue?.number, event?.comment?.id];
  if (event?.action !== 'created' || !Number.isSafeInteger(n) || !Number.isSafeInteger(id)) return null;
  const issue = await gh.call('GET', `/issues/${n}`);
  const mark = parseTrial(issue.body);
  if (issue.number !== n || !byBot(issue) || !String(issue.body ?? '').startsWith(TRIAL_MARK)) return null;
  const comments = await gh.paginate(`/issues/${n}/comments`, { strict: true });
  const own = comments.find((c) => c.id === id);
  // who wrote it is judged as for every answer; only the edit is forgiven here, because the reply is an advice and no result
  if (!own || !isPersonal({ ...own, updated_at: own.created_at }, approvers) || own.user.login !== actor) return null;
  const edited = !isPersonal(own, approvers) || own.body !== event.comment.body;
  const open = issue.state === 'open';
  if (!mark) return open || isFault(own.body) || isFault(event.comment.body) ? { issue, mark, kind: 'orphan' } : null;
  if (edited && (open || isFault(own.body) || isFault(event.comment.body))) return { issue, mark, kind: 'edited' };
  if (open ? isYes(own.body) || isFault(own.body) : !isYes(own.body)) return null;
  return comments.some((c) => saidByBot(c, open ? HINT_MARK : CLOSED_MARK)) ? null : { issue, mark, kind: open ? 'unclear' : 'closed' };
}

/** Is this open issue a trial that waited long enough, with no word of a person who may answer and no reminder yet? `answers` = the valid ones. An answered or replaced trial is closed. */
export function needsReminder({ issue, comments, answers, now = Date.now() }) {
  if (!byBot(issue) || !parseTrial(issue.body) || issue.state !== 'open' || !(now - Date.parse(issue.created_at) >= REMIND_AFTER_MS)) return false;
  return answers.length === 0 && !comments.some((c) => saidByBot(c, REMIND_MARK));
}
