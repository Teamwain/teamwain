// Shared test helpers for core/approval (not a test file): fixture project config, fake GitHub clients, real git repos in temp dirs. No network.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { REVIEW_CONTEXT, reviewMark, reviewDescription } from '#core/approval/review-record.mjs';
import { bMark, bOkMark, pendingDescription, approvedDescription, B_CONTEXT } from '#core/approval/b-approval.mjs';

export const PROJECT = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'teamwain.config.json'), 'utf8'));
export const BASE = PROJECT.project.defaultBranch; // fixture: main (upstream: master)
export const REPO = PROJECT.project.repo;
/** Release-train config of the fixture project (labels, trust, riskB). */
export const cfg = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'release-train.json'), 'utf8'));
export const OWNER = cfg.trust.actors[0];
export const TRUST = { actors: [OWNER] };
export const BOT = 'github-actions[bot]';
const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

// ── review record ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const REVIEW_KEY = 'k'.repeat(40);
export const X = 'a'.repeat(40);
export const H = 'b'.repeat(40);
export const FP = 'dist/fingerprints/default.json';

/** Status as returned by GET /commits/{sha}/statuses. */
export const status = (sha, { n = 7, login = OWNER, key = REVIEW_KEY, creator = BOT, state = 'success', mark, description } = {}) => ({
  context: REVIEW_CONTEXT, state, creator: { login: creator }, created_at: '2026-10-20T10:00:00Z',
  description: description ?? reviewDescription({ login, mark: mark ?? reviewMark(key, { n, sha, login }) }),
});

/** Fake client: PR commits (oldest first) and statuses by sha. `call` returns only the first page (100) of statuses, `paginate` all of them. */
export function reviewGh({ commits = [], statuses = {}, comments = [], pull = null } = {}) {
  const log = [];
  return {
    repo: REPO, log,
    async call(method, path, body) {
      log.push([method, path, body]);
      const m = path.match(/^\/commits\/([0-9a-f]{40})\/statuses/);
      if (method === 'GET' && m) return (statuses[m[1]] ?? []).slice(0, 100);
      if (method === 'GET' && /^\/pulls\/\d+$/.test(path) && pull) return pull;
      return {};
    },
    async raw(method, path, body) { log.push([method, path, body]); return { status: 200, data: {} }; },
    async paginate(path) {
      log.push(['GET', path]);
      const m = path.match(/^\/commits\/([0-9a-f]{40})\/statuses/);
      if (m) return statuses[m[1]] ?? [];
      if (path.endsWith('/commits')) return commits.map((sha) => ({ sha }));
      if (path.endsWith('/comments')) return comments;
      return [];
    },
  };
}

/** Repo with the default branch and a branch `feat` (X = the PR commit). */
export function repoWithPr() {
  const dir = mkdtempSync(join(tmpdir(), 'approval-'));
  const git = makeGit(dir, ID);
  const commit = (files, msg) => {
    for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); }
    git(['add', '-A']); git(['commit', '-q', '-m', msg]);
    return git(['rev-parse', 'HEAD']).stdout.trim();
  };
  git(['init', '-q', '-b', BASE]);
  commit({ 'README.md': 'x\n', [FP]: '{}\n' }, 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const x = commit({ 'src/feature.ts': 'export const f = 1;\n' }, 'pr');
  return { dir, git, commit, x, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
export const pullOf = (sha, over = {}) => ({ number: 7, state: 'open', title: 'SHIP-SHA-1 x', head: { sha, ref: 'feat', repo: { full_name: REPO } }, base: { ref: BASE }, labels: [{ name: cfg.labels.ready }], ...over });

// ── B approval ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const KEY = 'k'.repeat(32);
export const SHA = 'a'.repeat(40);
export const OTHER = 'b'.repeat(40);
export const NONCE = 'N'.repeat(22);
// Reject has its own nonce (SHIP-B-2): the nonce of one button never verifies the other.
export const RNONCE = 'R'.repeat(22);
export const RUN = '4242';
export const NOW = Date.parse('2026-10-20T19:35:00Z');
// Issue time of the request (epoch seconds) = 2026-10-20T09:30:00Z; part of the HMAC, the 24 h validity is counted from it.
export const T = 1792488600;
// Computed independently (node crypto).
export const MARK = '99ec47dfeab212e6c689a58256bfde20';
export const RMARK = 'c1309402277cacef20c866d7384fe41b';
// VETO-B2-1: the approval is bound to the tap run TAP_RUN and the tap time AT (2026-10-20T09:40:00Z): HMAC(`b-ok:7:<SHA>:5151:1792489200`), computed independently.
export const TAP_RUN = '5151';
export const AT = 1792489200;
export const OK_MARK = '41bd28ffaa7b2db79f25a3c2b3d9de36';
// The success status target_url must lead exactly to the tap run in the repo of the (fake) GitHub client (`gh.repo` = REPO).
export const TAP_URL = `https://github.com/${REPO}/actions/runs/${TAP_RUN}`;
export const CFG = { labels: { ready: cfg.labels.ready, blocked: cfg.labels.blocked }, trust: TRUST, riskB: { requireTap: true } };

/** Request status for PR 7; `t` = issue time in mark and description, `created_at` = write time (forgeable, hence unused). */
export const pending = (over = {}) => ({
  context: B_CONTEXT, state: 'pending', description: pendingDescription({ run: RUN, t: T, mark: MARK, rejectMark: RMARK }),
  created_at: '2026-10-20T09:30:00Z', creator: { login: BOT }, ...over,
});
export const pendingFor = ({ n = 7, sha = SHA, t = T, run = RUN, nonce = NONCE, rnonce = RNONCE } = {}, over = {}) => pending({ description: pendingDescription({ run, t, mark: bMark(KEY, { action: 'approve', run, t, n, sha, nonce }), rejectMark: bMark(KEY, { action: 'reject', run, t, n, sha, nonce: rnonce }) }), ...over });
/** Valid Approve tap for PR `n` on `sha` at time `at` (epoch s) from run `run` (mark computed by the library — for inputs other than the fixed ones). */
export const successFor = ({ n = 7, sha = SHA, run = TAP_RUN, at = AT } = {}, over = {}) => success({
  description: approvedDescription({ mark: bOkMark(KEY, { n, sha, run, at }), run, at }), target_url: `https://github.com/${REPO}/actions/runs/${run}`,
  created_at: new Date(at * 1000).toISOString(), ...over,
});
export const success = (over = {}) => ({
  context: B_CONTEXT, state: 'success', description: approvedDescription({ mark: OK_MARK, run: TAP_RUN, at: AT }), target_url: TAP_URL,
  created_at: '2026-10-20T09:40:00Z', creator: { login: BOT }, ...over,
});

// ── veto (T2v1) ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Runtime service-account data of the fixture project (files.runtimeSa of a real project). */
export const runtimeSa = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'service-accounts.json'), 'utf8'));
/** Risk rules of the fixture project (deploy/risk.json). */
export const riskConfig = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'risk.json'), 'utf8'));
