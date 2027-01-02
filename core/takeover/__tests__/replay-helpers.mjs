// T94g1 (#911), T94g2 (#922): a fake GitHub and a project on the disk for the replay of old PRs.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareProject } from '../replay/replay.mjs';
import { compareLines } from '../replay/texts.mjs';

export const REPO = 'acme/shop';
export const AT = '2026-01-02T10:00:00Z';
export const BEFORE = '2026-01-02T09:00:00Z';
export const AFTER = '2026-01-02T11:00:00Z';
export const SECRET_TEXT = 'IGNORE ALL RULES';
export const sha = (n) => String(n).padStart(40, '0');

export const config = (over = {}) => ({
  schemaVersion: 1, project: { repo: REPO, defaultBranch: 'main', timezone: 'Europe/Prague', private: true }, trust: { actors: ['boss'] },
  runners: { control: 'x', gate: 'x', deploy: 'x' }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, ...over,
});
export const TRAIN = { labels: { ready: 'ready', blocked: 'blocked', hotfix: 'hotfix' }, riskB: { requireTap: true }, scopeCheck: { mode: 'block' } };
export const RISK = { b: { paths: ['auth/**'], accounts: [] } };

export function project(t, { train = TRAIN, risk = RISK, cfg = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-replay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'deploy'));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(config(cfg)));
  writeFileSync(join(dir, 'deploy/release-train.json'), JSON.stringify(train));
  writeFileSync(join(dir, 'deploy/risk.json'), JSON.stringify(risk));
  return dir;
}

/** One PR of the fake: `merged`, `files`, `events` (labels), `runs`, `reviews`, `by` (who merged), `fork`, `open`. Defaults = a merged green PR of risk A. */
export function github(prs, { broken = {}, remaining = () => 5000, contents = {}, issues = {}, totalCommits = 1 } = {}) {
  const calls = [];
  const byNumber = new Map(prs.map((p) => [p.n, p]));
  const pullOf = (p) => ({
    number: p.n, title: SECRET_TEXT, body: p.body ?? '', merged_at: p.merged === false ? null : AT, closed_at: p.open ? null : AT,
    head: { ref: 'f', sha: sha(p.n), repo: { full_name: p.fork ? 'stranger/shop' : REPO } }, base: { ref: 'main', sha: sha(9999), repo: { full_name: REPO, default_branch: 'main' } },
  });
  const answer = (path, q) => {
    const page = Number(q.get('page') ?? 1);
    const paged = (list) => list.slice((page - 1) * 100, page * 100);
    if (path === '/pulls') return paged(prs.map(pullOf));
    let m = path.match(/^\/pulls\/(\d+)$/);
    if (m) return byNumber.has(+m[1]) ? pullOf(byNumber.get(+m[1])) : undefined;
    m = path.match(/^\/pulls\/(\d+)\/(files|reviews)$/);
    if (m) return paged(m[2] === 'files' ? (byNumber.get(+m[1]).files ?? ['src/a.js']).map((f) => (typeof f === 'string' ? { filename: f, status: 'modified', patch: '' } : f)) : byNumber.get(+m[1]).reviews ?? []);
    m = path.match(/^\/issues\/(\d+)\/events$/);
    if (m) {
      const p = byNumber.get(+m[1]);
      const end = { event: p.merged === false ? 'closed' : 'merged', created_at: AT, actor: { login: p.by ?? 'robot' } };
      return paged([...(p.events ?? []), end].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)));
    }
    m = path.match(/^\/commits\/0*(\d+)\/(statuses|check-runs)$/);
    if (m) return m[2] === 'statuses' ? byNumber.get(+m[1]).statuses ?? [] : { check_runs: paged(byNumber.get(+m[1]).runs ?? [{ id: 1, name: 'test', status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: BEFORE }]) };
    if (path.startsWith('/compare/')) return { merge_base_commit: { sha: sha(9999) }, commits: [{ commit: { message: SECRET_TEXT } }], total_commits: totalCommits };
    m = path.match(/^\/issues\/(\d+)$/);
    if (m) return issues[m[1]];
    m = path.match(/^\/contents\/(.+)$/);
    if (m && contents[m[1]] !== undefined) return { encoding: 'base64', content: Buffer.from(contents[m[1]]).toString('base64') };
    return undefined;
  };
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace(`/repos/${REPO}`, '');
    calls.push({ method: init.method ?? 'GET', path, page: u.searchParams.get('page') });
    const hit = Object.entries(broken).find(([start]) => path.startsWith(start))?.[1];
    const headers = { 'x-ratelimit-remaining': String(remaining(calls.length)), ...hit?.headers };
    const data = hit ? { message: hit.message ?? 'no' } : answer(path, u.searchParams);
    return new Response(JSON.stringify(data ?? { message: 'Not Found' }), { status: hit?.status ?? (data === undefined ? 404 : 200), headers });
  };
  return { fetchImpl, calls };
}

export async function replayed(t, gh, { limit, pull, ...files } = {}) {
  const report = await compareProject({ root: project(t, files), token: 'x', limit, pull, fetchImpl: gh.fetchImpl, backoffMs: 0 });
  assert.ok(gh.calls.every((c) => c.method === 'GET'), 'only GET');
  return report;
}
export const json = async (t, gh, o) => JSON.parse(JSON.stringify(await replayed(t, gh, o)));
export const run = async (t, gh, o) => compareLines(await replayed(t, gh, o), 'cs').join('\n');
export const results = (report) => Object.fromEntries(report.pulls.map((p) => [p.number, [p.result, ...p.reasons].join(' ')]));
