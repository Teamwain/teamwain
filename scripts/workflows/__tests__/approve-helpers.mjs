// T86b3 (#976): a small GitHub with one change that may be merged. Everything goes through the real client (`ghClient`), so the paths and the bodies are the real ones; an unknown address is an error of the test.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approvalBody } from '#core/approval/overview-approval.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { initIn, read } from '#core/init/__tests__/helpers.mjs';
import { run } from '../approve-pr.mjs';

export const REPO = 'acme/demo';
export const [H, H2, MAIN, MERGED] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(40));
export const APP = 777;
export const NOW = Date.parse('2026-12-24T10:00:00Z');
const AT = '2026-12-24T09:59:00Z';
export const boss = { login: 'boss', type: 'User' };
export const CONFIG = 'teamwain.config.json';
const repository = { full_name: REPO };

/** The state GitHub is in; a test changes one thing. */
export function world() {
  return {
    comment: { id: 50, issue_url: `https://api.github.com/repos/${REPO}/issues/7`, user: boss, body: approvalBody({ number: 7, sha: H, text: 'x' }), created_at: AT, updated_at: AT, performed_via_github_app: { id: APP, slug: 'teamwain' } },
    pr: { number: 7, node_id: 'PR_7', title: 'Nadpis', body: 'Refs #3', state: 'open', merged: false, draft: true, mergeable: true, changed_files: 1, head: { sha: H, repo: repository }, base: { ref: 'main', repo: repository } },
    access: { permission: 'admin', user: { login: 'boss' } },
    main: MAIN,
    files: [{ filename: 'README.md', status: 'modified', changes: 1, patch: '+x' }],
    checks: [{ name: 'pr-tests / PR testy', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } }],
    statuses: [],
    runs: [{ status: 'completed' }],
    review: { user: boss, body: `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${H} -->`, created_at: AT, updated_at: AT, performed_via_github_app: { id: 1, slug: 'claude' } },
    task: { number: 3, state: 'open', user: { login: 'boss' }, labels: [{ name: 'prompt' }, { name: 'prompt:review' }] },
    said: [], writes: [], fail: {}, on: {},
  };
}

/** `w.fail[key]` = the status an address answers with; `w.on[key](w)` runs before the answer (something changes meanwhile). */
export function github(w) {
  const routes = [
    ['GET', /^\/pulls\/7$/, 'pr', () => w.pr],
    ['GET', /^\/issues\/comments\/50$/, 'comment', () => w.comment],
    ['GET', /^\/collaborators\/boss\/permission$/, 'access', () => w.access],
    ['GET', /^\/git\/ref\/heads\/main$/, 'main', () => ({ object: { sha: w.main } })],
    ['GET', /^\/compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}$/, 'compare', () => ({ files: w.files, commits: [], merge_base_commit: { sha: MAIN } })],
    ['GET', /^\/contents\//, 'contents', () => ({ encoding: 'base64', content: Buffer.from('x').toString('base64') })],
    ['GET', /^\/commits\/[0-9a-f]{40}\/check-runs$/, 'checks', () => ({ total_count: w.checks.length, check_runs: w.checks })],
    ['GET', /^\/commits\/[0-9a-f]{40}\/status$/, 'statuses', () => ({ total_count: w.statuses.length, statuses: w.statuses })],
    ['GET', /^\/actions\/runs$/, 'runs', () => ({ total_count: w.runs.length, workflow_runs: w.runs })],
    ['GET', /^\/issues\/7\/comments$/, 'comments', () => [w.review, w.comment, ...w.said].filter(Boolean)],
    ['GET', /^\/issues\/3$/, 'task', () => w.task],
    ['POST', /^\/issues\/7\/comments$/, 'say', (b) => { w.said.push({ user: { login: 'github-actions[bot]', type: 'Bot' }, body: b.body }); return {}; }],
    ['POST', /^\/issues\/3\/(comments|labels)$/, 'task-write', () => ({})],
    ['DELETE', /^\/issues\/3\/labels\/.+$/, 'task-write', () => ({})],
    ['PATCH', /^\/issues\/3$/, 'task-write', () => ({})],
    ['POST', /^\/graphql$/, 'graphql', (b) => { w.pr.draft = b.query.includes('convertPullRequestToDraft'); return { data: {} }; }],
    ['PUT', /^\/pulls\/7\/merge$/, 'merge', (b) => {
      if (w.pr.merged) return [405, { message: 'merged already' }];
      if (b.sha !== w.pr.head.sha) return [409, { message: 'Head branch was modified' }];
      Object.assign(w.pr, { merged: true, state: 'closed', merge_commit_sha: MERGED });
      return { merged: true, sha: MERGED };
    }],
    ['POST', /^\/actions\/workflows\/[a-z-]+\.yml\/dispatches$/, 'dispatch', () => [204, null]],
  ];
  const fetchImpl = async (url, { method, body }) => {
    const { pathname } = new URL(url);
    const path = pathname.replace(`/repos/${REPO}`, '');
    const hit = routes.find(([m, re]) => m === method && re.test(path));
    if (!hit) throw new Error(`unexpected ${method} ${path}`);
    const [, , key, answer] = hit;
    if (method !== 'GET') w.writes.push(`${method} ${path}`);
    w.on[key]?.(w, path);
    const failed = w.fail[key] ?? w.fail[path];
    const made = failed ? [failed, { message: 'secret-text' }] : answer(body ? JSON.parse(body) : null);
    const [status, data] = Array.isArray(made) && typeof made[0] === 'number' ? made : [200, made];
    return new Response(data === null ? null : JSON.stringify(data), { status });
  };
  return ghClient({ token: 'token-x', repo: REPO, fetchImpl, backoffMs: 0 });
}

let template = null;
let original = '';
/** A project as `init` makes it, with the settings of the default branch changed by `patch`. */
export function settings(patch = () => {}) {
  if (!template) { template = mkdtempSync(join(tmpdir(), 'tw-approve-')); initIn(template); original = read(template, CONFIG); process.on('exit', () => rmSync(template, { recursive: true, force: true })); }
  const config = JSON.parse(original);
  config.trust = { ...config.trust, actors: ['boss'], approvalAppId: APP };
  config.adapters = { ...config.adapters, deploy: 'pages' };
  config.project.language = 'cs';
  patch(config);
  writeFileSync(join(template, CONFIG), JSON.stringify(config));
  return template;
}

/** One run of the task. `event` = the comment as it was when it was written; @returns {Promise<{ code: number, out: string, said: string[], merges: number, writes: string[], dispatched: string[] }>} */
export async function attempt(w, { patch, mode = '--apply', event = {}, env = {}, now = () => NOW, head = MAIN, client, trialBuild } = {}) {
  const root = settings(patch);
  const file = join(root, 'event.json');
  writeFileSync(file, JSON.stringify({ action: 'created', issue: { number: 7, pull_request: {} }, comment: structuredClone(w.comment), ...event }));
  const lines = [];
  const code = await run({
    argv: [mode], client: client ?? github(w), out: (l) => lines.push(l), wait: async () => {}, now, readHead: () => head, trialBuild,
    env: { TEAMWAIN_PROJECT_ROOT: root, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_PATH: file, GH_TOKEN: 'token-x', ...env },
  });
  return {
    code, out: lines.join('\n'), said: w.said.map((c) => c.body), writes: w.writes, merges: w.writes.filter((x) => x === 'PUT /pulls/7/merge').length,
    dispatched: w.writes.map((x) => /workflows\/(.+)\/dispatches/.exec(x)?.[1]).filter(Boolean),
  };
}
