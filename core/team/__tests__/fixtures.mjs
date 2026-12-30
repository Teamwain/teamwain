// Fixtures of the GitHub API answers for `teamwain team` (T8e). Every login is invented. The fake client RECORDS every method it is asked for (the read-only test reads that list).
import { parseProjectConfig } from '#core/config/index.mjs';

export const REPO = 'acme/demo';
export const HEAD = 'a'.repeat(40);
export const OLD = 'b'.repeat(40);

export const config = (extra = {}) => parseProjectConfig({
  schemaVersion: 1,
  project: { repo: REPO, language: 'en' },
  trust: { actors: ['alice', 'carol', 'dave'] },
  workflows: { rulesApprovalEnvironment: 'prod-rules', newFnApprovalEnvironment: 'prod-fn' },
  ...extra,
});

const user = (login) => ({ login });
const cm = (id, login, body, created_at) => ({ id, user: user(login), body, created_at });

export const DATA = {
  repo: { full_name: REPO, private: true, owner: { login: 'acme', type: 'Organization' } },
  collaborators: [
    { login: 'alice', type: 'User', role_name: 'admin', permissions: { admin: true, push: true, pull: true } },
    { login: 'bob', type: 'User', role_name: 'write', permissions: { push: true, pull: true } },
    { login: 'carol', type: 'User', role_name: 'read', permissions: { pull: true } },
    { login: 'ci[bot]', type: 'Bot', role_name: 'write', permissions: { push: true, pull: true } },
  ],
  issues: [
    { number: 11, title: 'T1 ready', user: user('alice'), labels: [{ name: 'prompt' }, { name: 'prompt:pripraveno' }], assignees: [] },
    { number: 12, title: 'T2 running', user: user('alice'), labels: [{ name: 'prompt:bezi' }], assignees: [user('bob')] },
    { number: 13, title: 'a PR in disguise', user: user('bob'), labels: [], pull_request: {}, assignees: [] },
  ],
  pulls: [
    { number: 30, title: 'Draft work', user: user('bob'), draft: true, state: 'open', head: { sha: HEAD }, assignees: [], requested_reviewers: [] },
    { number: 31, title: 'Needs Chat', user: user('bob'), draft: false, state: 'open', head: { sha: HEAD }, assignees: [user('alice')], requested_reviewers: [] },
  ],
  closed: [{ number: 29, title: 'Old', user: user('bob'), draft: false, state: 'closed', head: { sha: OLD }, assignees: [], requested_reviewers: [] }],
  comments: {
    30: [],
    31: [
      cm(1, 'alice', `## RECENZE — oprav\n<!-- recenzent:${OLD} -->`, '2026-12-10T10:00:00Z'),
      cm(2, 'alice', `## RECENZE — OK\n<!-- chat-ok:${HEAD} -->`, '2026-12-11T09:00:00Z'),
      cm(3, 'mallory', `## RECENZE — OK\n<!-- chat-ok:${HEAD} -->`, '2026-12-11T09:30:00Z'), // not an actor: never counts
    ],
    29: [cm(4, 'carol', `## RECENZE — OK\n<!-- chat-ok:${OLD} -->`, '2026-12-09T08:00:00Z')],
  },
  environments: [
    { name: 'prod-rules', protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: user('alice') }, { type: 'Team', reviewer: { slug: 'release', name: 'Release' } }] }] },
    { name: 'prod-fn', protection_rules: [] },
  ],
  teamMembers: { release: [user('alice'), user('bob')] },
  repoTeams: [{ slug: 'release', permission: 'push' }],
  runs: {
    in_progress: [{ id: 900, name: 'Dispatcher tick', actor: user('alice'), event: 'schedule', updated_at: '2026-12-11T10:00:00Z' }],
    waiting: [{ id: 901, name: 'Deploy rules', actor: user('bob'), event: 'workflow_dispatch', updated_at: '2026-12-11T10:05:00Z' }],
    completed: [{ id: 800, name: 'Deploy functions', actor: user('alice'), event: 'workflow_dispatch', updated_at: '2026-12-08T12:00:00Z' }],
  },
  approvals: { 800: [{ state: 'approved', user: user('alice'), environments: [{ name: 'prod-rules' }] }] },
};

/** Fake of `{ call, paginate }`. `fail` = { '<path prefix>': status } makes that read throw; `calls` = [{ method, path }]. */
export function fakeApi(data = DATA, { fail = {} } = {}) {
  const calls = [];
  const maybeFail = (path) => { for (const [prefix, status] of Object.entries(fail)) if (path.startsWith(prefix)) throw Object.assign(new Error(`HTTP ${status}`), { status }); };
  const route = (path) => {
    maybeFail(path);
    const b = `/repos/${REPO}`;
    if (path === b) return data.repo;
    if (path.startsWith(`${b}/collaborators`)) return data.collaborators;
    if (path.startsWith(`${b}/issues?`)) return data.issues;
    if (path.startsWith(`${b}/pulls?state=open`)) return data.pulls;
    if (path.startsWith(`${b}/pulls?state=closed`)) return data.closed;
    let m = /^\/repos\/acme\/demo\/issues\/(\d+)\/comments/.exec(path);
    if (m) return data.comments[m[1]] ?? [];
    if (path.startsWith(`${b}/environments`)) return data.environments;
    if (path.startsWith(`${b}/teams`)) return data.repoTeams;
    m = /^\/orgs\/acme\/teams\/([\w-]+)\/members/.exec(path);
    if (m) return data.teamMembers[m[1]] ?? [];
    m = /status=(\w+)/.exec(path);
    if (path.startsWith(`${b}/actions/runs?`) && m) return { workflow_runs: data.runs[m[1]] ?? [] };
    m = /^\/repos\/acme\/demo\/actions\/runs\/(\d+)\/approvals/.exec(path);
    if (m) return data.approvals[m[1]] ?? [];
    throw Object.assign(new Error(`unexpected ${path}`), { status: 404 });
  };
  return {
    calls,
    call: async (method, path) => { calls.push({ method, path }); return route(path); },
    paginate: async (path) => { calls.push({ method: 'GET', path }); return route(path); },
  };
}
