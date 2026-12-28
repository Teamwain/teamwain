// core/story/load.mjs — T131 (#1287): reads from GitHub what the story of an app is counted from. GET only, page after page, with a ceiling of requests.
// A list that could not be read whole is named in `missing` (`limit` = the ceiling, `notRead` = GitHub refused it): the numbers made from it are then "not known", never smaller than the truth.
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { labelsOf } from '#core/dispatch/work-shared.mjs';
import { IDEA_LABEL } from '#core/human/constants.mjs';
import { trainNames } from '#core/train/names.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';

/** GitHub allows 5 000 requests an hour (1 000 for the token of a workflow run), so one story never takes them all. */
export const MAX_GETS = 900;
const PAGE = 100, AT_ONCE = 8;
/** GitHub returns at most this many runs for one filter; older ones are asked for by an earlier time. */
const RUNS_PER_FILTER = 1000;
/** ... and at most this many commits of one change, without a word about the rest. */
const COMMITS_PER_PULL = 250;
const REFUSED = [403, 404, 410, 451];
/** The environment GitHub itself gives every publication to GitHub Pages. */
const PAGES_ENVIRONMENT = 'github-pages';
/** Deploy adapter -> its workflows in the names of the train. A trial run says so in its name (`run-name` in templates/workflows/deploy-*.yml). */
const DEPLOY_WORKFLOWS = Object.freeze({ firebase: ['deployHostingWorkflow', 'deployFunctionsWorkflow'], command: ['deployCommandWorkflow'] });
const TRIAL = 'dry-run';

const ms = (iso) => Date.parse(iso ?? '');
const oldest = (list, key) => list.map((x) => x[key]).filter(Boolean).sort((a, b) => ms(a) - ms(b))[0];

/** At most `AT_ONCE` requests at the same time, results in the order of the list. */
async function each(list, make) {
  const out = [], queue = [...list.entries()];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let next = queue.shift(); next; next = queue.shift()) out[next[0]] = await make(next[1]); }));
  return out;
}

