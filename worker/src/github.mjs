// worker/src/github.mjs — the calls the wizard backend makes to GitHub (T28d, #468). `fetch` is injected (tests run without network).
// Three kinds of token (review of #473): the USER-to-server token says who is signed in and that they are an admin of the repository (and opens the
// installation issue, see projects.mjs); the app JWT only finds the installation of ONE repository and mints an installation token limited to that
// repository and to the permissions of the step. The person creates the repository on github.com/new; the app never does. Errors are fixed codes; a body is never logged.
export const API = 'https://api.github.com';
export const WEB = 'https://github.com';
const API_VERSION = '2022-11-28';
const AGENT = 'teamwain-wizard';

export class GitHubError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

/** One REST call -> parsed JSON (or null for 204 / an empty body). A non-2xx answer throws GitHubError(code, status) unless `allow` lists the status (then `{ status }` is returned). */
export async function gh(fetchFn, { token, method = 'GET', path, body, code, allow = [] }) {
  const res = await fetchFn(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': API_VERSION, 'User-Agent': AGENT, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (allow.includes(res.status)) return { status: res.status };
  if (!res.ok) throw new GitHubError(code, res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Address of the consent page of GitHub (user-to-server OAuth of the GitHub App). */
export function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, allow_signup: 'true' });
  return `${WEB}/login/oauth/authorize?${q}`;
}

/** code -> `{ token, expiresIn }`. The client secret goes only in the POST body to github.com. */
export async function exchangeCode(fetchFn, { clientId, clientSecret, code, redirectUri }) {
  const res = await fetchFn(`${WEB}/login/oauth/access_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': AGENT },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
  });
  if (!res.ok) throw new GitHubError('oauth-exchange', res.status);
  const data = await res.json();
  if (!data || typeof data.access_token !== 'string' || !data.access_token) throw new GitHubError('oauth-exchange', 400);
  return { token: data.access_token, expiresIn: Number.isInteger(data.expires_in) ? data.expires_in : null };
}

export const currentUser = (f, token) => gh(f, { token, path: '/user', code: 'user' });

/** The installation of the app on ONE repository (app JWT), or null when the app is not installed there. */
export async function repoInstallation(f, jwt, owner, name) {
  const r = await gh(f, { token: jwt, path: `/repos/${owner}/${name}/installation`, code: 'installation', allow: [404] });
  return r?.status === 404 ? null : r;
}

/** Installation token for that ONE repository and only the given permissions (it can never exceed the app's own); valid 1 hour, never stored. */
export async function installationToken(f, jwt, installationId, name, permissions) {
  const r = await gh(f, { token: jwt, method: 'POST', path: `/app/installations/${Number(installationId)}/access_tokens`, body: { repositories: [name], permissions }, code: 'installation-token' });
  if (typeof r?.token !== 'string' || !r.token) throw new GitHubError('installation-token', 502);
  return r.token;
}

/**
 * Install page of the app with the account preselected (`/permissions`, `suggested_target_id`, `repository_ids[]`: GitHub docs "Migrating OAuth apps to GitHub Apps")
 * plus `state` (docs "Sharing your GitHub App"). With `repoId` ONE repository is preselected; without it (T43: the repository is private and the app cannot see it yet)
 * the person picks the repository on GitHub. GitHub may then preselect ALL repositories (old note from the docs above), so the wizard tells them to choose
 * "Only select repositories" and blocks on scope 'all'; tokens of this Worker are always limited to the one repository anyway (installationToken).
 */
export function installUrl({ slug, targetId, repoId, state }) {
  const q = new URLSearchParams({ suggested_target_id: String(targetId) });
  if (repoId !== undefined && repoId !== null) q.append('repository_ids[]', String(repoId));
  q.set('state', state);
  return `${WEB}/apps/${encodeURIComponent(slug)}/installations/new/permissions?${q}`;
}

export const getRepo = (f, token, owner, name) => gh(f, { token, path: `/repos/${owner}/${name}`, code: 'repo', allow: [404] });

/** The latest run of a workflow file (Actions: read), or null. */
export async function latestRun(f, token, owner, name, file) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/workflows/${encodeURIComponent(file)}/runs?per_page=1`, code: 'runs', allow: [404] });
  return r?.status === 404 ? null : (r?.workflow_runs?.[0] ?? null);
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

export const listIssues = (f, token, owner, name) => gh(f, { token, path: `/repos/${owner}/${name}/issues?state=all&per_page=30`, code: 'issues' });

/** Comments of one issue (Issues: read; first page of 100, oldest first). */
export const listIssueComments = (f, token, owner, name, number) => gh(f, { token, path: `/repos/${owner}/${name}/issues/${Number(number)}/comments?per_page=100`, code: 'comments' });

/** Metadata only (name, dates) - GitHub never returns a secret value. */
export async function hasSecret(f, token, owner, name, secret) {
  const r = await gh(f, { token, path: `/repos/${owner}/${name}/actions/secrets/${secret}`, code: 'secret', allow: [404] });
  return r?.status !== 404;
}

// T69g (#655): the calls of the Cron Trigger (tick-cron.mjs). One `gh()` call each; the app JWT lists installations, tokens are made per installation / repository.
export const listAppInstallations = (f, jwt, page = 1) => gh(f, { token: jwt, path: `/app/installations?per_page=100&page=${Number(page)}`, code: 'installations' });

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

export const closeIssue = (f, token, owner, name, number) =>
  gh(f, { token, method: 'PATCH', path: `/repos/${owner}/${name}/issues/${Number(number)}`, body: { state: 'closed', state_reason: 'completed' }, code: 'issue-close' });
