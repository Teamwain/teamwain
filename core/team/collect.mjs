// core/team/collect.mjs — reads what the team view needs from GitHub (T8e). GET only: every read goes through `api.call('GET', ...)` / `api.paginate(...)`.
// Hard sources (repo, collaborators, issues, PRs) failing = the whole audit fails (`TeamReadError`: never a report that looks fine). Soft sources (environments, teams,
// workflow runs, comments of closed PRs) failing = an entry in `unreadable`, which the analysis turns into an error finding.
import { LIMITS, WRITE_LEVEL } from './constants.mjs';

const enc = encodeURIComponent;

/** The audit cannot read a hard source: `kind` = auth | nogh | forbidden | notfound | other (what the message tells the person to do). */
export class TeamReadError extends Error {
  constructor(what, status) {
    super(`cannot read ${what} (${status})`);
    this.what = what;
    this.status = status;
    this.kind = { auth: 'auth', nogh: 'nogh', 401: 'auth', 403: 'forbidden', 404: 'notfound' }[status] ?? 'other';
  }
}

const roleOf = (c) => {
  if (typeof c.role_name === 'string' && c.role_name) return c.role_name;
  const p = c.permissions ?? {};
  return p.admin ? 'admin' : p.maintain ? 'maintain' : p.push ? 'write' : p.triage ? 'triage' : p.pull ? 'read' : 'none';
};
const canPush = (c) => c.permissions?.push === true || c.permissions?.admin === true || WRITE_LEVEL.includes(c.role_name);

/** One environment reviewer: a user `{ type: 'User', login }` or a team `{ type: 'Team', slug }`. */
const reviewerOf = (r) => (r.type === 'Team' ? { type: 'Team', slug: r.reviewer?.slug ?? r.reviewer?.name ?? '' } : { type: 'User', login: r.reviewer?.login ?? '' });

export const environmentOf = (e) => ({
  name: e.name,
  reviewers: (e.protection_rules ?? []).filter((r) => r.type === 'required_reviewers').flatMap((r) => (r.reviewers ?? []).map(reviewerOf)).filter((r) => r.login || r.slug),
});

const commentOf = (c) => ({ id: c.id, user: c.user?.login ?? '', body: String(c.body ?? ''), created_at: c.created_at ?? '' });
const prOf = (p) => ({
  number: p.number, title: p.title ?? '', author: p.user?.login ?? '', draft: p.draft === true, state: p.state, headSha: p.head?.sha ?? '',
  assignees: (p.assignees ?? []).map((a) => a.login), requested: (p.requested_reviewers ?? []).map((a) => a.login), updated_at: p.updated_at ?? '',
});

/**
 * @param {{ call: Function, paginate: Function }} api read-only client with absolute paths
 * @param {string} repo owner/name
 * @returns {Promise<object>} the raw snapshot (see core/team/analyze.mjs)
 */
export async function collect(api, repo) {
  const base = `/repos/${repo}`;
  const unreadable = [];
  const hard = async (what, fn) => { try { return await fn(); } catch (e) { throw new TeamReadError(what, e.status ?? 'other'); } };
  const soft = async (what, fn, fallback) => { try { return await fn(); } catch (e) { unreadable.push({ what, status: e.status ?? 'other' }); return fallback; } };
  const get = (path) => api.call('GET', path);

  const info = await hard('repository', () => get(base));
  const isOrg = info.owner?.type === 'Organization';
  const collaborators = (await hard('collaborators', () => api.paginate(`${base}/collaborators?affiliation=all`))).map((c) => ({ login: c.login, role: roleOf(c), canPush: canPush(c), bot: c.type === 'Bot' || /\[bot\]$/.test(c.login) }));
  const issuesRaw = await hard('issues', () => api.paginate(`${base}/issues?state=open`));
  const issues = issuesRaw.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title ?? '', author: i.user?.login ?? '', assignees: (i.assignees ?? []).map((a) => a.login), labels: (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)) }));
  const openRaw = (await hard('pull requests', () => api.paginate(`${base}/pulls?state=open`))).map(prOf);
  if (openRaw.length > LIMITS.maxOpenPulls) unreadable.push({ what: 'pull requests (more than the limit)', status: 'limit' });

  const comments = (n) => api.paginate(`${base}/issues/${n}/comments`).then((l) => l.map(commentOf));
  const pulls = [];
  for (const p of openRaw.slice(0, LIMITS.maxOpenPulls)) pulls.push({ ...p, comments: await hard(`comments of #${p.number}`, () => comments(p.number)) });
  const closedRaw = await soft('closed pull requests', async () => (await get(`${base}/pulls?state=closed&sort=updated&direction=desc&per_page=${LIMITS.recentClosedPulls}`)).map(prOf), []);
  const closed = [];
  for (const p of closedRaw) closed.push({ ...p, comments: await soft(`comments of #${p.number}`, () => comments(p.number), []) });

  const environments = (await soft('environments', () => api.paginate(`${base}/environments`), null))?.map(environmentOf) ?? null;
  const repoTeams = isOrg ? await soft('repository teams', async () => (await api.paginate(`${base}/teams`)).map((x) => ({ slug: x.slug, permission: x.permission })), []) : [];
  const teamSlugs = [...new Set((environments ?? []).flatMap((e) => e.reviewers.filter((r) => r.type === 'Team').map((r) => r.slug)))].slice(0, LIMITS.maxTeams);
  const teamMembers = {};
  for (const slug of teamSlugs) teamMembers[slug] = await soft(`members of team ${slug}`, async () => (await api.paginate(`/orgs/${enc(info.owner?.login ?? '')}/teams/${enc(slug)}/members`)).map((m) => m.login), null);

  const runsOf = (status) => soft(`workflow runs (${status})`, async () => itemsOfRuns(await get(`${base}/actions/runs?status=${status}&per_page=${LIMITS.runsPerPage}`)), []);
  const running = await runsOf('in_progress');
  const waiting = await runsOf('waiting');
  const recent = await soft('workflow runs (recent)', async () => itemsOfRuns(await get(`${base}/actions/runs?status=completed&per_page=${LIMITS.runsPerPage}`)), []);
  const approvals = [];
  for (const run of recent.slice(0, LIMITS.approvalRuns)) {
    const list = await soft(`approvals of run ${run.id}`, async () => await get(`${base}/actions/runs/${run.id}/approvals`), []);
    for (const a of Array.isArray(list) ? list : []) approvals.push({ run: run.id, name: run.name, at: run.updated_at, by: a.user?.login ?? '', state: a.state ?? '', environments: (a.environments ?? []).map((e) => e.name) });
  }
  return { repo, ownerType: isOrg ? 'organization' : 'user', owner: info.owner?.login ?? '', isPrivate: info.private === true, collaborators, repoTeams, environments, teamMembers, issues, pulls, closed, runs: { running, waiting, approvals }, unreadable };
}

const itemsOfRuns = (data) => (data?.workflow_runs ?? []).map((r) => ({ id: r.id, name: r.name ?? r.display_title ?? '', actor: r.actor?.login ?? '', event: r.event ?? '', updated_at: r.updated_at ?? '' }));
