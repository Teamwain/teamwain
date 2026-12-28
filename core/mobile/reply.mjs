// core/mobile/reply.mjs: a release approved by the answer "yes" in an issue (T95c4, #936), for a project without buttons. It only reads who answered what; the approval itself is `applyTap` of approval.mjs, unchanged.
// The code that opens the request is never written anywhere: both codes are derived with the approval key from the number, the title and the whole text of the issue, the commit and the run of the request.
// The pending status on the commit holds their marks, so another issue (however similar), an edited issue, another commit or a newer request gives other codes and opens nothing, and a button never opens it either.
// The hidden line of the issue is signed with the key too: that alone tells a real request (and which one is the newest) from an issue that only looks like one. It opens nothing.
// T95d1 (#925): the reading of answers is shared with the trial of a version by the testers (trial.mjs); a `kind` says whose hidden line it is, what is signed and which status holds the request. The kinds never open each other.
// Who answered is decided by the facts of the API only (author, kind of account, app, times, the whole text), by the same rules as in core/dispatch/approve-reply.mjs.
import { hmac, safeEqual } from '#core/approval/b-approval-ok.mjs';
import { isNo, isPersonal, isYes } from '#core/dispatch/approve-reply.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { requestOf } from './approval.mjs';

/** Hidden first line of the issue. It only says where to look; the workflow looks for its beginning too. */
export const REPLY_MARK = '<!-- teamwain-mobile-release v1';
const MARK_RE = new RegExp(`^${REPLY_MARK} sha=([0-9a-f]{40}) run=([1-9]\\d{0,14}) sig=([0-9a-f]{32}) -->\n`);
/** An earlier answer whose run cannot be found counts as being handled for this time, then as dead. */
export const ANSWER_MS = 30 * 60 * 1000;

const no = (reason) => ({ ok: false, reason });
const norm = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
export const textOf = (issue) => JSON.stringify([norm(issue?.title), norm(issue?.body)]);
const isId = (n) => Number.isSafeInteger(n) && n > 0;

const signature = (key, mark, kind = RELEASE) => hmac(key, kind.signed(mark));
export const markLine = (key, { sha, run }) => `${REPLY_MARK} sha=${sha} run=${run} sig=${signature(key, { sha, run })} -->`;
/** @returns {{ sha: string, run: string, sig: string } | null} where the request is; proves nothing by itself */
export function parseMark(body) {
  const m = MARK_RE.exec(norm(body));
  return m && { sha: m[1], run: m[2], sig: m[3] };
}
export const byBot = (issue) => !issue.pull_request && issue.user?.login === INSTALL_BOT_LOGIN && issue.user.type === 'Bot';
/** A request to release a version; `signed` = what the signature covers, `asked` = the request of a run among the statuses of its commit. */
const RELEASE = Object.freeze({ parse: parseMark, signed: ({ sha, run }) => `mr-ask:${run}:${sha}`, asked: (statuses, mark) => requestOf(statuses, mark.run) });
/** The hidden line of a request this project really made, else null. A copy carries the number of the run it was copied from, so it is never newer than the original. */
function genuine(key, issue, kind) {
  const mark = byBot(issue) ? kind.parse(issue.body) : null;
  if (!mark || (mark.number ?? issue.number) !== issue.number) return null; // a kind whose line names its own issue: a copy elsewhere is not genuine
  return safeEqual(mark.sig, signature(key, mark, kind)) ? mark : null;
}

/**
 * The newest real request made after the one of `run`, or null; also one that was closed or answered. An issue whose run crashed before it wrote the request on the commit counts for nothing.
 * Anything that cannot be read whole throws: it never means "nothing newer".
 */
export async function newerRequest(gh, { key, issue, run, kind = RELEASE }) {
  const list = await gh.paginate(`/issues?state=all&since=${encodeURIComponent(issue.created_at)}`, { strict: true });
  const newer = list.map((i) => ({ number: i.number, mark: genuine(key, i, kind) })).filter((i) => Number(i.mark?.run ?? 0) > Number(run)).sort((a, b) => Number(b.mark.run) - Number(a.mark.run));
  for (const { number, mark } of newer) if (kind.asked(await gh.paginate(`/commits/${mark.sha}/statuses`, { strict: true }), mark)) return { number };
  return null;
}

