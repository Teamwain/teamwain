// core/story/story.mjs — T131 (#1287): the story of one app in numbers: how long it took, how often the work came back, how often a person had to step in. PURE: lists from GitHub in, numbers out.
// Never a text, a name of a person or of a file: only counts, times and numbers of issues. What is not known is `{ value: null, reason }`, never 0.
import { connectionState } from '#core/connections/state.mjs';
import { isConnections, isPlan, parseQuestion } from '#core/connections/format.mjs';
import { IDEA_DONE_MARK } from '#core/human/constants.mjs';
import { accepts } from '#core/protocol/tokens.mjs';
import { authorOf, handCommits, hasMark, isTeam, kindOf, textOf } from './who.mjs';
import { reviewRounds } from './rounds.mjs';
import { releaseLabels, waitingTime } from './wait.mjs';

/** Every reason a number can be missing for (texts: locales/<lang>/story.json `why.*`). */
export const REASONS = Object.freeze(['noIdea', 'noPlan', 'noYes', 'noTasks', 'noChange', 'noDeployment', 'noDeployAdapter', 'noRuns', 'uncertain', 'sameRound', 'limit', 'notRead', 'aiUsage']);
const known = (value) => ({ value }), unknown = (reason) => ({ value: null, reason });
const ms = (iso) => Date.parse(iso ?? ''), minutes = (x) => Math.round(x / 60_000);
const sum = (list) => list.reduce((a, b) => a + b, 0);

const FAILED = ['failure', 'timed_out', 'startup_failure'];

/** The moment of the first valid "yes": the first comment with which the project itself counts the plan (or the files) as confirmed. */
const yesAt = ({ issue, comments }, { actors }) => comments.find((_, n) => connectionState(issue, comments.slice(0, n + 1), actors, { plan: comments.some((c) => isPlan(textOf(c))) }).state === 'confirmed')?.created_at;

/** Interventions of a person in the comments of one issue or change. */
function inComments(comments, ctx) {
  const out = { answers: 0, yes: 0, returns: 0, uncertain: 0 };
  let asked = null;
  for (const c of comments) {
    if (isTeam(c, ctx) && isConnections(textOf(c))) { asked = parseQuestion(textOf(c)); continue; }
    if (hasMark(c, IDEA_DONE_MARK, ctx)) asked = null; // the question is closed, what follows is an ordinary comment
    const who = authorOf(c, ctx);
    if (who === 'uncertain') out.uncertain += 1;
    if (who !== 'person') continue;
    const kind = kindOf(c, asked);
    if (kind) out[kind] += 1;
    if (kind === 'yes') asked = null;
  }
  return out;
}

/** A waiting task was released by its label. GitHub does not say reliably whether a person or an AI moved it, so it is uncertain; with a "yes" in the comments it is that same "yes". */
function releasedByLabel({ events, comments }, ctx) {
  const added = (names) => events.filter((e) => e.event === 'labeled' && names.includes(e.label?.name));
  const waited = Math.min(...added(accepts('label.navrh', ctx.wq)).map((e) => ms(e.created_at)));
  return added(releaseLabels(ctx)).some((e) => e.actor?.type === 'User' && ms(e.created_at) > waited) && inComments(comments, ctx).yes === 0;
}

/**
 * @param {object} data { issue: number|null, ideas: thread[] (the oldest first), tasks: thread[], changes: { pr, comments, lines, reviews, commits }[], runs: object[], deployments: { at }[]|null, missing: { [source]: 'limit'|'notRead' } }
 *   thread = { issue, comments, events }; `missing` = lists that could not be read whole; `deployments` null = nothing in the project says when it deploys
 * @param {{ actors: string[], approvalAppId?: number|null, wq?: object, now?: number }} ctx
 */
