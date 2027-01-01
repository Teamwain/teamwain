// worker/src/github.mjs — the calls the wizard backend makes to GitHub (T28d, #468). `fetch` is injected (tests run without network).
// Three kinds of token (review of #473): the USER-to-server token says who is signed in and that they are an admin of the repository (and opens the
// installation issue, see projects.mjs); the app JWT only finds the installation of ONE repository and mints an installation token limited to that
// repository and to the permissions of the step. A repository is made with the user token, after a click of the person (make.mjs, T125), or by them on github.com/new. Errors are fixed codes; a body is never logged.
export const API = 'https://api.github.com';
export const WEB = 'https://github.com';
const API_VERSION = '2022-11-28';
const AGENT = 'teamwain-wizard';

export class GitHubError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

const headersOf = (token, body) => ({ Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': API_VERSION, 'User-Agent': AGENT, ...(body ? { 'Content-Type': 'application/json' } : {}) });
/** GitHub only says "too many questions": no answer to what was asked. */
const isLimited = (res) => res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after');

/** One REST call -> parsed JSON (or null for 204 / an empty body). A non-2xx answer throws GitHubError(code, status) unless `allow` lists the status (then `{ status }` is returned, with `limited` when GitHub only says "too many questions"). */
export async function gh(fetchFn, { token, method = 'GET', path, body, code, allow = [] }) {
  const res = await fetchFn(`${API}${path}`, {
    method,
    headers: headersOf(token, body),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (allow.includes(res.status)) return { status: res.status, ...(isLimited(res) ? { limited: true } : {}) };
  if (!res.ok) throw new GitHubError(code, res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Address of the consent page of GitHub (user-to-server OAuth of the GitHub App). */
/** `pick` = GitHub asks which account, also when one is signed in there (`prompt`, docs.github.com: generating a user access token for a GitHub App). */
export function authorizeUrl({ clientId, redirectUri, state, pick = false }) {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, allow_signup: 'true', ...(pick ? { prompt: 'select_account' } : {}) });
  return `${WEB}/login/oauth/authorize?${q}`;
}

/** code -> `{ token, expiresIn, refresh, refreshIn }` (`refresh` = '' when the App does not give one). The client secret goes only in the POST body to github.com. */
export async function exchangeCode(fetchFn, { clientId, clientSecret, code, redirectUri }) {
  const res = await fetchFn(`${WEB}/login/oauth/access_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': AGENT },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
  });
  if (!res.ok) throw new GitHubError('oauth-exchange', res.status);
  const data = await res.json();
  if (!data || typeof data.access_token !== 'string' || !data.access_token) throw new GitHubError('oauth-exchange', 400);
  return tokensOf(data);
}
const tokensOf = (data) => ({ token: data.access_token, expiresIn: Number.isInteger(data.expires_in) ? data.expires_in : null, refresh: typeof data.refresh_token === 'string' ? data.refresh_token : '', refreshIn: Number.isInteger(data.refresh_token_expires_in) ? data.refresh_token_expires_in : null });
/**
 * CH56: a refresh token -> new ones, in the shape of `exchangeCode`. GitHub takes each refresh token once, and the old access token ends with it. `refresh-rejected` = GitHub says that it is dead; every other failure says nothing about it.
 */
export async function refreshTokens(fetchFn, { clientId, clientSecret, refresh, limitMs = 8000 }) {
  let res;
  try {
    res = await fetchFn(`${WEB}/login/oauth/access_token`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': AGENT }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: refresh }), signal: AbortSignal.timeout(limitMs) });
  } catch { throw new GitHubError('oauth-refresh', 502); }
  const data = res.ok ? await res.json().catch(() => null) : null;
  if (['bad_refresh_token', 'invalid_grant'].includes(data?.error)) throw new GitHubError('refresh-rejected', 400);
  if (typeof data?.access_token !== 'string' || !data.access_token || typeof data.refresh_token !== 'string' || !data.refresh_token) throw new GitHubError('oauth-refresh', 502);
  return tokensOf(data);
}

export const currentUser = (f, token) => gh(f, { token, path: '/user', code: 'user' });

/** The installation of the app on ONE repository (app JWT), or null when the app is not installed there. */
export async function repoInstallation(f, jwt, owner, name) {
  const r = await gh(f, { token: jwt, path: `/repos/${owner}/${name}/installation`, code: 'installation', allow: [404] });
  return r?.status === 404 ? null : r;
}

/** T125 (#1276): the installation of the app on the account of a person (app JWT), or null; `permissions` = what they have agreed to. */
export async function userInstallation(f, jwt, login) {
  const r = await gh(f, { token: jwt, path: `/users/${encodeURIComponent(login)}/installation`, code: 'installation', allow: [404] });
  return r?.status === 404 ? null : r;
}
/** The installations of the app the PERSON has something to do with (user token; one page of 100). */
export async function appInstallations(f, token) {
  const r = await gh(f, { token, path: '/user/installations?per_page=100', code: 'installation' });
  return Array.isArray(r?.installations) ? r.installations : [];
}
/** T261 (#1589): the projects of one installation the PERSON can see too (user token; one page of 100). */
export async function installationProjects(f, token, id, page) {
  const r = await gh(f, { token, path: `/user/installations/${Number(id)}/repositories?per_page=100&page=${Number(page)}`, code: 'mine' });
  return Array.isArray(r?.repositories) ? r.repositories : [];
}
/** What stands in a step made from an idea (SOURCE of wizard/js/steps.js; a test compares them). */
export const STEP_MARK = '<!-- teamwain-idea-source: #';
/** T261: the open issues with one of the labels in the projects of these accounts -> a Map `owner/name` in small letters -> `[{ labels, since }]`. One question, whatever the number of projects. */
export async function openSteps(f, token, accounts, labels) {
  const q = `is:issue is:open label:${labels.map((l) => `"${l}"`).join(',')} ${accounts.map((a) => `user:${a}`).join(' ')}`;
  const r = await gh(f, { token, path: `/search/issues?${new URLSearchParams({ q, sort: 'updated', per_page: '100' })}`, code: 'mine' });
  const found = new Map();
  for (const i of r?.items ?? []) {
    const ref = String(i?.repository_url ?? '').split('/').slice(-2).join('/').toLowerCase();
    found.set(ref, [...(found.get(ref) ?? []), { labels: (Array.isArray(i?.labels) ? i.labels : []).map((l) => String(l?.name ?? l)), since: Date.parse(i?.updated_at) || 0, made: String(i?.body ?? '').includes(STEP_MARK) }]);
  }
  return found;
}
/** T101h (#1167): the installation of the app on the account of a company, or null. Asked with the token of the PERSON, so GitHub shows only one they have something to do with: nobody learns from us which companies have the app. */
export async function companyInstallation(f, token, company) {
  return (await appInstallations(f, token)).find((i) => i?.account?.type === 'Organization' && String(i.account.login).toLowerCase() === company.toLowerCase()) ?? null;
}
/**
 * T125: a new repository from the template -> `{ repo }`, `{ taken }` (the name is used), `{ busy }` or `{ status, contents }` = GitHub does not let us; `contents` = it wants the right to read files too, which this app does not have.
 * The text of GitHub is only looked at here, never handed on.
 */
export async function generateRepo(fetchFn, token, template, body) {
  const res = await fetchFn(`${API}/repos/${template}/generate`, { method: 'POST', headers: headersOf(token, body), body: JSON.stringify(body) });
  if (res.ok) return { repo: await res.json() };
  if (isLimited(res)) return { busy: true };
  if (res.status === 401 || res.status >= 500) throw new GitHubError('make', res.status);
  if (res.status === 422 && /already exists/i.test(await res.text())) return { taken: true };
  return { status: res.status, contents: /\bcontents=/.test(res.headers.get('x-accepted-github-permissions') ?? '') };
}

/** Installation token for that ONE repository (`repo` = its name, or its number: a project made again under the same name is another one, T135) and only the given permissions (it can never exceed the app's own); valid 1 hour, never stored. */
export async function installationToken(f, jwt, installationId, repo, permissions) {
  const r = await gh(f, { token: jwt, method: 'POST', path: `/app/installations/${Number(installationId)}/access_tokens`, body: { ...(typeof repo === 'number' ? { repository_ids: [repo] } : { repositories: [repo] }), permissions }, code: 'installation-token' });
  if (typeof r?.token !== 'string' || !r.token) throw new GitHubError('installation-token', 502);
  return r.token;
}

/**
 * Install page of the app with the account preselected (`/permissions`, `suggested_target_id`, `repository_ids[]`: GitHub docs "Migrating OAuth apps to GitHub Apps")
 * plus `state` (docs "Sharing your GitHub App"). With `repoId` ONE repository is preselected; without it (T43: the repository is private and the app cannot see it yet)
 * the person picks the repository on GitHub; without `targetId` (T125: nobody is signed in yet) they pick the account too, or GitHub takes the only one they have. GitHub may then preselect ALL repositories (old note from the docs above), so the wizard tells them to choose
 * "Only select repositories" and blocks on scope 'all'; tokens of this Worker are always limited to the one repository anyway (installationToken).
 */
export function installUrl({ slug, targetId, repoId, state }) {
  if (targetId === undefined) return `${WEB}/apps/${encodeURIComponent(slug)}/installations/new?${new URLSearchParams({ state })}`;
  const q = new URLSearchParams({ suggested_target_id: String(targetId) });
  if (repoId !== undefined && repoId !== null) q.append('repository_ids[]', String(repoId));
  q.set('state', state);
  return `${WEB}/apps/${encodeURIComponent(slug)}/installations/new/permissions?${q}`;
}

/** Public facts about an account by its name (`type` = User | Organization), or null. */
export async function getAccount(f, token, login) {
  const r = await gh(f, { token, path: `/users/${encodeURIComponent(login)}`, code: 'account', allow: [404] });
  return r?.status === 404 ? null : r;
}

/** What ONE login may do in the project: admin | write | read | none (`metadata: read`; GitHub calls maintain `write` and triage `read` here). */
export async function permissionOf(f, token, owner, name, login) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/collaborators/${encodeURIComponent(login)}/permission`, code: 'permission', allow: [404] });
  return typeof r?.permission === 'string' ? r.permission : 'none';
}

export const getRepo = (f, token, owner, name) => gh(f, { token, path: `/repos/${owner}/${name}`, code: 'repo', allow: [404] });

const RUNS_SEEN = 20;
/** Every state of a run that has not finished (the filter `status` of GitHub), in the order in which a run goes through them. */
export const OPEN_STATES = Object.freeze(['requested', 'queued', 'pending', 'waiting', 'in_progress']);
/** The conclusions of a run that failed. */
export const FAILED = Object.freeze(['failure', 'cancelled', 'timed_out', 'startup_failure']);
/** Which run began last? One that was started again keeps the time it was made at, so the time of its last start counts (T140). */
const startOf = (run) => Date.parse(run?.run_started_at ?? run?.created_at);
const latestOf = (runs) => runs.reduce((a, b) => (a && !(startOf(b) > startOf(a)) ? a : b), null);
/** The latest run of a workflow file that did something (Actions: read), or null. Every new issue starts one and most of them are skipped at once, so a skipped one says nothing about the installation behind it (T101h). One run is asked for first, a page only when that one was skipped; when the whole page was, GitHub is asked for the newest run of each state under way and of each failure, however far they stand (`far` may remember that answer: it takes a question for each). */
export async function latestRun(f, token, owner, name, file, far = (ask) => ask()) {
  const ask = async (query) => { const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}/runs?${query}`, code: 'runs', allow: [404] }); return r?.status === 404 ? [] : r?.workflow_runs ?? []; };
  const did = (runs) => latestOf(runs.filter((x) => x?.conclusion !== 'skipped')), [newest] = await ask('per_page=1');
  if (!newest || did([newest])) return newest ?? null;
  return did(await ask(`per_page=${RUNS_SEEN}`)) ?? await far(async () => {
    const found = [];
    for (const status of [...OPEN_STATES, ...FAILED]) found.push(...await ask(`status=${status}&per_page=1`)); // one after another: a run that moves on meanwhile is met in a later state
    return latestOf(found);
  }) ?? newest;
}

const OPEN_SEEN = 5;
/** The runs of the workflow that have not finished yet, however many newer ones stand before them (T101g) -> `{ runs, more }`, `more` = there are others we did not see. GitHub is asked for a few runs of each such state: a page of a hundred whole runs has over a megabyte and does not see further (T101h). One after another in that order, so a run that moves on meanwhile is met in the next state. */
export async function openRuns(f, token, owner, name, file) {
  const runs = [];
  let more = false;
  for (const status of OPEN_STATES) {
    const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}/runs?status=${status}&per_page=${OPEN_SEEN}`, code: 'runs', allow: [404] });
    if (r?.status === 404) break; // no such workflow, so no run of it either
    const found = r?.workflow_runs ?? [];
    runs.push(...found);
    more ||= found.length >= OPEN_SEEN;
  }
  return { runs, more };
}

