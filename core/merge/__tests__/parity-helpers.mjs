// Shared helpers for the parity tests of core/merge (not a test file). Real git repos in temp dirs, no network.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { makeGit, resolveConflict } from '#core/merge/conflict-resolve.mjs';

/** Git may start its housekeeping in the background after a commit or a merge; it then still writes into the folder that the test is removing (ENOTEMPTY). So it is off, and the removal tries again. */
const quiet = (git) => { git(['config', 'gc.auto', '0']); git(['config', 'maintenance.auto', 'false']); };
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

/** Base branch comes from the fixture project's config (single source), not a hard-coded name. */
export const CONFIG = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'teamwain.config.json'), 'utf8'));
export const BASE = CONFIG.project.defaultBranch;
export const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

// Fictional project paths (stand-ins for upstream's fingerprints, registry and generated docs).
export const GEN = 'gen_docs';
export const FP = 'dist/fingerprints/default.json';
export const ZAP = 'docs/registry.md';
export const REF = `${GEN}/ref.md`;
export const CODE = 'src/a.ts';
export const ALLOW = [
  { pattern: 'dist/fingerprints/**', strategy: 'master' },
  { pattern: ZAP, strategy: 'union' },
  { pattern: `${GEN}/**/*.md`, strategy: 'generated' },
  { pattern: 'docs/architecture/**/*.md', strategy: 'generated' },
];

export const ZAP_HEAD = '# Registry\n\n## 1. NOT-WIRED-PLAN\n\n| # | Piece |\n|---|---|\n| Z1 | first |\n';
export const DOC = (block, banner, text = 'Manual text.') => `---\ntype: reference\nanchor_status: ${banner}\n---\n<!-- ANCHOR-STATUS:START -->\n> banner ${banner}\n<!-- ANCHOR-STATUS:END -->\n\n# Doc\n\n${text}\n\n<!-- GENERATED:cf-list-web START\n     generated_at: x\n     DO NOT EDIT -->\n${block}\n<!-- GENERATED:cf-list-web END -->\n\nEnd.\n`;

export function write(dir, files) {
  for (const [p, c] of Object.entries(files)) {
    if (c === null) { rmSync(join(dir, p), { force: true }); continue; }
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

/** base -> BASE branch (baseFiles) and feat/x (prFiles) diverge. `work` is the captain clone (remote = local bare repo). */
export function scenario({ base = {}, main = {}, pr = {}, baseBranch = BASE } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'merge-parity-'));
  const origin = join(root, 'origin.git');
  const seed = join(root, 'seed');
  makeGit(root, ID)(['init', '-q', '--bare', '-b', baseBranch, origin]);
  mkdirSync(seed);
  const g = makeGit(seed, ID);
  g(['init', '-q', '-b', baseBranch]);
  quiet(g);
  write(seed, { 'README.md': 'x\n', [FP]: '{"commit":"base"}\n', [ZAP]: ZAP_HEAD, [REF]: DOC('| a |', 'unverified'), [CODE]: 'export const a = 1;\n', '.github/workflows/ci.yml': 'name: ci\n', ...base });
  g(['add', '-A']); g(['commit', '-q', '-m', 'base']);
  g(['checkout', '-q', '-b', 'feat/x']);
  write(seed, pr); g(['add', '-A']); g(['commit', '-q', '-m', 'pr change']);
  g(['checkout', '-q', baseBranch]);
  write(seed, main); g(['add', '-A']); g(['commit', '-q', '-m', 'base change']);
  g(['remote', 'add', 'origin', origin]);
  g(['push', '-q', 'origin', baseBranch, 'feat/x']);
  const headSha = g(['rev-parse', 'feat/x']).stdout.trim();

  const work = join(root, 'project');
  mkdirSync(work);
  const git = makeGit(work, ID);
  git(['init', '-q']);
  quiet(git);
  git(['remote', 'add', 'origin', origin]);
  git(['fetch', '-q', 'origin', `+refs/heads/${baseBranch}:refs/remotes/origin/${baseBranch}`, '+refs/heads/feat/x:refs/remotes/origin/feat/x']);
  const originHead = () => makeGit(origin)(['rev-parse', 'refs/heads/feat/x']).stdout.trim();
  const show = (path) => makeGit(origin)(['show', `refs/heads/feat/x:${path}`]).stdout;
  return { root, origin, work, git, headSha, originHead, show, seed: g, baseBranch, cleanup: () => rmSync(root, REMOVE) };
}

export const okGen = (calls = []) => async (workdir, files) => { calls.push(files.map((f) => f.path)); return { ok: true }; };
export const run = (s, generators = okGen(), extra = {}) => resolveConflict({ git: s.git, workdir: s.work, baseRef: s.baseBranch, headRef: 'feat/x', headSha: s.headSha, generators, allowlist: ALLOW, ...extra });

/** Repo with BASE and branch feat (x = first commit on feat); `step()` moves BASE and merges it into feat cleanly. */
export function headScenario(base = BASE) {
  const dir = mkdtempSync(join(tmpdir(), 'head-parity-'));
  const git = makeGit(dir, ID);
  const commit = (files, msg) => { write(dir, files); git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', base]);
  quiet(git);
  commit({ 'README.md': 'x\n', [CODE]: 'export const a = 1;\n', [FP]: '{"c":"base"}\n', [REF]: 'ref\n' }, 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const x = commit({ 'src/feature.ts': 'export const f = 1;\n' }, 'pr: feature');
  let n = 0;
  const onMaster = (files) => { git(['checkout', '-q', base]); n += 1; return commit(files, `base ${n}`); };
  return {
    dir, git, commit, x, onMaster, branch: base, base: `refs/heads/${base}`,
    step() { onMaster({ [`other${n}.md`]: `m${n}\n` }); git(['checkout', '-q', 'feat']); git(['merge', '-q', '--no-edit', base]); return git(['rev-parse', 'HEAD']).stdout.trim(); },
    cleanup: () => rmSync(dir, REMOVE),
  };
}