/** Closes every older real request that still waits. One that was approved stays open: its result is still to come. A failure is only logged, `newerRequest` refuses the answer anyway. */
export async function closeOlder(gh, { key, run, text, kind = RELEASE, log = console.log }) {
  try {
    for (const issue of await gh.paginate('/issues?state=open', { strict: true })) {
      const mark = genuine(key, issue, kind);
      if (!mark || !(Number(mark.run) < Number(run))) continue;
      const asked = kind.asked(await gh.paginate(`/commits/${mark.sha}/statuses`, { strict: true }), mark);
      if (!asked || asked.waiting) await tellIssue(gh, { issue: issue.number, text, close: true, log });
    }
  } catch (err) { log(`::warning::older requests were not closed (HTTP ${err?.status ?? '?'})`); }
}

/** The two codes of a request answered in words. `issue` = as GitHub returned it. */
export const replyCodes = (key, { issue, sha, run }) => Object.fromEntries(['approve', 'reject'].map((action) => [action, hmac(key, `mr-reply:${action}:${issue.number}:${run}:${sha}:${textOf(issue)}`)]));

/** A "yes" or a "no" (`refuses` = what counts as one) that counts: the whole comment, by a person who may approve, never edited, not older than the request. */
const isAnswer = (c, approvers, issue, refuses) => isPersonal(c, approvers) && (isYes(c.body) || refuses(c.body)) && Date.parse(c.created_at) >= Date.parse(issue.created_at);

/** Every answer that counts, the oldest first. */
export const answersOf = async (gh, { issue, approvers, refuses = isNo }) => (await gh.paginate(`/issues/${issue.number}/comments`, { strict: true })).filter((c) => isAnswer(c, approvers, issue, refuses)).sort((a, b) => a.id - b.id);

/**
 * Is the comment of this event an answer to a request? Everything is read again from GitHub; the event only says which comment, and what the issue looked like when it was written.
 * One valid "no" of anybody who may approve turns a "yes" into a rejection. Under a closed request only a "no" is read: the person must hear when it came too late.
 * @param {{ event: object, actor: string|null, approvers: string[], parse?: Function, refuses?: Function, keepEdited?: boolean }} o `actor` = the account of the run that may approve (`tapActor`); `keepEdited` = an issue whose text changed since the comment is not dropped but returned with `edited: true`, the caller must refuse a "yes" then
 * @returns {{ ok: true, issue: object, mark: object, action: 'approve'|'reject', own: 'yes'|'no', closed: boolean, edited: boolean, sha: string, run: string, earlier: object[] } | { ok: false, reason: string }} `own` = this comment alone, `earlier` = the valid answers before it
 */
export async function readReply(gh, { event, actor, approvers, parse = parseMark, refuses = isNo, keepEdited = false }) {
  const [n, id] = [event?.issue?.number, event?.comment?.id];
  if (event?.action !== 'created' || !isId(n) || !isId(id)) return no('event');
  const issue = await gh.call('GET', `/issues/${n}`);
  const mark = parse(issue.body);
  if (issue.number !== n || !byBot(issue) || !mark) return no('issue');
  const closed = issue.state !== 'open';
  if (closed && !refuses(event.comment.body)) return no('closed');
  const edited = textOf(issue) !== textOf(event.issue);
  if (edited && !keepEdited) return no('edited');
  const answers = await answersOf(gh, { issue, approvers, refuses });
  const own = answers.find((c) => c.id === id);
  // no account that may approve (`actor` null) fits nobody
  if (!own || own.user.login !== actor || own.body !== event.comment.body) return no('answer');
  return { ok: true, issue, mark, action: answers.some((c) => refuses(c.body)) ? 'reject' : 'approve', own: refuses(own.body) ? 'no' : 'yes', closed, edited, sha: mark.sha, run: mark.run, earlier: answers.filter((c) => c.id < id) };
}

/** One more comment in the issue of the request; `close` = nothing more will come. Its failure never changes the result; returns whether everything was written. */
export async function tellIssue(gh, { issue, text, close, log = console.log }) {
  try {
    await gh.call('POST', `/issues/${issue}/comments`, { body: text });
    if (close) await gh.call('PATCH', `/issues/${issue}`, { state: 'closed' });
    return true;
  } catch (err) { log(`::warning::the issue of the request cannot be written (HTTP ${err?.status ?? '?'})`); return false; }
}
