// Ported from <upstream> scripts/ops/runner-wait-report.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — SRV-RUNNER-POOL-1 (#1521): a manual measuring tool, how long
// do Actions jobs wait for runners (per runner label, per repository). Read-only: GET requests only, the token only from the environment, a hard cap on API calls.
// Port changes: the default repository list comes from the caller (the CLI: project.repo of teamwain.config.json), the report headers are English. CLI: core/runners/wait-report-cli.mjs.
// Usage: GITHUB_TOKEN=… node core/runners/wait-report-cli.mjs [--days 7] [--repos a/b,c/d] [--max-calls 400] [--md]
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { githubAddresses } from '#core/github/host.mjs';

const execFileP = promisify(execFile);

/** Default transport: curl (honours the environment's proxy settings, which Node's fetch does not). GET only, no shell. */
export async function curlFetch(url, { headers = {} } = {}) {
  const args = ['-sS', '--max-time', '30', '-w', '\n%{http_code}'];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  const { stdout } = await execFileP('curl', [...args, url], { maxBuffer: 64 * 1024 * 1024 });
  const i = stdout.lastIndexOf('\n');
  const status = Number(stdout.slice(i + 1));
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(stdout.slice(0, i)) };
}

const genericLabels = new Set(['self-hosted', 'linux', 'arm64', 'x64']);

