// core/connections/wait.mjs — T154: the hourly task does not end while a person is about to answer. It asked (a plan, a question) or a change waits for the "yes" of the person; whoever answers within the hour must not
// wait for the next run. PURE: what the project says -> `done` (the person did their part) | `waiting` | `nothing`, and how long it makes sense to wait. The reading is in bin/wait.mjs.
// It decides nothing about the work: after `done` the task walks its queue again and every role checks everything itself, so a wrong `done` costs one look and never starts anything.
import { newWords, takesWords } from '#core/approval/change-next.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { ideaState } from '#core/dispatch/dispatch-zadavatel.mjs';
import { labelsOf } from '#core/dispatch/work-shared.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK, IDEA_LABEL, LISTENS_MARK } from '#core/human/constants.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';

/** The next run takes over: this one stops waiting so long before it that an answer in the last minute is never worked on twice. */
export const HANDOVER_MIN = 10;
/** Shorter than this is no fair chance to read a plan and answer. */
export const WORTH_MIN = 25;
const MINUTE = 60_000, HOUR = 60 * MINUTE;

/**
 * Until when to wait for an answer to something asked at `since`: `HANDOVER_MIN` before the next run. `minutes` = the minutes of the hour at which the task may start: the one of this run and the one written before it. A run started by hand
 * has another minute than the schedule and nobody can tell which is which, so the earlier one counts only when it leaves `WORTH_MIN` for the person; a run that meets this one finds the claimed work taken. No minute = an hour.
 */
export function waitUntil(since, minutes) {
  const asked = Date.parse(since), known = minutes.filter((m) => Number.isInteger(m) && m >= 0 && m <= 59);
  const ends = known.map((m) => { const at = new Date(asked); at.setUTCMinutes(m, 0, 0); return at.getTime() + (at.getTime() <= asked ? HOUR : 0) - HANDOVER_MIN * MINUTE; });
  if (!ends.length) return asked + HOUR - HANDOVER_MIN * MINUTE;
  const worth = ends.filter((e) => e >= asked + WORTH_MIN * MINUTE);
  return worth.length ? Math.min(...worth) : Math.max(...ends);
}

/**
 * CH12: a run ends `HANDOVER_MIN` before the next one, which then met an empty queue and ended at once: whoever approved a minute later waited an hour. So the next run takes over what began to wait at most an hour before it started: for it the
 * waiting begins with its own start: `started` (the whole time; a run may last longer than an hour, and then its own question is not one it took over), or from a role that does not say it the last `minutes[0]`. What is older is left alone, or every run of a night would wait for a person who sleeps.
 */
export function takenOver(since, minutes, now, started = null) {
  const [m] = minutes, asked = Date.parse(since), told = Date.parse(started ?? ''), isTold = told <= now;
  if (!Number.isFinite(asked) || (!isTold && (!Number.isInteger(m) || m < 0 || m > 59))) return null;
  const at = new Date(now); at.setUTCMinutes(m, 0, 0);
  const start = isTold ? told : at.getTime() - (at.getTime() > now ? HOUR : 0);
  return asked < start && start - asked <= HOUR ? new Date(start).toISOString() : null;
}
/** The run that asked may still listen (one started by hand ends later than the schedule says): it goes first, and the one that took over finds its work claimed. */
export const YIELD_MS = 60_000;

/** One call of the command lasts at most this long (the shell of an AI ends longer ones), and it looks this often. */
export const CHUNK_MS = 270_000;
export const LOOK_MS = 20_000;
/** So many looks in a row without an answer of GitHub = give up. */
export const BLIND_MAX = 5;

const textOf = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const begins = (c, ids) => ids.flatMap((id) => accepts(id)).some((m) => startsWithMark(textOf(c), m));
const NOTHING = Object.freeze({ state: 'nothing', since: null });

/** An idea, or a task whose builder asked something: did the person answer the newest question? */
export function ideaLook({ issue, comments }, actors) {
  if (issue.gone || issue.moved || issue.state === 'closed') return NOTHING;
  const asked = comments.findLast((c) => isActor(c?.user?.login, actors) && startsWithMark(textOf(c), IDEA_ASK_MARK));
  if (!asked) return NOTHING;
  const { state } = ideaState({ ...issue, comments }, actors);
  return { state: { answered: 'done', ask: 'waiting' }[state] ?? 'nothing', since: asked.created_at, asked };
}

/**
 * A reviewed change: it is over (merged or thrown away), or there is something to do about it: findings the Fixer takes, or words nobody answered yet. `labels` = those of the repairs, `ignore` = the changes the Fixer never takes, `words` = does this project answer
 * what a person writes (`returns`)? `done` for something nobody would do walks the queue again for nothing, up to eight times.
 */
