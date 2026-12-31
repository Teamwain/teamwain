// T50d (#529): the instant "received" comment of the hourly chat task (`ai.mode: chat-task`). The task runs at most once an hour, so a person who creates an idea or answers a question would
// wait in silence; a workflow WITHOUT AI answers within seconds and names the latest time Claude will start. Pure: no file, no network (scripts/workflows/ack.mjs does the I/O).
import { isActor } from '#core/approval/recenzent-code.mjs';
import { isLogin, isLoginOrBot } from '#core/github/login.mjs';
import { isReply } from '#core/connections/state.mjs';
import { t } from '#core/i18n/index.mjs';
import { AI_SCHEDULE_FILE, AI_WINDOW_ALWAYS, hourInWindow } from './ai-mode.mjs';
import { taskFingerprint } from './approve-reply.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK, IDEA_LABEL, WAITING_LABEL } from '#core/human/constants.mjs';

/** The hidden first line of an ack comment; the key makes ONE comment per event (an edit of an issue, a second label or a re-run never adds another). */
const ACK_START = '<!-- teamwain-ack v1 key:';
export const ackMarker = (key) => `${ACK_START}${key} -->`;
/** T214 (#1435): the key of the message under a task that got the ready label in `person-start`: it says which text the label was put on, so `claim` can tell this message from a rewrite (core/queue/night-queue.mjs). */
const READY_KEY = 'ready:';
export const readyKey = (issue) => `${READY_KEY}${taskFingerprint(issue)}`;
export const isReadyAck = (body) => String(body ?? '').startsWith(`${ACK_START}${READY_KEY}`);
/** The only place a person can start the task by hand. */
export const ROUTINES_URL = 'https://claude.ai/code/routines';
/** Authors whose words start work (an outsider's issue or comment is not promised a start). */
export const TRUSTED_ASSOCIATIONS = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);
export { AI_SCHEDULE_FILE };

const isBot = (u) => u?.type === 'Bot';
const sameLogin = (a, b) => isLogin(a) && isLogin(b) && a.toLowerCase() === b.toLowerCase();
/** T213 (#1424): a person put the label on an issue of SOMEBODY ELSE. GitHub lets only people with a right in the project do that; the label of one's own issue proves nothing (the form puts it there for a stranger too). The author may be a robot (the first task of the installation), whoever labels may not. */
const labelledForAnother = ({ sender, issue }) => sender?.type === 'User' && isLogin(sender.login) && isLoginOrBot(issue.user?.login) && !sameLogin(sender.login, issue.user.login);

/**
 * T213 (#1424): is the comment `key` already there? Known by its hidden marker. An installation with a personal token writes it under the login of a person, so the marker counts from a bot and from the people the
 * project trusts (`trust.actors`), never from anybody else: a stranger could copy it and silence the comment.
 */
export const hasAck = (comments, key, actors = []) => (comments ?? []).some((c) => (isBot(c?.user) || (Array.isArray(actors) ? actors : []).some((a) => sameLogin(a, c?.user?.login))) && String(c.body ?? '').startsWith(ackMarker(key)));
const names = (labels) => (labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);

/**
 * Does this event deserve an ack? `readyLabel` = the queue label "ready" (`prompt:pripraveno`, from work-queue.json).
 * - `issues` opened / labeled with the idea or the ready label -> key `intake` (ONE ack per issue, however many of the labels it gets); T213: only when somebody trusted wrote it, or put the label on it
 * - `issues` labeled with `teamwain:ceka-na-info` = Claude asks: it writes under the login of the person, and GitHub tells nobody about their own comments, so without this nobody would hear that the plan waits (T102c). One per question (`comments` = how many there were)
 * - `issue_comment` created on an issue that waits for an answer (`teamwain:ceka-na-info`), by a person -> key `comment:<id>`; the next question or plan of Claude -> `waits:c<id>`; its "the tasks are made" -> nothing
 * - `issue_comment` created under an open change by a trusted person who wants something different (CH30; `wish` = { is(comment), closed: labels with which nobody takes a return }) -> key `comment:<id>`: the hourly task repairs it (core/approval/change-next.mjs)
 * `person` = `ai.mode: person-start` (T214): the ready label has a key of its own with the fingerprint of the task in the event (a new text = a new message, the same text = no other one).
 * `proven` = GitHub has said that the author may write here (T109: in a company `author_association` does not say it).
 * @returns {{ key: string, number: number, waits?: boolean } | null}
 */
