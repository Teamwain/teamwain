// worker/src/fleet-pick.mjs — T35j (#1149, part 3 of the proposal in #490): which waiting tasks of several projects on one AI subscription may start now. Pure: no network, no clock, no writes.
// NOT-WIRED(#490): the shared queue on the server (T35l) calls it; until then nothing is started by this file. Not verified live.

export const OVERDUE_MS = 24 * 3600 * 1000; // a task that waits LONGER than this goes first (exactly 24 hours is not overdue yet)
export const MAX_PROJECTS = 10; // projects in one shared queue

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const isId = (v) => Number.isSafeInteger(v) && v > 0;
const COUNTS = ['cap', 'starting', 'running', 'fixing'];

/** Why the input cannot be used, or null. Fixed texts with a position only: no value from the input gets into a log. */
function problemOf({ now, limit, projects }) {
  if (!Number.isFinite(now)) return 'now is not a time';
  if (!isCount(limit)) return 'limit is not a whole number >= 0';
  if (!Array.isArray(projects)) return 'projects is not a list';
  if (projects.length > MAX_PROJECTS) return `more than ${MAX_PROJECTS} projects`;
  const ids = new Set();
  for (const [i, p] of projects.entries()) {
    const at = `project at position ${i + 1}`;
    if (!isId(p?.id)) return `${at}: id is not a whole number > 0`;
    if (ids.has(p.id)) return `${at}: the same project twice`;
    ids.add(p.id);
    if (!Number.isFinite(p.order)) return `${at}: order is not a number`;
    for (const key of COUNTS) if (!isCount(p[key])) return `${at}: ${key} is not a whole number >= 0`;
    if (!Array.isArray(p.waiting)) return `${at}: waiting is not a list`;
    const tasks = new Set();
    for (const [j, task] of p.waiting.entries()) {
      const which = `${at}, task at position ${j + 1}`;
      if (!isId(task?.id)) return `${which}: id is not a whole number > 0`;
      if (tasks.has(task.id)) return `${which}: the same task twice`;
      tasks.add(task.id);
      if (!Number.isFinite(task.queuedAt)) return `${which}: queuedAt is not a time`;
    }
  }
  return null;
}

/**
 * Who is next. Times are ms epoch; `order`: a lower number is more important.
 * `projects`: [{ id, order, cap, starting, running, fixing, waiting: [{ id, queuedAt }] }] — `id` of a project = repository number, of a task = issue number (unique inside its project).
 * A task being started, running or being fixed takes a place, both in the shared `limit` and in the `cap` of its project.
 * @returns {{ start: { project: number, task: number }[], error: string|null }} `start` in the order of starting; a wrong input starts nothing and `error` says why.
 */
export function pick(input) {
  const error = problemOf(input ?? {});
  if (error) return { start: [], error };
  const { now, limit, projects } = input;
  const busyOf = (p) => p.starting + p.running + p.fixing;
  let free = limit - projects.reduce((sum, p) => sum + busyOf(p), 0);
  const room = new Map(projects.map((p) => [p.id, p.cap - busyOf(p)]));
  // Every tie ends at an id, so the result does not depend on the order of the input.
  const byProject = (a, b) => a.order - b.order || a.project - b.project;
  const byAge = (a, b) => a.queuedAt - b.queuedAt;
  const queue = projects.flatMap((p) => p.waiting.map((w) => ({ project: p.id, order: p.order, task: w.id, queuedAt: w.queuedAt })));
  const isOverdue = (e) => now - e.queuedAt > OVERDUE_MS;
  const overdue = queue.filter(isOverdue).sort((a, b) => byAge(a, b) || byProject(a, b) || a.task - b.task);
  const others = queue.filter((e) => !isOverdue(e)).sort((a, b) => byProject(a, b) || byAge(a, b) || a.task - b.task);
  const start = [];
  for (const { project, task } of [...overdue, ...others]) {
    if (free <= 0) break;
    if (room.get(project) <= 0) continue; // a full project is skipped, its place goes to the next one
    start.push({ project, task });
    room.set(project, room.get(project) - 1);
    free -= 1;
  }
  return { start, error: null };
}
