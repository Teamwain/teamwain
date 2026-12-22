// Shared fixtures of the merge-pr tests: temporary git repos (bare origin + clone) and an in-memory GitHub double. No real GitHub call.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import approveNone from '#adapters/approve-none/index.mjs';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { main } from '../merge-pr.mjs';

export const PM_NAMES = new RegExp([['partner', 'mood'].join('-'), ['Fil', 'Her', 'CZ'].join(''), "'master'"].join('|'));
export const cleanups = [];
const GIT_ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
export const git = (cwd, ...a) => execFileSync('git', a, { cwd, env: { ...cleanGateEnv(), ...GIT_ID }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const commitAll = (cwd, msg) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '--allow-empty', '-m', msg); };
export const STAMP = { graceMs: 20, pollMs: 10 };

/** base/origin.git + base/web (project, branch feat pushed). The only gate check appends to .git/runs.log (or fails). */
export function workspace({ failGate = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'mergepr-'));
  cleanups.push(base);
  const web = join(base, 'web');
  const origin = join(base, 'origin.git');
  git(base, 'init', '-q', '--bare', '-b', 'main', origin);
  mkdirSync(web);
  git(web, 'init', '-q', '-b', 'main');
  mkdirSync(join(web, 'deploy'));
  const argv = failGate ? ['node', '-e', 'process.exit(1)'] : ['node', '-e', "require('node:fs').appendFileSync('.git/runs.log', 'x')"];
  writeFileSync(join(web, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, siblings: {}, checks: [{ name: 'count', kind: 'fast', argv }] }));
  writeFileSync(join(web, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'o/r', defaultBranch: 'main' } }));
  writeFileSync(join(web, 'package.json'), '{"name":"w"}\n');
  commitAll(web, 'init');
  git(web, 'remote', 'add', 'origin', origin);
  git(web, 'push', '-q', 'origin', 'main');
  git(web, 'switch', '-q', '-c', 'feat');
  writeFileSync(join(web, 'f.txt'), 'f');
  commitAll(web, 'feat');
  git(web, 'push', '-q', '-u', 'origin', 'feat');
  return { base, web, runs: () => (existsSync(join(web, '.git', 'runs.log')) ? readFileSync(join(web, '.git', 'runs.log'), 'utf8').length : 0) };
}

/** In-memory GitHub double with the surface merge-pr uses (call / raw / paginate / graphql); every request is logged in `log`. */
export function fakeGh(ws, { files = [['src/a.md']], mergeOk = true, statusFails = false, updateFails = false, draft = false, headRepo = 'o/r', defaultBranch = 'main', prBase = 'main' } = {}) {
  const log = [];
  let reads = 0;
  const gh = {
    log,
    async paginate(path) { log.push(`LIST ${path}`); const f = files[Math.min(reads, files.length - 1)]; reads += 1; return f.map((x) => (typeof x === 'string' ? { filename: x } : x)); },
    async call(method, path, body) {
      log.push(`${method} ${path}`);
      if (method === 'GET' && path === '') return { default_branch: defaultBranch };
      if (method === 'GET' && path === '/pulls/1') return { head: { ref: 'feat', sha: git(ws.web, 'rev-parse', 'origin/feat'), repo: { full_name: headRepo } }, base: { ref: prBase }, draft, node_id: 'PR_1' };
      if (method === 'PUT' && path === '/pulls/1/update-branch') { if (updateFails) throw new Error('conflict'); return {}; }
      if (method === 'POST' && path.startsWith('/statuses/')) { log.push(`STATUS ${JSON.stringify(body)}`); if (statusFails) throw new Error('HTTP 403'); return { id: 1 }; }
      if (method === 'GET' && path.includes('/check-runs')) return { check_runs: [] };
      throw new Error(`unexpected ${method} ${path}`);
    },
    async raw(method, path, body) {
      log.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ''}`);
      if (method === 'PUT' && path === '/pulls/1/merge') return mergeOk ? { ok: true, status: 200, data: { sha: 'abc12345def' } } : { ok: false, status: 405, data: { message: 'not mergeable' } };
      return { ok: true, status: 204, data: null };
    },
    async graphql(q) { log.push(`GRAPHQL ${q.split('(')[0].trim()}`); return {}; },
  };
  return gh;
}
export const allow = () => { const calls = []; const f = async (step, target, o) => { calls.push({ step, target, branch: o.branch }); return { ok: true, code: 0, message: '' }; }; f.calls = calls; return f; };
export const run = (ws, gh, opts = {}) => {
  const out = [];
  const p = main(['1'], { root: ws.web, env: {}, gh, adapters: { approve: approveNone }, requireApproval: allow(), sleep: async () => {}, stamp: STAMP, log: (s) => out.push(String(s)), err: (s) => out.push(String(s)), ...opts });
  return p.then((code) => ({ code, out: out.join('\n') }));
};
export const merged = (gh) => gh.log.some((l) => l.startsWith('PUT /pulls/1/merge'));
export const writes = (gh) => gh.log.filter((l) => /^(PUT|POST|DELETE|GRAPHQL|STATUS)/.test(l));

