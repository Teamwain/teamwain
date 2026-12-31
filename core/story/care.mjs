// core/story/care.mjs — T160 (#1361): how much care an app needed since it first went live. PURE: the lists the story has already read in, numbers out. No request of its own.
// The rules of counting stand here once and `story.mjs` uses the same ones, so "returned" or "stepped in" means one thing before the launch and after it.
import { isConnections, parseQuestion } from '#core/connections/format.mjs';
import { IDEA_DONE_MARK } from '#core/human/constants.mjs';
import { accepts } from '#core/protocol/tokens.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { authorOf, handCommits, hasMark, isTeam, kindOf, textOf } from './who.mjs';
import { reviewRounds } from './rounds.mjs';
import { releaseLabels, waitingTime } from './wait.mjs';
import { asksTime, isTimeReply, timesOf } from './saved.mjs';

export const known = (value) => ({ value }), unknown = (reason) => ({ value: null, reason });
export const ms = (iso) => Date.parse(iso ?? ''), minutes = (x) => Math.round(x / 60_000);
export const sum = (list) => list.reduce((a, b) => a + b, 0);

const DAY = 24 * 60 * 60_000, FAILED = ['failure', 'timed_out', 'startup_failure'];
const always = () => true;

/** Interventions of a person in the comments of one issue or change. `counts` = which moments count; the comments before them are still read, because an answer is understood by the question it stands under. */
function inComments(comments, ctx, counts) {
  const out = { answers: 0, yes: 0, returns: 0, uncertain: 0 };
  let asked = null, timed = false;
  for (const c of comments) {
    timed ||= asksTime(c, ctx);
    if (isTeam(c, ctx) && isConnections(textOf(c))) { asked = parseQuestion(textOf(c)); continue; }
    if (hasMark(c, IDEA_DONE_MARK, ctx)) asked = null; // the question is closed, what follows is an ordinary comment
    const who = authorOf(c, ctx), add = counts(c.created_at) ? 1 : 0;
    if (who === 'uncertain') out.uncertain += add;
    if (who !== 'person' || (timed && isTimeReply(c))) continue; // T194: the answer to our own question about the time is no care of the app
    const kind = kindOf(c, asked);
    if (kind) out[kind] += add;
    if (kind === 'yes') asked = null;
  }
  return out;
}

/** A waiting task was released by its label. GitHub does not say reliably whether a person or an AI moved it, so it is uncertain; with a "yes" in the comments it is that same "yes". */
function releasedByLabel({ events, comments }, ctx, counts) {
  const added = (names) => events.filter((e) => e.event === 'labeled' && names.includes(e.label?.name));
  const waited = Math.min(...added(accepts('label.navrh', ctx.wq)).map((e) => ms(e.created_at)));
  return added(releaseLabels(ctx)).some((e) => e.actor?.type === 'User' && ms(e.created_at) > waited && counts(e.created_at)) && inComments(comments, ctx, always).yes === 0;
}

/** Repairs by hand among the commits that count. Whether the AI signs its work is read from all commits of the change. */
function handOf(commits, ctx, counts) {
  const whole = handCommits(commits, ctx), part = handCommits(commits.filter((c) => counts(c.commit?.committer?.date)), ctx), n = part.fixes + part.uncertain;
  return whole.uncertain ? { fixes: 0, uncertain: n } : { fixes: n, uncertain: 0 };
}

/** How often a person stepped in, over whole threads and changes. @param {(iso?: string) => boolean} [counts] which moments count (default all) */
export function interventions({ threads, tasks, changes }, ctx, counts = always) {
  const said = [...[...threads, ...changes].map((x) => x.comments), ...changes.map((c) => c.lines)].map((list) => inComments(list, ctx, counts)), hand = changes.map((c) => handOf(c.commits, ctx, counts));
  const reviews = changes.flatMap((c) => c.reviews.filter((r) => isTeam(r, ctx) && !(r.state === 'COMMENTED' && !textOf(r).trim()))); // an empty one only wraps notes at the lines, and those are counted themselves
  const spoken = (kind) => sum(said.map((s) => s[kind]));
  return {
    answers: spoken('answers'), yes: spoken('yes'), returns: spoken('returns'), fixes: sum(hand.map((h) => h.fixes)),
    uncertain: spoken('uncertain') + sum(hand.map((h) => h.uncertain)) + reviews.filter((r) => authorOf(r, ctx) !== 'machine' && counts(r.submitted_at)).length + tasks.filter((x) => releasedByLabel(x, ctx, counts)).length,
  };
}
/** Everything the interventions are read from. */
export const PERSON_SOURCES = Object.freeze(['issues', 'comments', 'pulls', 'lines', 'reviews', 'commits', 'events']);

/** A number made from lists: not read whole = not known, whatever they say. */
export const reading = (missing) => (sources, make) => { const gap = sources.map((s) => missing[s]).find(Boolean); return gap ? unknown(gap) : make(); };

