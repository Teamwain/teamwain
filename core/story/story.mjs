// core/story/story.mjs — T131 (#1287): the story of one app in numbers: how long it took, how often the work came back, how often a person had to step in. PURE: lists from GitHub in, numbers out.
// Never a text, a name of a person or of a file: only counts, times and numbers of issues. What is not known is `{ value: null, reason }`, never 0.
import { connectionState } from '#core/connections/state.mjs';
import { isPlan } from '#core/connections/format.mjs';
import { PERSON_SOURCES, buildCare, interventions, known, minutes, ms, reading, reworkOf, sum, unknown } from './care.mjs';
import { authorOf, isTeam, textOf } from './who.mjs';
import { waitingTime } from './wait.mjs';

/** Every reason a number can be missing for (texts: locales/<lang>/story.json `why.*`). */
export const REASONS = Object.freeze(['noIdea', 'noPlan', 'noYes', 'noTasks', 'noChange', 'noDeployment', 'noDeployAdapter', 'noRuns', 'uncertain', 'sameRound', 'limit', 'notRead', 'wholeProject', 'aiUsage']);

/** The moment of the first valid "yes": the first comment with which the project itself counts the plan (or the files) as confirmed. */
const yesAt = ({ issue, comments }, { actors }) => comments.find((_, n) => connectionState(issue, comments.slice(0, n + 1), actors, { plan: comments.some((c) => isPlan(textOf(c))) }).state === 'confirmed')?.created_at;

/**
 * @param {object} data { issue: number|null, ideas: thread[] (the oldest first), tasks: thread[], changes: { pr, comments, lines, reviews, commits }[], runs: object[], deployments: { at }[]|null, missing: { [source]: 'limit'|'notRead' } }
 *   thread = { issue, comments, events }; `missing` = lists that could not be read whole; `deployments` null = nothing in the project says when it deploys
 * @param {{ actors: string[], approvalAppId?: number|null, wq?: object, now?: number }} ctx
 */
export function buildStory(data, { now = Date.now(), ...ctx }) {
  const { ideas, tasks, changes, runs, deployments, missing = {} } = data, idea = ideas[0] ?? null; // the times are measured from the first idea, everything else is counted over all of them
  const from = reading(missing);
  const threads = [...ideas, ...tasks], start = ms(idea?.issue.created_at);
  const since = (sources, at, reason) => from(['issues'], () => (!idea ? unknown('noIdea') : from(sources, () => (Number.isFinite(ms(at())) ? known(minutes(ms(at()) - start)) : unknown(reason())))));

  const merged = changes.filter((c) => c.pr.merged_at), firstMerge = merged.map((c) => c.pr.merged_at).filter((at) => !(ms(at) < start)).sort((a, b) => ms(a) - ms(b))[0];
  const firstLive = (deployments ?? []).map((d) => d.at).filter((at) => ms(at) >= ms(firstMerge)).sort((a, b) => ms(a) - ms(b))[0];
  const plan = idea?.comments.find((c) => isTeam(c, ctx) && isPlan(textOf(c)));
  const doubt = (at) => Boolean(at) && idea.comments.some((c) => authorOf(c, ctx) === 'uncertain' && ms(c.created_at) > ms(at));
  const wait = waitingTime(threads, ctx, now);

  const stepped = interventions({ threads, tasks, changes }, ctx), { returns, reviewRounds, failedChecks, ofWork, ofRuns, done } = reworkOf({ changes, runs, from }, ctx);
  const spoken = (kind) => from(['issues', 'comments', 'pulls', 'lines'], () => (threads.length ? known(stepped[kind]) : unknown('noTasks')));
  const notLive = !firstMerge ? 'noChange' : deployments === null ? 'noDeployAdapter' : 'noDeployment';

  return {
    schema: 'teamwain-story/1',
    issues: { asked: data.issue ?? null, idea: idea?.issue.number ?? null, tasks: tasks.map((x) => x.issue.number), changes: changes.map((c) => c.pr.number) },
    minutes: {
      toPlan: since(['comments'], () => plan?.created_at, () => 'noPlan'),
      toYes: since(['comments'], () => yesAt(idea, ctx), () => (doubt(plan?.created_at) ? 'uncertain' : plan ? 'noYes' : 'noPlan')),
      toFirstChange: since(['pulls'], () => firstMerge, () => 'noChange'),
      toLive: since(['pulls', 'deployments'], () => firstLive, () => notLive),
      waitingForPerson: from(['issues', 'comments', 'events'], () => (!threads.length ? unknown('noTasks') : wait.uncertain ? unknown('uncertain') : known(minutes(wait.ms)))),
    },
    counts: {
      tasks: from(['issues'], () => (tasks.length ? known(tasks.length) : unknown('noTasks'))),
      changes: from(['issues', 'pulls'], () => (tasks.length ? known(merged.length) : unknown('noTasks'))),
      returns, reviewRounds, failedChecks,
    },
    person: {
      answers: spoken('answers'), yes: spoken('yes'), returns: spoken('returns'),
      fixes: ofWork(['commits'], () => known(stepped.fixes)),
      uncertain: from(PERSON_SOURCES, () => (threads.length ? known(stepped.uncertain) : unknown('noTasks'))),
    },
    care: buildCare(data, { live: firstLive, notLive }, { ...ctx, now }),
    githubMinutes: ofRuns(() => known(minutes(sum(done.map((r) => Math.max(0, ms(r.updated_at) - ms(r.run_started_at)) || 0))))),
    aiUsage: unknown('aiUsage'),
  };
}
