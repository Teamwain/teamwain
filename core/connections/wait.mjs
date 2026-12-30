// core/connections/wait.mjs — T154: the hourly task does not end while a person is about to answer. It asked (a plan, a question) or a change waits for the "yes" of the person; whoever answers within the hour must not
// wait for the next run. PURE: what the project says -> `done` (the person did their part) | `waiting` | `nothing`, and how long it makes sense to wait. The reading is in bin/wait.mjs.
// It decides nothing about the work: after `done` the task walks its queue again and every role checks everything itself, so a wrong `done` costs one look and never starts anything.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { ideaState } from '#core/dispatch/dispatch-zadavatel.mjs';
import { labelsOf } from '#core/dispatch/work-shared.mjs';
import { IDEA_ASK_MARK, IDEA_LABEL, LISTENS_MARK } from '#core/human/constants.mjs';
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

/** A reviewed change: it is over (merged or thrown away), or the person returned it with words. */
export function changeLook({ issue, comments }, actors) {
  if (issue.gone || issue.moved || !issue.pull_request) return NOTHING;
  const review = comments.findLast((c) => isActor(c?.user?.login, actors) && begins(c, ['heading.review']));
  if (!review) return NOTHING;
  return { state: issue.state === 'closed' || begins(review, ['review.fix']) ? 'done' : 'waiting', since: review.created_at };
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

/**
 * Looks until something happens. `look()` = what the project says about everything the task waits for; null = GitHub did not say. -> `go` = at least one person did their part, walk the queue again · `again` = nothing yet, call once more ·
 * `end` = the next run takes over (nothing is left to wait for).
 */
export async function waitFor({ look, minutes, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const start = now();
  let blind = 0, heard = false;
  for (;;) {
    const seen = await look();
    if (seen.some((x) => x?.state === 'done')) return 'go';
    const open = seen.filter((x) => x === null || (x.state === 'waiting' && now() + LOOK_MS < waitUntil(x.since, minutes)));
    blind = open.some(Boolean) ? 0 : blind + 1;
    heard ||= blind === 0;
    if (!open.length || blind >= BLIND_MAX) return 'end';
    if (now() + LOOK_MS - start > CHUNK_MS) return heard ? 'again' : 'end'; // GitHub that hangs: a whole call without one word from it, so the next one would only cost
    await sleep(LOOK_MS);
  }
}