/** The counted reader of lists. */
function reader(client, maxGets) {
  const gh = readOnlyGh(client), missing = {};
  let gets = 0;
  const gap = (source, why) => { missing[source] ??= why; };
  /** One page, or null = the list ends here incomplete. */
  const page = async (source, path, n) => {
    if (gets >= maxGets) { gap(source, 'limit'); return null; }
    gets += 1;
    try {
      const data = await gh.call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${n}`);
      return Array.isArray(data) ? data : data?.workflow_runs ?? [];
    } catch (err) { if (!REFUSED.includes(err?.status)) throw err; gap(source, 'notRead'); return null; }
  };
  /** `most` = GitHub gives no more for one question: a list that long may go on, so it is not whole. */
  const list = async (source, path, most = Infinity) => {
    const out = await pages(source, path, most);
    if (out.length >= most) gap(source, 'limit');
    return out;
  };
  const pages = async (source, path, most) => {
    const out = [];
    for (let n = 1; ; n += 1) {
      const items = await page(source, path, n);
      out.push(...(items ?? []));
      if (!items || items.length < PAGE || out.length >= most) return out;
    }
  };
  /** Every run since a moment: GitHub gives the newest first and stops at a thousand, so the rest is asked for by time. */
  const runsSince = async (since) => {
    const found = new Map();
    for (let until = ''; ;) {
      const part = await pages('runs', `/actions/runs?created=${encodeURIComponent(until ? `${since}..${until}` : `>=${since}`)}`, RUNS_PER_FILTER), before = found.size;
      for (const r of part) found.set(r.id, r);
      if (part.length < RUNS_PER_FILTER || missing.runs) break;
      if (found.size === before) { gap('runs', 'limit'); break; }
      until = oldest(part, 'created_at');
    }
    return [...found.values()];
  };
  return { list, runsSince, missing, count: () => gets };
}

/** Successful publications after the first finished change, as `{ at }`; null = nothing in the project says when it deploys. */
async function deploymentsOf(read, { config, train, since }) {
  const adapter = config.adapters?.deploy, names = trainNames(train);
  if (adapter === 'pages') {
    if (!since) return [];
    const later = (await read.list('deployments', `/deployments?environment=${PAGES_ENVIRONMENT}`)).filter((d) => ms(d.created_at) >= ms(since)).sort((a, b) => ms(a.created_at) - ms(b.created_at));
    for (const d of later) {
      const ok = (await read.list('deployments', `/deployments/${d.id}/statuses`)).find((s) => s.state === 'success');
      if (ok) return [{ at: ok.created_at }];
      if (read.missing.deployments) break;
    }
    return [];
  }
  if (!Object.hasOwn(DEPLOY_WORKFLOWS, adapter ?? '') || !names.ok) return null;
  if (!since) return [];
  const runs = await each(DEPLOY_WORKFLOWS[adapter], (key) => read.list('deployments', `/actions/workflows/${encodeURIComponent(names.names[key])}/runs?status=success&created=${encodeURIComponent(`>=${since}`)}`, RUNS_PER_FILTER));
  return runs.flat().filter((r) => !String(r.display_title ?? '').includes(TRIAL)).map((r) => ({ at: r.updated_at }));
}

/** Which issues belong to the story. `issue` = an idea, or any task made from it (the whole idea is told), or a task without an idea; null = the whole project with all its ideas, the oldest first. */
function scopeOf(issues, issue, label) {
  const tasks = issues.filter((i) => labelsOf(i).includes(label)), sources = new Set(tasks.map((i) => ideaSourceOf(i.body)).filter(Boolean));
  const ideas = issues.filter((i) => sources.has(i.number) || labelsOf(i).includes(IDEA_LABEL)).sort((a, b) => ms(a.created_at) - ms(b.created_at));
  if (issue === null) return { ideas, tasks };
  const own = issues.find((i) => i.number === issue);
  if (!own) return null;
  const idea = ideas.find((i) => i.number === (ideaSourceOf(own.body) || issue));
  return { ideas: idea ? [idea] : [], tasks: idea ? tasks.filter((i) => ideaSourceOf(i.body) === idea.number) : [own] };
}

/**
 * @param {object} client GitHub client (core/github/gh.mjs)
 * @param {{ issue?: number|null, config: object, train?: object, wq?: object, maxGets?: number }} o data of the project the story is about
 * @returns {Promise<object|null>} the input of `buildStory`; null = no such issue
 */
export async function loadStory(client, { issue = null, config, train, wq, maxGets = MAX_GETS }) {
  const read = reader(client, maxGets), repo = String(client.repo).toLowerCase(), oldestFirst = 'state=all&sort=created&direction=asc';
  const issues = (await read.list('issues', `/issues?${oldestFirst}`)).filter((i) => !i.pull_request);
  const scope = scopeOf(issues, issue, wq?.labels?.prompt ?? 'prompt');
  if (!scope) { if (!read.missing.issues) return null; return { issue, ideas: [], tasks: [], changes: [], runs: [], deployments: [], missing: read.missing, gets: read.count() }; }
  const numbers = new Set(scope.tasks.map((i) => i.number));
  const pulls = (await read.list('pulls', `/pulls?${oldestFirst}`)).filter((p) => String(p.head?.repo?.full_name ?? '').toLowerCase() === repo && parseRefs(p.body).some((n) => numbers.has(n)));

  const comments = (n) => read.list('comments', `/issues/${n}/comments`);
  const thread = async (i) => ({ issue: i, comments: await comments(i.number), events: await read.list('events', `/issues/${i.number}/events`) });
  const threads = await each([...scope.ideas, ...scope.tasks], thread), ideas = threads.slice(0, scope.ideas.length), tasks = threads.slice(scope.ideas.length);
  const changes = await each(pulls, async (pr) => ({ pr, comments: await comments(pr.number), lines: await read.list('lines', `/pulls/${pr.number}/comments`), reviews: await read.list('reviews', `/pulls/${pr.number}/reviews`), commits: await read.list('commits', `/pulls/${pr.number}/commits`, COMMITS_PER_PULL) }));

  const start = oldest([...scope.ideas, ...scope.tasks], 'created_at');
  const since = oldest(changes.map((c) => c.pr).filter((p) => p.merged_at && !(ms(p.merged_at) < ms(scope.ideas[0]?.created_at))), 'merged_at');
  const deployments = await deploymentsOf(read, { config, train, since });
  const branches = [...new Set(pulls.map((p) => p.head.ref))];
  const runs = issue !== null ? (await each(branches, (b) => read.list('runs', `/actions/runs?branch=${encodeURIComponent(b)}`, RUNS_PER_FILTER))).flat() : start ? await read.runsSince(start) : [];
  return { issue, ideas, tasks, changes, runs, deployments, missing: read.missing, gets: read.count() };
}
