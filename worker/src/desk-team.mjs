// worker/src/desk-team.mjs — T86n (#1093): what the project overview adds about the team: which job really runs, how the last publication ended and what this month brought. Only reading, with the rights the App
// already has: Actions through the step token `approve` (projects.mjs), the rest through the narrowed token of the person. What cannot be read is null, never a guess, and never stops the overview.
import { gh, OPEN_PAGE } from './github.mjs';
import { isFixReview, taskOf } from './desk-text.mjs';

/** The only workflow that says the same in every project with a web (deploy-pages). Another way of publishing = nothing is said. */
export const PUBLISH_FILE = 'deploy-pages.yml';
/** Its job that really puts the web out. A green run proves nothing: without a web, and after the checklist of a push, the job is skipped and the run still ends green. */
const PUBLISH_JOB = 'deploy';
/** THE rule what counts as a publication, also for the steps of invited people (steps-cron.mjs): the jobs of one run -> true | false | null (no such job, not known). PURE */
export function hasPublished(jobs) {
  const job = jobs?.find((j) => j?.name === PUBLISH_JOB);
  return job ? job.conclusion === 'success' : null;
}
const PUBLISH_RUNS = 20;
/** Workflows whose run IS a working AI -> who. A session of Claude runs outside GitHub, so no run proves it and nothing is claimed. */
export const SESSION_RUNS = Object.freeze({ '.github/workflows/codex-session.yml': 'codex', '.github/workflows/agent-session.yml': 'agent', 'dynamic/copilot-swe-agent/copilot': 'copilot' });
/** `run-name` of the two session workflows (templates/workflows). */
const SESSION_TITLE = /^(?:Codex|Agent) session - issue #([1-9]\d{0,8}) \(/;
const IDEA_SOURCE = /<!-- teamwain-idea-source: #([1-9]\d{0,8}) -->/;

const orNull = async (work) => { try { return await work(); } catch { return null; } };
const time = (at) => Date.parse(at ?? '');

/** PURE: runs in progress -> `[{ task, who, since }]`; `changes` = open changes of this repository, to find the task of a run that names only its branch. A run that belongs to no task is left out. */
export function jobsOf(runs, changes) {
  return (runs ?? []).flatMap((run) => {
    const path = String(run?.path ?? '').split('@')[0];
    if (run?.status !== 'in_progress' || !Object.hasOwn(SESSION_RUNS, path) || Number.isNaN(time(run.run_started_at))) return [];
    const change = SESSION_RUNS[path] === 'copilot' ? changes.find((pr) => pr.head?.ref === run.head_branch) : null;
    const task = change ? taskOf(change.body) : Number(SESSION_TITLE.exec(run.display_title ?? '')?.[1]) || null;
    return task ? [{ task, who: SESSION_RUNS[path], since: run.run_started_at }] : [];
  });
}

/**
 * How the last publication from the main branch ended -> `{ ok, at }` | null (not known). One call for the runs (the newest first) and ONE for the jobs of a single run, so the run is chosen with care:
 * a failed run on top is asked whether it failed before the web was out, or only after (the comment under the change). Green runs on top can hide no failure, so one of them that really published is enough
 * for a success; the one asked is a run of a push or of a person, because those of the checklist mostly skip. `at` = null when a newer green run may have published too. When the only green run skipped,
 * the failed one below it is the last publication.
 */