/** true when a run of the workflow finished with `success` (Actions: read). T24c: the installation is "done" by this, so the app needs no Contents permission. `status=success` is the conclusion filter of GitHub. */
export async function hasSuccessfulRun(f, token, owner, name, file) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}/runs?status=success&per_page=1`, code: 'runs', allow: [404] });
  return r?.status !== 404 && Array.isArray(r?.workflow_runs) && r.workflow_runs.length > 0;
}

/** true when GitHub knows the workflow file (Actions: read): a workflow is registered once its file is on the default branch. T24c: replaces the Contents lookup of the file. */
export async function workflowExists(f, token, owner, name, file) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}`, code: 'workflow', allow: [404] });
  return r?.status !== 404;
}

/**
 * Revokes a user-to-server token at GitHub (`DELETE /applications/{client_id}/token`, Basic auth with the app's client id and secret; 204 = revoked, 404 = already invalid).
 * Never throws for 404; any other failure is a GitHubError with a fixed code (the caller logs the code and goes on: the session is deleted anyway).
 */
export async function revokeUserToken(fetchFn, { clientId, clientSecret, token }) {
  const res = await fetchFn(`${API}/applications/${encodeURIComponent(clientId)}/token`, {
    method: 'DELETE',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': API_VERSION, 'User-Agent': AGENT, 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: token }),
  });
  if (res.status !== 204 && res.status !== 404) throw new GitHubError('revoke-token', res.status);
}