export function buildStory(data, { now = Date.now(), ...ctx }) {
  const { ideas, tasks, changes, runs, deployments, missing = {} } = data, idea = ideas[0] ?? null; // the times are measured from the first idea, everything else is counted over all of them
  /** A number made from lists: not read whole = not known, whatever they say. */
  const from = (sources, make) => { const gap = sources.map((s) => missing[s]).find(Boolean); return gap ? unknown(gap) : make(); };
  const threads = [...ideas, ...tasks], start = ms(idea?.issue.created_at);
  const since = (sources, at, reason) => from(['issues'], () => (!idea ? unknown('noIdea') : from(sources, () => (Number.isFinite(ms(at())) ? known(minutes(ms(at()) - start)) : unknown(reason())))));

  const merged = changes.filter((c) => c.pr.merged_at), firstMerge = merged.map((c) => c.pr.merged_at).filter((at) => !(ms(at) < start)).sort((a, b) => ms(a) - ms(b))[0];
  const firstLive = (deployments ?? []).map((d) => d.at).filter((at) => ms(at) >= ms(firstMerge)).sort((a, b) => ms(a) - ms(b))[0];
  const plan = idea?.comments.find((c) => isTeam(c, ctx) && isPlan(textOf(c)));
  const doubt = (at) => Boolean(at) && idea.comments.some((c) => authorOf(c, ctx) === 'uncertain' && ms(c.created_at) > ms(at));
  const wait = waitingTime(threads, ctx, now);

  const said = [...[...threads, ...changes].map((x) => x.comments), ...changes.map((c) => c.lines)].map((list) => inComments(list, ctx)), hand = changes.map((c) => handCommits(c.commits, ctx));
  const reviews = changes.flatMap((c) => c.reviews.filter((r) => isTeam(r, ctx) && !(r.state === 'COMMENTED' && !textOf(r).trim()))); // an empty one only wraps notes at the lines, and those are counted themselves
  const verdicts = reviewRounds(changes, ctx);
  const spoken = (kind) => from(['issues', 'comments', 'pulls', 'lines'], () => (threads.length ? known(sum(said.map((s) => s[kind]))) : unknown('noTasks')));
  const branches = new Set(changes.map((c) => c.pr.head?.ref)), done = runs.filter((r) => r.status === 'completed' && r.conclusion !== 'skipped');
  const ofWork = (sources, make) => from(['issues', 'pulls', ...sources], () => (changes.length ? make() : unknown('noChange')));
  const ofRounds = ({ rounds, heads, unsure }) => ofWork(['comments', 'reviews', ...(heads ? ['commits'] : [])], () => (unsure ? unknown('sameRound') : known(rounds)));
  const ofRuns = (make) => from(['runs'], () => (runs.length ? make() : unknown('noRuns')));

  return {
    schema: 'teamwain-story/1',
    issues: { asked: data.issue ?? null, idea: idea?.issue.number ?? null, tasks: tasks.map((x) => x.issue.number), changes: changes.map((c) => c.pr.number) },
    minutes: {
      toPlan: since(['comments'], () => plan?.created_at, () => 'noPlan'),
      toYes: since(['comments'], () => yesAt(idea, ctx), () => (doubt(plan?.created_at) ? 'uncertain' : plan ? 'noYes' : 'noPlan')),
      toFirstChange: since(['pulls'], () => firstMerge, () => 'noChange'),
      toLive: since(['pulls', 'deployments'], () => firstLive, () => (!firstMerge ? 'noChange' : deployments === null ? 'noDeployAdapter' : 'noDeployment')),
      waitingForPerson: from(['issues', 'comments', 'events'], () => (!threads.length ? unknown('noTasks') : wait.uncertain ? unknown('uncertain') : known(minutes(wait.ms)))),
    },
    counts: {
      tasks: from(['issues'], () => (tasks.length ? known(tasks.length) : unknown('noTasks'))),
      changes: from(['issues', 'pulls'], () => (tasks.length ? known(merged.length) : unknown('noTasks'))),
      returns: ofRounds(verdicts.fix),
      reviewRounds: ofRounds(verdicts.all),
      failedChecks: ofWork([], () => ofRuns(() => known(done.filter((r) => branches.has(r.head_branch) && FAILED.includes(r.conclusion)).length))),
    },
    person: {
      answers: spoken('answers'), yes: spoken('yes'), returns: spoken('returns'),
      fixes: ofWork(['commits'], () => known(sum(hand.map((h) => h.fixes)))),
      uncertain: from(['issues', 'comments', 'pulls', 'lines', 'reviews', 'commits', 'events'], () => (threads.length ? known(sum(said.map((s) => s.uncertain)) + sum(hand.map((h) => h.uncertain))
        + reviews.filter((r) => authorOf(r, ctx) !== 'machine').length + tasks.filter((x) => releasedByLabel(x, ctx)).length) : unknown('noTasks'))),
    },
    githubMinutes: ofRuns(() => known(minutes(sum(done.map((r) => Math.max(0, ms(r.updated_at) - ms(r.run_started_at)) || 0))))),
    aiUsage: unknown('aiUsage'),
  };
}
