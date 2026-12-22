// DOCS-SKIP-LOG-1 (#2093): a log file in the conflict allowlist (strategy master) and the conflict watcher that leaves a PR with a conflict only in the allowlist to the captain.
// Ported from <upstream> scripts/release/__tests__/conflict-skiplog.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7. node --test, no network. GitHub = a mock `gh.call`, git = a temporary repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { matchRule } from '#core/merge/conflict-allowlist.mjs';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { isAcceptedHead, COMPARE_FILES_CAP } from '#core/merge/head-derivation.mjs';
import { prHealthConfig, run, allowlistOnlyConflict } from '#core/train/pr-health.mjs';

const LOG = 'docs/audit/docs-skip-log.jsonl';
// Fixtures of the PR-repair data and the train labels (the CLI reads them from the default branch). Bot branches of the project data: `regenBranches`.
const cfg = prHealthConfig(
  { labels: { needsRebase: 'needs-rebase', needsHuman: 'needs-human', opravarAttempts: ['opravar-1', 'opravar-2'], dorovnaniAttempts: ['dorovnani-1', 'dorovnani-2'] }, ignore: { titleTags: ['[CVIČNÝ]'], numbers: [469] }, mergeableRetry: { retries: 3, delayMs: 5000 } },
  { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' }, regenBranches: ['docs-regen/auto'] },
);
// Project data of the conflict allowlist (the core default is empty): the strategies the tests need.
const ALLOWLIST = [
  { pattern: 'deploy/fingerprints/**', strategy: 'master' },
  { pattern: 'docs/audit/docs-skip-log.jsonl', strategy: 'master' },
  { pattern: 'docs/platform/zapojeni.md', strategy: 'union' },
  { pattern: 'pk_docs/**/*.md', strategy: 'generated' },
];
const MASTER = 'a'.repeat(40);
const HEAD = 'c'.repeat(40);
const BASE = 'd'.repeat(40);
const files = (paths) => paths.map((filename) => ({ filename }));

/** Mock klienta: `prFiles` / `masterFiles` = soubory obou compare; `fail` = compare vyhodí chybu. Zapisuje každé volání. */
function mockGh({ prFiles = [LOG, 'src/feature.ts'], masterFiles = [LOG], fail = false } = {}) {
  const calls = [];
  const gh = {
    repo: 'o/r',
    async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path === '/branches/main') return { commit: { sha: MASTER } };
      if (method === 'GET' && path === '/pulls/5') return { number: 5, mergeable_state: 'dirty', head: { sha: HEAD } };
      if (method === 'GET' && path === `/compare/${MASTER}...${HEAD}`) { if (fail) throw Object.assign(new Error('HTTP 502'), { status: 502 }); return { merge_base_commit: { sha: BASE }, files: files(prFiles) }; }
      if (method === 'GET' && path === `/compare/${BASE}...${MASTER}`) return { files: files(masterFiles) };
      if (method === 'GET' && path.startsWith('/labels/')) return { name: 'x' };
      return {};
    },
    async raw(method, path) { calls.push({ method, path }); return { ok: true, status: 200 }; },
    async paginate(path) { calls.push({ method: 'GET', path }); return path.startsWith('/pulls') ? [{ number: 5, state: 'open', title: 'PR 5', draft: true, labels: [{ name: cfg.ready }], head: { repo: { full_name: 'o/r' }, sha: HEAD } }] : []; },
    async graphql(q, v) { calls.push({ method: 'POST', path: '/graphql', body: v }); return {}; },
  };
  return { gh, calls, writes: () => calls.filter((c) => c.method !== 'GET') };
}
const go = (m) => run({ gh: m.gh, cfg, branch: 'main', allowlist: ALLOWLIST, send: async () => {}, sleep: async () => {}, log: () => {} });
const oldBehaviour = (m, r) => {
  assert.deepEqual(r.moved, [5]);
  assert.deepEqual(r.allowlisted, []);
  const w = m.writes().map((c) => `${c.method} ${c.path}`);
  assert.ok(w.includes('POST /issues/5/labels'), 'needs-rebase');
  assert.ok(w.includes(`DELETE /issues/5/labels/${cfg.ready}`), '− ready-to-ship');
};