export const createIssue = (f, token, owner, name, { title, body, labels }) =>
  gh(f, { token, method: 'POST', path: `/repos/${owner}/${name}/issues`, body: { title, body, ...(labels ? { labels } : {}) }, code: 'issue' });

export const listIssues = (f, token, owner, name) => gh(f, { token, path: `/repos/${owner}/${name}/issues?state=all&per_page=${ISSUES_PAGE}`, code: 'issues' });

/** Comments of one issue (Issues: read; first page of 100, oldest first). */
export const listIssueComments = (f, token, owner, name, number) => gh(f, { token, path: `/repos/${owner}/${name}/issues/${Number(number)}/comments?per_page=100`, code: 'comments' });

/** Metadata only (name, dates) - GitHub never returns a secret value. */
export async function hasSecret(f, token, owner, name, secret) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/secrets/${secret}`, code: 'secret', allow: [404] });
  return r?.status !== 404;
}

// T69g (#655): the calls of the Cron Trigger (tick-cron.mjs). One `gh()` call each; the app JWT lists installations, tokens are made per installation / repository.
export const listAppInstallations = (f, jwt, page = 1) => gh(f, { token: jwt, path: `/app/installations?per_page=100&page=${Number(page)}`, code: 'installations' });

/** What GitHub tells the app about itself (T98g, #1090); `installations_count` is one number without a list. */
export const appInfo = (f, jwt) => gh(f, { token: jwt, path: '/app', code: 'app' });

/** Installation token for ALL repositories of the installation, metadata only (to list them); never used for anything else. */
export async function installationTokenAll(f, jwt, installationId, permissions = { metadata: 'read' }) {
  const r = await gh(f, { token: jwt, method: 'POST', path: `/app/installations/${Number(installationId)}/access_tokens`, body: { permissions }, code: 'installation-token' });
  if (typeof r?.token !== 'string' || !r.token) throw new GitHubError('installation-token', 502);
  return r.token;
}

/** `{ repositories: [{ name, full_name, default_branch, ... }] }` of an installation (one page of 100; `page` is 1-based). */
export const installationRepos = (f, token, page = 1) => gh(f, { token, path: `/installation/repositories?per_page=100&page=${Number(page)}`, code: 'repos' });

export async function hasLabel(f, token, owner, name, label) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/labels/${encodeURIComponent(label)}`, code: 'label', allow: [404] });
  return r?.status !== 404;
}