export function changeLook({ issue, comments }, actors, { labels = {}, ignore = {}, words = true } = {}) {
  if (issue.gone || issue.moved || !issue.pull_request) return NOTHING;
  const ours = comments.filter((c) => isActor(c?.user?.login, actors)), review = ours.findLast((c) => begins(c, ['heading.review']));
  if (!review) return NOTHING;
  const since = review.created_at, on = labelsOf(issue), has = (name) => Boolean(labels[name]) && on.includes(labels[name]);
  if (issue.state === 'closed') return { state: 'done', since };
  if (has('needsHuman') || has('needsChat')) return NOTHING;
  const back = begins(review, ['review.fix']) ? (has('opravar2') ? NOTHING : { state: 'done', since }) : null;
  if (back && !ours.slice(ours.indexOf(review) + 1).some((c) => begins(c, ['heading.reportOpravar']))) return back; // the repair goes first, words wait for it
  const { wishes, unsure } = words && takesWords({ pr: issue, actors, labels, ignore }) ? newWords(comments, actors) : { wishes: [], unsure: null };
  if (wishes.length || (unsure && !has('opravar2'))) return { state: 'done', since };
  return back ?? { state: 'waiting', since };
}

/** A task that waits for the "yes" to its start. */
export function taskLook({ issue }, { navrh, pripraveno }) {
  if (issue.gone || issue.moved || issue.pull_request || issue.state === 'closed') return NOTHING;
  const has = labelsOf(issue);
  if (has.includes(pripraveno)) return { state: 'done', since: issue.created_at };
  return has.includes(navrh) ? { state: 'waiting', since: issue.created_at } : NOTHING;
}

/**
 * Does the task that asked still listen, so that the instant confirmation (core/dispatch/ack.mjs) may promise it? Only when its own question says so (`LISTENS_MARK`: a project whose hourly task is older than its workflows asks without it), the person
 * has really answered (thanks are no answer), it is an idea (an answer in a task waits for another role) and the time has not come yet.
 */
export function isListening({ issue, comments, actors, minute, now }) {
  if (!labelsOf(issue).includes(IDEA_LABEL)) return false;
  const { state, since, asked } = ideaLook({ issue, comments }, actors);
  return state === 'done' && textOf(asked).includes(`\n${LISTENS_MARK}\n`) && now.getTime() < waitUntil(since, minute === null ? [] : [minute]);
}

/** CH12: the steps of an idea are ready while the run that asked is still at work: it takes the first one within a minute, so nobody is sent to start it by hand (a second run beside it did the same review twice). `idea`, `comments` = the idea the task was made from. */
export function isBuilding({ idea, comments, actors, minute, now }) {
  if (idea?.pull_request || !Array.isArray(comments)) return false;
  const asked = comments.findLast((c) => isActor(c?.user?.login, actors) && startsWithMark(textOf(c), IDEA_ASK_MARK)), made = comments.findLast((c) => isActor(c?.user?.login, actors) && startsWithMark(textOf(c), IDEA_DONE_MARK));
  if (!asked || !textOf(asked).includes(`\n${LISTENS_MARK}\n`) || (made && Date.parse(made.created_at) < Date.parse(asked.created_at))) return false;
  return now.getTime() < waitUntil(asked.created_at, minute === null ? [] : [minute]);
}

/**
 * Looks until something happens. `look()` = what the project says about everything the task waits for; null = GitHub did not say. -> `go` = at least one person did their part, walk the queue again · `again` = nothing yet, call once more ·
 * `end` = the next run takes over (nothing is left to wait for).
 */
export async function waitFor({ look, minutes, started = null, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const start = now();
  let blind = 0, heard = false;
  for (;;) {
    const seen = (await look()).map((x) => { const since = x && takenOver(x.since, minutes, now(), started); return since ? { ...x, since, over: true } : x; });
    const done = seen.filter((x) => x?.state === 'done');
    if (done.length) { if (done.every((x) => x.over)) await sleep(YIELD_MS); return 'go'; }
    const open = seen.filter((x) => x === null || (x.state === 'waiting' && now() + LOOK_MS < waitUntil(x.since, minutes))), limit = CHUNK_MS - (seen.some((x) => x?.over) ? YIELD_MS : 0);
    blind = open.some(Boolean) ? 0 : blind + 1;
    heard ||= blind === 0;
    if (!open.length || blind >= BLIND_MAX) return 'end';
    if (now() + LOOK_MS - start > limit) return heard ? 'again' : 'end'; // GitHub that hangs: a whole call without one word from it, so the next one would only cost
    await sleep(LOOK_MS);
  }
}