async function lastPublished(fetch, token, { owner, name }, branch) {
  const read = (path) => gh(fetch, { token, path: `/repos/${owner}/${name}/actions/${path}`, code: 'runs' });
  const listed = (await read(`workflows/${PUBLISH_FILE}/runs?status=completed&branch=${encodeURIComponent(branch)}&per_page=${PUBLISH_RUNS}`))?.workflow_runs ?? [];
  const runs = listed.filter((r) => r.head_branch === branch && ['success', 'failure'].includes(r.conclusion));
  if (!runs.length) return null;
  const failedAt = runs.findIndex((r) => r.conclusion === 'failure'), green = failedAt < 0 ? runs : runs.slice(0, failedAt);
  const run = green.find((r) => r.event !== 'workflow_run') ?? runs[0];
  const published = hasPublished((await read(`runs/${Number(run.id)}/jobs?per_page=30`))?.jobs);
  if (published === null) return null;
  if (published) return { ok: true, at: run === runs[0] ? run.updated_at : null };
  return failedAt >= 0 && green.length <= 1 ? { ok: false, at: runs[failedAt].updated_at } : null;
}

/** `{ jobs, published }`: who works right now and `lastPublished`; null = could not be read. */
export async function teamNow({ fetch }, token, { owner, name }, branch, changes) {
  if (!token) return { jobs: null, published: null };
  const [jobs, published] = await Promise.all([
    orNull(async () => jobsOf((await gh(fetch, { token, path: `/repos/${owner}/${name}/actions/runs?status=in_progress&per_page=${OPEN_PAGE}`, code: 'runs' }))?.workflow_runs, changes)),
    orNull(() => lastPublished(fetch, token, { owner, name }, branch)),
  ]);
  return { jobs, published };
}

const median = (list) => { const s = [...list].sort((a, b) => a - b), mid = s.length >> 1; return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2; };

/**
 * PURE: the numbers of the month. `closed` = issues and changes closed and touched since `from`, `open` = the open ones, `comments` = written since then.
 * done = tasks with an accepted change; minutes = the middle time from the idea (or the task, when it came from no idea) to the last accepted change, over `timed` tasks; returned = verdicts "fix" of the review
 * on changes accepted afterwards. more = which counts are only "at least", because a list they come from was full: `done` (then the time is not told either) and `returned`.
 */
export function monthOf({ closed, open, comments, owner, from }) {
  const start = time(from), full = closed.length >= OPEN_PAGE, more = { done: full, returned: full || comments.length >= OPEN_PAGE };
  const issues = new Map([...open, ...closed].filter((i) => !i.pull_request).map((i) => [i.number, i]));
  const merged = new Map(closed.filter((i) => time(i.pull_request?.merged_at) >= start).map((i) => [i.number, { at: time(i.pull_request.merged_at), task: taskOf(i.body) }]));
  const done = new Map();
  for (const { at, task } of merged.values()) if (task) done.set(task, Math.max(at, done.get(task) ?? 0));
  const times = [...done].map(([task, at]) => {
    const issue = issues.get(task), idea = IDEA_SOURCE.exec(issue?.body ?? '');
    return at - time((idea ? issues.get(Number(idea[1])) : issue)?.created_at);
  }).filter((ms) => ms >= 0);
  const returned = comments.filter((c) => {
    const change = merged.get(Number(/\/(\d+)$/.exec(c.issue_url ?? '')?.[1]));
    return change && c.user?.login?.toLowerCase() === owner.toLowerCase() && isFixReview(c.body) && time(c.created_at) >= start && time(c.created_at) < change.at;
  }).length;
  return { from, done: done.size, timed: times.length, minutes: times.length && !full ? Math.round(median(times) / 60_000) : null, returned, more };
}

/** The month so far (UTC), two calls; null = could not be read. `open` = a promise of the open issues, already asked for by the overview. */
export function month({ fetch, now, session: { token } }, { owner, name }, open) {
  const d = new Date(now()), from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().replace('.000Z', 'Z');
  const list = (what, more) => gh(fetch, { token, path: `/repos/${owner}/${name}/issues${what}?since=${from}&per_page=${OPEN_PAGE}&direction=desc&${more}`, code: 'month' });
  return orNull(async () => {
    const [closed, comments, issues] = await Promise.all([list('', 'state=closed&sort=updated'), list('/comments', 'sort=created'), open]);
    return monthOf({ closed, comments, open: issues, owner, from });
  });
}