export function ackDecision({ eventName, event, readyLabel, proven = false, person = false, wish = null }) {
  const inside = (x) => proven || TRUSTED_ASSOCIATIONS.includes(x.author_association);
  const issue = event?.issue;
  const number = issue?.number;
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  if (issue.pull_request) { // CH30
    const c = event.comment, over = names(issue.labels).some((l) => wish?.closed?.includes(l));
    return wish && !person && eventName === 'issue_comment' && event.action === 'created' && issue.state === 'open' && Number.isSafeInteger(c?.id) && !over && wish.is(c) ? { key: `comment:${c.id}`, number } : null;
  }
  const wanted = new Set([IDEA_LABEL, readyLabel].filter(Boolean));
  const intake = (labels) => ({ key: person && labels.includes(readyLabel) ? readyKey(issue) : 'intake', number });
  if (eventName === 'issues') {
    if (event.action === 'labeled' && event.label?.name === WAITING_LABEL) return { key: `waits:${Number(issue.comments) || 0}`, number, waits: true };
    if (event.action === 'labeled') return wanted.has(event.label?.name) && (inside(issue) || labelledForAnother(event)) ? intake([event.label.name]) : null;
    if (event.action !== 'opened') return null;
    if (!inside(issue)) return null;
    return names(issue.labels).some((n) => wanted.has(n)) ? intake(names(issue.labels)) : null;
  }
  if (eventName === 'issue_comment') {
    const c = event.comment;
    if (event.action !== 'created' || !Number.isSafeInteger(c?.id) || isBot(c.user) || !inside(c)) return null;
    if (!names(issue.labels).includes(WAITING_LABEL) || String(c.body ?? '').startsWith(IDEA_DONE_MARK)) return null;
    // Claude writes under the login of the person too: another plan after "change it" (the label is there already, so nobody would hear of it) is not an answer of the person
    return String(c.body ?? '').startsWith(IDEA_ASK_MARK) ? { key: `waits:c${c.id}`, number, waits: true } : { key: `comment:${c.id}`, number };
  }
  return null;
}

/** The minute of the hourly task from the content of `.teamwain/ai-schedule.json`, or null (a missing / broken file = "within an hour", never a guessed time). */
export function scheduleMinute(text) {
  try {
    const m = JSON.parse(String(text ?? '')).minute;
    return Number.isInteger(m) && m >= 0 && m <= 59 ? m : null;
  } catch { return null; }
}

/** The next moment (strictly after `now`) at which the minute of the hour is `minute`. */
export function nextRun(now, minute) {
  const d = new Date(now.getTime());
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(minute);
  if (d.getTime() <= now.getTime()) d.setUTCHours(d.getUTCHours() + 1);
  return d;
}

/** `HH:MM` of a moment in a time zone; an unknown zone (or none) = UTC, and then `utc: true` so the text says so. */
export function clock(date, timeZone) {
  const fmt = (tz) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(date);
  if (typeof timeZone === 'string' && timeZone) { try { return { text: fmt(timeZone), utc: false }; } catch { /* unknown zone: UTC below */ } }
  return { text: fmt('UTC'), utc: true };
}

/** The hour (0-23) of a moment in a time zone; an unknown zone (or none) = UTC. */
export function localHour(date, timeZone) {
  const hour = (tz) => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz }).format(date));
  if (typeof timeZone === 'string' && timeZone) { try { return hour(timeZone); } catch { /* unknown zone: UTC below */ } }
  return hour('UTC');
}

/** The local calendar day of a moment (`2026-12-17`); an unknown zone (or none) = UTC. */
export function localDay(date, timeZone) {
  const day = (tz) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz }).format(date);
  if (typeof timeZone === 'string' && timeZone) { try { return day(timeZone); } catch { /* unknown zone: UTC below */ } }
  return day('UTC');
}

