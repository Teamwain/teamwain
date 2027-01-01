// Ported from <upstream> scripts/ops/lib/{issue-gate,test-importers}.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// Git IO for the queue (the only place that spawns git): repo inputs for checkIssueAgainstRepo from a local clone. Core lib modules get it injected.

import { execFileSync } from 'node:child_process';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { REMOVES_MAX_TOKEN_LENGTH } from '../issue-repo-check.mjs';

/**
 * Rychlé čtení kódu z git stromu jedním procesem (`git cat-file --batch`) místo ~1500 × `git show`. Vrací readFile(cesta) → string | null.
 * Cesty jdou jen na stdin gitu (nikdy do shellu ani argumentů); ref musí být pevný řetězec volajícího, ne text z issue.
 */
export function gitBatchReader(root, ref, repoFiles) {
  const code = repoFiles.filter((f) => /\.(?:mjs|js|ts|tsx)$/.test(f));
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd: root, env: cleanGitEnv(), input: code.map((f) => `${ref}:${f}\n`).join(''), maxBuffer: 256 * 1024 * 1024 });
  const map = new Map();
  let pos = 0;
  for (const f of code) {
    const nl = out.indexOf(10, pos);
    const [, type, size] = out.toString('utf8', pos, nl).split(' ');
    if (type !== 'blob') { pos = nl + 1; continue; }
    map.set(f, out.toString('utf8', nl + 1, nl + 1 + Number(size)));
    pos = nl + 1 + Number(size) + 1;
  }
  return (f) => map.get(f) ?? null;
}

/** The files of the default branch as they are at GitHub. */
export const listTree = (root, branch) => execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', `origin/${branch}`], { cwd: root, env: cleanGitEnv(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);

/** Vstupy pro checkIssueAgainstRepo z lokálního klonu (git ls-files, git merge-base, čtení souborů) a ze závislostí (GitHub, nebo hotové `knownDeps`). */
export async function loadRepoInputs(client, cfg, meta, root, knownDeps = null) {
  const git = (...a) => execFileSync('git', a, { cwd: root, env: cleanGitEnv(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  // POUCENI(#643): only origin/<defaultBranch> — a local branch tends to be stale and the check would silently run against an old state.
  const { project, files } = loadProjectConfig(root);
  const ref = `origin/${project.defaultBranch}`;
  try { git('rev-parse', '--verify', '--quiet', ref); } catch { throw new Error(`--repo: v klonu není větev ${ref} (spusť git fetch origin ${project.defaultBranch})`); }
  const issues = {};
  for (const d of meta.depends ?? []) {
    const n = Number(String(d).replace('#', ''));
    if (knownDeps) { if (knownDeps[n]) issues[n] = knownDeps[n]; continue; }
    // 404 = issue neexistuje; jiné selhání (síť, 5xx, 403) = nejde ověřit, ne „neexistuje“.
    try { issues[n] = await client.call('GET', `/issues/${n}`); } catch (e) { issues[n] = e?.status === 404 ? null : { unverifiable: true, error: String(e?.message ?? e).slice(0, 120) }; }
  }
  const showJson = (f) => { try { return JSON.parse(git('show', `${ref}:${f}`)); } catch { return null; } };
  const repoFiles = git('ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean);
  // Code (.mjs/.js/.ts/.tsx) in one `git cat-file --batch` process; other files (.json, .md) through `git show`.
  const fast = gitBatchReader(root, ref, repoFiles);
  return {
    repoFiles,
    issues,
    // Optional files.functionsRegistry (upstream read the project's function registry). Not configured = rule off, reported in the check output.
    criticalFunctions: files.functionsRegistry ? (showJson(files.functionsRegistry)?.functions ?? []).filter((f) => f.class === 'critical').map((f) => f.name) : [],
    criticalFunctionsChecked: Boolean(files.functionsRegistry),
    shared: showJson(files.releaseTrain)?.shared ?? null,
    commitInMaster: (sha) => { try { git('merge-base', '--is-ancestor', sha, ref); return true; } catch { return false; } },
    readFile: (f) => fast(f) ?? (() => { try { return git('show', `${ref}:${f}`); } catch { return null; } })(),
    // DLUH-123: files of the default branch containing the literal token. Token only as an execFileSync argument after -F -e (no shell, no regex); none = [], git error = null.
    grepFiles: (token) => {
      if (typeof token !== 'string' || token === '' || token.length > REMOVES_MAX_TOKEN_LENGTH) return null;
      try { return git('grep', '-l', '-F', '-e', token, ref).split('\n').filter(Boolean).map((l) => l.slice(ref.length + 1)); } catch (e) { return e?.status === 1 ? [] : null; }
    },
  };
}