/** Number of OPEN ISSUES (not pull requests) with the label among the first 100 hits (the issues endpoint lists pull requests too). */
export async function openIssueCount(f, token, owner, name, label) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`, code: 'issues' });
  return Array.isArray(r) ? r.filter((i) => !i.pull_request).length : 0;
}

/** `workflow_dispatch` of one workflow file (needs Actions: write); the body is only `{ ref }`, no inputs. */
export const dispatchWorkflow = (f, token, owner, name, file, ref, inputs) =>
  gh(f, { token, method: 'POST', path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}/dispatches`, body: inputs ? { ref, inputs } : { ref }, code: 'dispatch' }); // `inputs` (T69n3a) only when given: the body stays `{ ref }` for the other jobs

// T69d (#663): the calls of the runner watch (runner-watch.mjs). Actions: read for runs and jobs, Issues: write only for the alert issue.
/** Names of the labels of the repository (one page of 100; `truncated` = there may be more, so an absent name is not proof). */
export async function repoLabels(f, token, owner, name) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/labels?per_page=100`, code: 'labels' });
  const list = Array.isArray(r) ? r : [];
  const names = new Set(list.map((l) => String(l?.name ?? '').toLowerCase())); // GitHub label names are case-insensitive (GET /labels/{name} matched any case)
  return { has: (label) => names.has(String(label).toLowerCase()), truncated: list.length >= 100 };
}

/** Workflow runs in `status` (queued | in_progress) created at or before `before` (ms epoch; GitHub `created` filter `<=date`), newest first, one page of 20. */
export async function workflowRuns(f, token, owner, name, status, before) {
  const created = encodeURIComponent(`<=${new Date(before).toISOString().replace(/\.\d{3}Z$/, 'Z')}`);
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/runs?status=${status}&created=${created}&per_page=20`, code: 'runs' });
  return Array.isArray(r?.workflow_runs) ? r.workflow_runs : [];
}