/** T50f: the first run at or after `nextRun` whose local hour lies inside the window (the task does not run outside it). Whole hours are stepped, so a shift of the clock is no problem; a window that never matches gives up after 48 hours = the plain next run. */
export function nextRunInWindow(now, minute, timeZone, window = AI_WINDOW_ALWAYS) {
  const first = nextRun(now, minute);
  if (window === AI_WINDOW_ALWAYS) return first;
  for (let i = 0; i < 48; i++) {
    const d = new Date(first.getTime() + i * 3600000);
    if (hourInWindow(localHour(d, timeZone), window)) return d;
  }
  return first;
}

/** T102c: whom the comment calls: the person whose idea it is, and when the installation wrote it, the owner of the project. Only somebody the project trusts. */
export function waitsBody({ key, author, actors = [], lang }) {
  const known = (login) => isLogin(login) && actors.some((a) => a.toLowerCase() === login.toLowerCase()), who = [author, actors[0]].find(known);
  return [ackMarker(key), t('ack.waits', { who: who ? `@${who} ` : '' }, lang)].join('\n');
}

/** T114: whoever may write here is not always one of those whose words start work (`trust.actors`): the hourly task leaves such an idea or answer be, so no start is promised and the comment says who can do it. Without `@`: an idea of a stranger in a public project must not call them. `null` = they can, or the project names nobody. */
export function notStartedBody({ key, event, actors = [], lang }) {
  const user = event.comment?.user ?? event.issue?.user, login = user?.login, named = actors.filter(isLogin);
  if (!named.length || !isLogin(login) || user.type === 'Bot' || !names(event.issue?.labels).includes(IDEA_LABEL) || named.some((a) => a.toLowerCase() === login.toLowerCase())) return null;
  return [ackMarker(key), t('ack.notYours', { who: named.slice(0, 3).join(', ') }, lang)].join('\n');
}

/** The whole comment: marker, one sentence (time, "within an hour" or - outside the window - the time of the first run inside it, with "tomorrow" when it is not today) and the way to start it now. */
export function ackBody({ key, now, minute, timeZone, lang, window = AI_WINDOW_ALWAYS, listening = false, building = false }) {
  if (building) return [ackMarker(key), t('ack.building', {}, lang)].join('\n');
  if (listening) return [ackMarker(key), t('ack.listening', {}, lang)].join('\n');
  const line = minute === null || minute === undefined
    ? t('ack.within', {}, lang)
    : (() => {
      const plain = nextRun(now, minute);
      const run = nextRunInWindow(now, minute, timeZone, window);
      const c = clock(run, timeZone);
      if (run.getTime() === plain.getTime()) return t('ack.at', { time: c.utc ? `${c.text} UTC` : c.text }, lang);
      const key = localDay(run, timeZone) === localDay(now, timeZone) ? 'ack.morning' : 'ack.tomorrow'; // T50h: 8-9 at 8:50 = 8:30 TOMORROW
      return t(key, { time: c.text, zone: t(c.utc ? 'ack.zone.utc' : 'ack.zone.yours', {}, lang) }, lang);
    })();
  return [ackMarker(key), line, '', t('ack.now', { url: ROUTINES_URL }, lang)].join('\n');
}

/** CH8: the person was called to the newest question already, or has answered it. A question makes two events (the comment and the label), each with its own key, and both sent the same e-mail. Without a question among the comments nothing is known = false.
 * Only the robot or a trusted author can say that somebody was called, and only what counts as an answer elsewhere (`isReply`) is one here: a stranger, or the AI under the name of the owner, cannot silence the only message. */
export function isCalled(comments, actors = []) {
  const text = (c) => String(c?.body ?? ''), ours = (c) => isActor(c?.user?.login, actors) || c?.user?.type === 'Bot';
  const at = (comments ?? []).findLastIndex((c) => text(c).startsWith(IDEA_ASK_MARK) && ours(c));
  return at >= 0 && comments.slice(at + 1).some((c) => (text(c).startsWith('<!-- teamwain-ack v1 key:waits:') ? ours(c) : isReply(c, actors)));
}