/** What came back over the given changes. `ofWork` = a number that needs at least one change, `ofRuns` = one that needs runs. */
export function reworkOf({ changes, runs, from }, ctx) {
  const verdicts = reviewRounds(changes, ctx), branches = new Set(changes.map((c) => c.pr.head?.ref)), done = runs.filter((r) => r.status === 'completed' && r.conclusion !== 'skipped');
  const ofWork = (sources, make) => from(['issues', 'pulls', ...sources], () => (changes.length ? make() : unknown('noChange')));
  const ofRounds = ({ rounds, heads, unsure }) => ofWork(['comments', 'reviews', ...(heads ? ['commits'] : [])], () => (unsure ? unknown('sameRound') : known(rounds)));
  const ofRuns = (make) => from(['runs'], () => (runs.length ? make() : unknown('noRuns')));
  return {
    returns: ofRounds(verdicts.fix), reviewRounds: ofRounds(verdicts.all), ofWork, ofRuns, done,
    failedChecks: ofWork([], () => ofRuns(() => known(done.filter((r) => branches.has(r.head_branch) && FAILED.includes(r.conclusion)).length))),
  };
}

/** Waiting for a person after a moment = the whole wait less the wait up to that moment. A doubt from before it matters only where the question was still open then. */
function waitingAfter(threads, ctx, live, now) {
  const early = (x) => ms(x.created_at) <= live;
  const past = threads.map((x) => ({ issue: { ...x.issue, closed_at: ms(x.issue.closed_at) <= live ? x.issue.closed_at : null }, comments: x.comments.filter(early), events: x.events.filter(early) }));
  const open = (x) => waitingTime([x], ctx, live + 1).ms > waitingTime([x], ctx, live).ms;
  const asked = threads.map((x, n) => (open(past[n]) ? x : { ...x, comments: x.comments.filter((c) => !(early(c) && authorOf(c, ctx) === 'uncertain')) }));
  const whole = waitingTime(asked, ctx, now);
  return whole.uncertain ? unknown('uncertain') : known(minutes(whole.ms - waitingTime(past, ctx, live).ms));
}

/** T194 (#1400): the time the work took a person, as they said it: `value` in minutes, `per` = day | week | month | null (one time). Two times are compared only over the same period: how many days somebody works a week is not known. */
const timeOf = (said) => (said ? { value: said.minutes, per: said.per } : unknown('noAnswer'));
const savedOf = ({ before, now }) => (!before || !now ? unknown('noAnswer') : before.per !== now.per ? unknown('periods') : { value: before.minutes - now.minutes, per: now.per });

/**
 * @param {object} data the input of `buildStory`
 * @param {{ live?: string, notLive: string }} launch the moment of the first publication; `notLive` = why there is none
 * @param {object} ctx as in `buildStory`, `now` always given
 */
export function buildCare(data, { live, notLive }, { now, ...ctx }) {
  const from = reading(data.missing ?? {}), start = ms(live), after = (iso) => !(ms(iso) <= start); // a moment GitHub did not give counts, so the number is never smaller than the truth
  const since = (sources, make) => (data.issue !== null && data.issue !== undefined ? unknown('wholeProject') : from(['issues', 'pulls', 'deployments'], () => (live ? from(sources, make) : unknown(notLive))));
  const threads = [...data.ideas, ...data.tasks], tasks = data.tasks.filter((x) => after(x.issue.created_at)), numbers = new Set(tasks.map((x) => x.issue.number));
  const changes = data.changes.filter((c) => c.pr.merged_at && parseRefs(c.pr.body).some((n) => numbers.has(n))); // by the date of the task, not of the change
  const rework = reworkOf({ changes, runs: data.runs, from }, ctx), days = (at) => Math.floor((now - at) / DAY), times = timesOf(data.ideas, ctx);
  return {
    days: since([], () => known(days(start))),
    tasks: since([], () => known(tasks.length)),
    changes: since([], () => known(changes.length)),
    returns: since([], () => rework.returns),
    failedChecks: since([], () => rework.failedChecks),
    person: since(PERSON_SOURCES, () => { const { uncertain, ...sure } = interventions({ threads, tasks: data.tasks, changes: data.changes }, ctx, after); return uncertain ? unknown('uncertain') : known(sum(Object.values(sure))); }),
    waitingMinutes: since(['comments', 'events'], () => waitingAfter(threads, ctx, start, now)),
    lastChangeDays: since([], () => (changes.length ? known(days(Math.max(...changes.map((c) => ms(c.pr.merged_at))))) : unknown('noChange'))),
    timeBefore: since(['comments'], () => timeOf(times.before)),
    timeNow: since(['comments'], () => timeOf(times.now)),
    timeSaved: since(['comments'], () => savedOf(times)),
  };
}