/** Jobs of one run (`labels`, `status`, `created_at`; one page of 100). */
export async function runJobs(f, token, owner, name, runId) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/runs/${Number(runId)}/jobs?per_page=100`, code: 'jobs' });
  return Array.isArray(r?.jobs) ? r.jobs : [];
}

/** OPEN issues (not pull requests) with the label, among the first 100 hits. */
export async function openIssues(f, token, owner, name, label) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`, code: 'issues' });
  return Array.isArray(r) ? r.filter((i) => !i.pull_request) : [];
}

/** One issue (Issues: read), or null when it was deleted. */
export async function getIssue(f, token, owner, name, number) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/issues/${Number(number)}`, code: 'issue-read', allow: [404, 410] });
  return r?.status === 404 || r?.status === 410 ? null : r;
}
export const closeIssue = (f, token, owner, name, number) =>
  gh(f, { token, method: 'PATCH', path: `/repos/${owner}/${name}/issues/${Number(number)}`, body: { state: 'closed', state_reason: 'completed' }, code: 'issue-close' });

// T73h (#843): the access lent to the browser of the person.
/**
 * "Create a scoped access token": from the user token a second one for ONE repository and the given permissions, still of the same person -> `{ token, installation }`
 * (`installation` = what GitHub says it can do; the caller checks it). An answer with the same token is not a narrowed one: error.
 */
export async function scopedUserToken(fetchFn, { clientId, clientSecret, token, owner, repoId, permissions }) {
  const res = await fetchFn(`${API}/applications/${encodeURIComponent(clientId)}/token/scoped`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': API_VERSION, 'User-Agent': AGENT, 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: token, target: owner, repository_ids: [repoId], permissions }),
  });
  if (!res.ok) throw new GitHubError('scoped-token', res.status);
  const r = await res.json();
  if (typeof r?.token !== 'string' || !r.token || r.token === token) throw new GitHubError('scoped-token', 502);
  return { token: r.token, installation: r.installation };
}

/**
 * true when the narrowed user token reaches this one repository and no other of the installation. A list with one project proves it. A longer one proves nothing either way (T127, #1278: with the app
 * in four projects no plan could be opened): so the token is tried on another project of the list, and GitHub has to refuse it. A private one is only read. A public one anybody can read, so there
 * it is an issue without a title: whoever may write gets 422 and nothing is made. A refusal is 403 or 404; anything else is no proof, and neither is a project where GitHub refuses everybody
 * (an archived public one, a switched off one, one without issues), nor a 403 that only means too many questions.
 */
export async function reachesOnly(f, token, installationId, repoId) {
  const r = await gh(f, { token, path: `/user/installations/${Number(installationId)}/repositories?per_page=100`, code: 'token-repos' });
  const list = Array.isArray(r?.repositories) ? r.repositories : [], others = list.filter((x) => x?.id !== repoId);
  if (others.length === list.length) return false; // not even the project it was made for
  if (!others.length) return r.total_count === 1;
  const fit = others.filter((x) => x?.disabled !== true && x?.has_issues !== false && (x?.private === true || x?.archived !== true));
  const other = fit.find((x) => x.private === true) ?? fit[0], of = /^[\w.-]+\/[\w.-]+$/.test(other?.full_name ?? '') ? `/repos/${other.full_name}/issues` : null;
  if (!of) return false;
  const answer = await gh(f, { token, code: 'token-repos', allow: [403, 404], ...(other.private === true ? { path: `${of}?per_page=1` } : { method: 'POST', path: of, body: {} }) });
  return (answer?.status === 403 || answer?.status === 404) && !answer.limited;
}

// T86b4 (#977): the project overview (desk.mjs), with the narrowed token of the person.
export const OPEN_PAGE = 100;
export const listPulls = (f, token, owner, name, query) => gh(f, { token, path: `/repos/${owner}/${name}/pulls?${query}`, code: 'pulls' });
export const listTasks = (f, token, owner, name) => gh(f, { token, path: `/repos/${owner}/${name}/issues?state=open&per_page=${OPEN_PAGE}`, code: 'issues' });
/** One change; null = there is none of that number. */
export async function getPull(f, token, owner, name, number) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/pulls/${Number(number)}`, code: 'pull', allow: [404] });
  return r?.status === 404 ? null : r;
}
export const checkRuns = (f, token, owner, name, sha) => gh(f, { token, path: `/repos/${owner}/${name}/commits/${sha}/check-runs?per_page=100`, code: 'checks' });
/** Is the workflow in the project and switched on? */
export async function workflowActive(f, token, owner, name, file) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}`, code: 'workflow', allow: [404] });
  return r?.state === 'active';
}
export const createComment = (f, token, owner, name, number, body) => gh(f, { token, method: 'POST', path: `/repos/${owner}/${name}/issues/${Number(number)}/comments`, body: { body }, code: 'comment' });

// T92q (#1048): the regular check of the steps. Only the fields named here leave these two functions, never a title or a text.
/** Labels given to issues and changes, newest first, one page of 100 -> `[{ label, at, number }]`. */
export async function labelsGiven(f, token, owner, name) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/issues/events?per_page=100`, code: 'issue-events' });
  return (Array.isArray(r) ? r : []).filter((e) => e?.event === 'labeled' && Number.isFinite(Date.parse(e.created_at))).map((e) => ({ label: String(e.label?.name ?? '').toLowerCase(), at: e.created_at, number: e.issue?.number }));
}
/** A merge publishes by a push; an approval from the overview merges with the token of the run, which starts no push workflow, and publishes by a dispatch (scripts/workflows/approve-pr.mjs). */
export const PUBLISHING_EVENTS = Object.freeze(['push', 'workflow_dispatch']);
/** Successful runs of a workflow, whatever started them, at `since` (ms epoch) or later, newest first, one page of 100. */
export async function successfulRuns(f, token, owner, name, file, since) {
  const created = encodeURIComponent(`>=${new Date(since).toISOString().replace(/\.\d{3}Z$/, 'Z')}`);
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}/runs?status=success&created=${created}&per_page=100`, code: 'runs', allow: [404] });
  return r?.status !== 404 && Array.isArray(r?.workflow_runs) ? r.workflow_runs.filter(Boolean) : [];
}

// T73i (#887): the installation issue in a project with more issues than one page.
/** The page of `listIssues` (issues and pull requests together, newest first); a full page = there may be older ones. */
export const ISSUES_PAGE = 30;
/** The first 100 issues and pull requests of the repository, oldest first. */
export const listOldestIssues = (f, token, owner, name) => gh(f, { token, path: `/repos/${owner}/${name}/issues?state=all&sort=created&direction=asc&per_page=100`, code: 'issues' });