test('1: matchRule(docs-skip-log.jsonl) → strategie master', () => {
  assert.equal(matchRule(LOG, ALLOWLIST)?.strategy, 'master');
  assert.equal(matchRule(LOG.replace('docs-skip-log', 'jiny'), ALLOWLIST), null, 'jen tento soubor, ne celá složka');
});

test('2: dirty PR, průnik = jen log → bez needs-rebase, ready-to-ship zůstane, žádný zápis ani převod do draftu', async () => {
  const m = mockGh();
  const r = await go(m);
  assert.deepEqual(r.allowlisted, [5]);
  assert.deepEqual(r.moved, []);
  assert.deepEqual(m.writes(), []);
  const compares = m.calls.filter((c) => c.path.startsWith('/compare/'));
  assert.equal(compares.length, 2, 'nejvýš 2 volání API navíc');
});

test('3 (mutace): průnik = log + kód → dnešní chování', async () => {
  const m = mockGh({ masterFiles: [LOG, 'src/feature.ts'] });
  oldBehaviour(m, await go(m));
});

test('4 (mutace): průnik obsahuje workflow → dnešní chování', async () => {
  const wf = '.github/workflows/x.yml';
  const m = mockGh({ prFiles: [LOG, wf], masterFiles: [LOG, wf] });
  oldBehaviour(m, await go(m));
});

test('5 (mutace): compare s 300+ soubory nebo chyba API → dnešní chování; prázdný průnik také', async () => {
  const many = [LOG, ...Array.from({ length: COMPARE_FILES_CAP }, (_, i) => `docs/x${i}.md`)];
  for (const opts of [{ prFiles: many }, { masterFiles: many }, { fail: true }, { masterFiles: ['README.md'] }]) {
    const m = mockGh(opts);
    oldBehaviour(m, await go(m));
  }
  assert.equal((await allowlistOnlyConflict(mockGh().gh, { masterSha: MASTER, headSha: undefined, allowlist: ALLOWLIST })).ok, false, 'bez SHA hlavy fail-safe');
});

const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

test('6: strategie master + head-derivation: log z M = přijatá hlava; log „obě strany“ = nepřijatá', () => {
  const dir = mkdtempSync(join(tmpdir(), 'conflict-skiplog-'));
  try {
    const git = makeGit(dir, ID);
    const write = (fs) => { for (const [p, c] of Object.entries(fs)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); } };
    const commit = (fs, msg) => { write(fs); git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
    git(['init', '-q', '-b', 'main']);
    commit({ [LOG]: '{"n":0}\n', 'src/a.ts': 'export const a = 1;\n' }, 'base');
    git(['checkout', '-q', '-b', 'feat']);
    const x = commit({ [LOG]: '{"n":0}\n{"pr":1}\n', 'src/feature.ts': 'export const f = 1;\n' }, 'pr');
    git(['checkout', '-q', 'main']);
    const m = commit({ [LOG]: '{"n":0}\n{"master":1}\n' }, 'master');
    const mergeWith = (logText) => {
      git(['checkout', '-q', '-B', 'tmp', x]);
      git(['merge', '-q', '--no-edit', 'main'], { allowFail: true });
      write({ [LOG]: logText });
      git(['add', '-A']);
      git(['commit', '-q', '--no-edit']);
      return git(['rev-parse', 'HEAD']).stdout.trim();
    };
    const fromMaster = mergeWith('{"n":0}\n{"master":1}\n');
    assert.equal(git(['rev-parse', `${fromMaster}:${LOG}`]).stdout.trim(), git(['rev-parse', `${m}:${LOG}`]).stdout.trim());
    assert.deepEqual(isAcceptedHead(git, { head: fromMaster, reviewed: x, base: 'refs/heads/main', allowlist: ALLOWLIST }), { ok: true, via: 'derived', steps: 1 });
    // „Obě strany“ (dnešní Dorovnání): blob se liší od M → hlava není odvozená, review i klepnutí by propadly. Proto bere kapitán master.
    const both = mergeWith('{"n":0}\n{"master":1}\n{"pr":1}\n');
    const r = isAcceptedHead(git, { head: both, reviewed: x, base: 'refs/heads/main', allowlist: ALLOWLIST });
    assert.equal(r.ok, false);
    assert.match(r.reason, /docs-skip-log\.jsonl/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