export const median = (xs) => percentile(xs, 50);
export function percentile(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

/** Runner class of a job: "hosted" for GitHub-hosted, otherwise the most specific self-hosted label. */
export function labelKey(labels = []) {
  const ls = labels.map((l) => String(l).toLowerCase());
  if (!ls.includes('self-hosted')) return 'hosted';
  const specific = ls.filter((l) => !genericLabels.has(l));
  return specific.length ? specific.sort().join('+') : 'self-hosted';
}

const ms = (a, b) => new Date(b).getTime() - new Date(a).getTime();

/** Jobs that never started (cancelled in queue) or never finished carry no wait/run sample. */
export function toSample(job, repo, runName) {
  if (!job.started_at || !job.created_at) return null;
  const waitMs = ms(job.created_at, job.started_at);
  if (!Number.isFinite(waitMs) || waitMs < 0) return null;
  const end = job.completed_at ? ms(job.started_at, job.completed_at) : null;
  return {
    repo, workflow: runName ?? job.workflow_name ?? job.name, key: labelKey(job.labels),
    startMs: new Date(job.started_at).getTime(),
    endMs: job.completed_at ? new Date(job.completed_at).getTime() : null,
    waitMs, runMs: end !== null && end >= 0 ? end : null,
  };
}

/** Maximum number of overlapping [start, end) intervals (sweep over sorted events; an end sorts before a start at the same time). */
export function maxConcurrency(samples) {
  const ev = [];
  for (const s of samples) if (s.endMs !== null && s.endMs > s.startMs) { ev.push([s.startMs, 1], [s.endMs, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, max = 0;
  for (const [, d] of ev) { cur += d; if (cur > max) max = cur; }
  return max;
}

const toSec = (v) => (v === null ? null : Math.round(v / 1000));

export function summarize(samples) {
  const keys = [...new Set(samples.map((s) => s.key))].sort();
  const byLabel = keys.map((key) => {
    const g = samples.filter((s) => s.key === key);
    const waits = g.map((s) => s.waitMs), runs = g.filter((s) => s.runMs !== null).map((s) => s.runMs);
    return {
      label: key, jobs: g.length,
      waitMedianSec: toSec(median(waits)), waitP90Sec: toSec(percentile(waits, 90)),
      runMedianSec: toSec(median(runs)), runP90Sec: toSec(percentile(runs, 90)),
      maxConcurrency: maxConcurrency(g),
    };
  });
  const selfHosted = samples.filter((s) => s.key !== 'hosted');
  const longestWaits = [...samples].sort((a, b) => b.waitMs - a.waitMs).slice(0, 10)
    .map((s) => ({ repo: s.repo, workflow: s.workflow, label: s.key, waitSec: toSec(s.waitMs) }));
  return { byLabel, selfHostedMaxConcurrency: maxConcurrency(selfHosted), longestWaits };
}

/** Read-only collector. `fetchImpl` is injected for tests; every call goes through `get`, which counts against the cap. */
export async function collect({ repos, days = 7, maxCalls = 400, token, fetchImpl = curlFetch, now = new Date(), host }) {
  const { api } = githubAddresses(host);
  const since = new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10);
  let calls = 0; let capped = false;
  const get = async (path) => {
    if (calls >= maxCalls) { capped = true; return null; }
    calls += 1;
    let res = await fetchImpl(`${api}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (res.status >= 500 && calls < maxCalls) { // transient server error: one retry (counts against the cap)
      calls += 1;
      res = await fetchImpl(`${api}${path}`, { method: 'GET', headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    }
    if (!res.ok) throw new Error(`GET ${path.split('?')[0]} → HTTP ${res.status}`);
    return res.json();
  };
  // Phase 1: list runs of every repo (a third of the budget at most), phase 2: jobs of the runs, newest first, round-robin across repos.
  const runsByRepo = {};
  const runBudget = Math.floor(maxCalls / 3);
  for (const repo of repos) {
    runsByRepo[repo] = [];
    for (let page = 1; calls < runBudget; page += 1) {
      const d = await get(`/repos/${repo}/actions/runs?created=%3E%3D${since}&per_page=100&page=${page}`);
      if (!d) break;
      const list = d.workflow_runs ?? [];
      runsByRepo[repo].push(...list);
      if (list.length < 100) break;
    }
  }
  const samples = []; const unseen = [];
  const queues = repos.map((r) => runsByRepo[r].map((run) => ({ repo: r, run })));
  for (let i = 0; queues.some((q) => i < q.length); i += 1) {
    for (const q of queues) {
      if (i >= q.length) continue;
      const { repo, run } = q[i];
      let d = null;
      try { d = await get(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`); } catch { /* one failed run must not void the report */ }
      if (!d) { unseen.push(run.id); continue; }
      for (const job of d.jobs ?? []) { const s = toSample(job, repo, run.name); if (s) samples.push(s); }
    }
  }
  const runsTotal = Object.values(runsByRepo).reduce((n, l) => n + l.length, 0);
  return {
    samples,
    meta: { since, calls, maxCalls, runsListed: runsTotal, runsWithoutJobs: unseen.length, reason: capped ? 'call-cap' : null },
  };
}

export function renderMarkdown(report) {
  const f = (v) => (v === null ? '–' : `${v}`);
  const rows = report.byLabel.map((r) => `| ${r.label} | ${r.jobs} | ${f(r.waitMedianSec)} | ${f(r.waitP90Sec)} | ${f(r.runMedianSec)} | ${f(r.runP90Sec)} | ${r.maxConcurrency} |`);
  const longest = report.longestWaits.map((w) => `| ${w.repo} | ${w.workflow} | ${w.label} | ${w.waitSec} |`);
  return [
    `Period since ${report.meta.since}, API calls ${report.meta.calls}/${report.meta.maxCalls}${report.meta.reason ? ` (**cap: ${report.meta.reason}**, runs without jobs: ${report.meta.runsWithoutJobs})` : ''}`,
    '', '| label | jobs | wait med (s) | wait p90 (s) | run med (s) | run p90 (s) | max concurrency |', '|---|---|---|---|---|---|---|', ...rows,
    '', `Max concurrency of all self-hosted jobs together: ${report.selfHostedMaxConcurrency}`,
    '', '| repo | workflow | label | wait (s) |', '|---|---|---|---|', ...longest,
  ].join('\n');
}

export async function main(argv = process.argv.slice(2), env = process.env, { defaultRepos = [], out = console.log, fetchImpl } = {}) {
  const opt = (name, d) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || '';
  const repos = opt('--repos', defaultRepos.join(',')).split(',').filter(Boolean);
  if (!repos.length) throw new Error('no repository: pass --repos owner/name[,owner/name] (or run inside a project with teamwain.config.json)');
  const { samples, meta } = await collect({ repos, days: Number(opt('--days', 7)), maxCalls: Number(opt('--max-calls', 400)), token, ...(fetchImpl ? { fetchImpl } : {}) });
  const report = { meta, ...summarize(samples) };
  out(argv.includes('--md') ? renderMarkdown(report) : JSON.stringify(report, null, 2));
}
