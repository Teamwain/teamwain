#!/usr/bin/env node
// scripts/workflows/update-render.mjs - task `update-render` of `teamwain-lib-update.yml` (T31a, #645): runs the NEW version's `migrate --apply` and `sync --ref <tag>` on a copy of the project
// and writes the list of changes as JSON (data) for the step that holds the update token. The code of the new version (checked out in `.teamwain-new`) runs ONLY here, as a child process
// with a minimal environment: this process has no token either (the step has no secret in its env), so the new code never sees one.
//   env: TEAMWAIN_UPDATE_TAG (exact vX.Y.Z), TEAMWAIN_SYNC_JSON (file to write), GITHUB_WORKSPACE (checkout of the default branch + `.teamwain-new`), RUNNER_TEMP
// Any problem = a warning, no JSON, exit 0: the update step then falls back to the plain pin update / the issue.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseTag } from '#core/update/version.mjs';
import { SYNC_LIMITS } from '#core/update/sync-pr.mjs';

const SKIP = new Set(['.git', 'node_modules']);
const CONFLICT_LINE = /^(?:conflict|konflikt|Konflikt): (\S+) /; // the three languages of `cli.sync.conflict` (the path is the first word after the prefix)
const DIFF_LINE = /^(?:---|\+\+\+|@@|[ +-])/;

/** Regular files of a directory as `{ path: Buffer }` (symlinks and other kinds are ignored; only what the sync could write). */
export function readTree(root, dir = root, out = new Map()) {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isDirectory()) readTree(root, p, out);
    else if (st.isFile()) out.set(relative(root, p).split(sep).join('/'), readFileSync(p));
  }
  return out;
}

/** The `conflict:` lines of the sync output with the diff that follows each. */
export function parseConflicts(lines) {
  const found = [];
  let open = false; // the diff lines belong to the conflict line right above them
  for (const line of lines) {
    const m = CONFLICT_LINE.exec(line);
    if (m) { found.push({ path: m[1], diff: [] }); open = true; } else if (open && DIFF_LINE.test(line)) found.at(-1).diff.push(line); else open = false;
  }
  return found.map((c) => ({ path: c.path, diff: c.diff.join('\n') }));
}

const textOf = (buf) => (buf.length <= SYNC_LIMITS.fileBytes && !buf.includes(0) ? buf.toString('utf8') : null);

/** @returns {{ version: 1, tag: string, changes: object[], conflicts: object[] }} or throws when a change is not text / too big (then there is no full update) */
export function diffTrees(base, next, tag, conflicts) {
  const cset = new Set(conflicts.map((c) => c.path));
  const changes = [];
  for (const path of new Set([...base.keys(), ...next.keys()])) {
    if (cset.has(path)) continue;
    const a = base.get(path); const b = next.get(path);
    if (a && b && a.equals(b)) continue;
    const text = b ? textOf(b) : undefined;
    if (b && text === null) throw new Error(`${path} is not a small text file`);
    changes.push({ path, status: !a ? 'added' : !b ? 'deleted' : 'modified', ...(b ? { text } : {}) });
  }
  return { version: 1, tag, changes, conflicts: conflicts.map((c) => ({ path: c.path, text: base.has(c.path) ? textOf(base.get(c.path)) : null, diff: c.diff })) };
}

const cleanEnv = (home) => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C', NO_COLOR: '1' }); // nothing else: no token, no runner secrets

function child(cmd, args, { env, cwd, input, text = false } = {}) {
  const r = spawnSync(cmd, args, { env, cwd, input, encoding: text ? 'utf8' : undefined, maxBuffer: 256 * 1024 * 1024, timeout: 240_000 });
  if (r.error) throw r.error;
  return r;
}

function extract(root, dest) {
  mkdirSync(dest, { recursive: true });
  const tar = child('git', ['-C', root, 'archive', '--format=tar', 'HEAD']);
  if (tar.status !== 0) throw new Error('git archive failed');
  const x = child('tar', ['-x', '-C', dest], { input: tar.stdout });
  if (x.status !== 0) throw new Error('tar failed');
}

export function run({ env = process.env, out = console.log } = {}) {
  const tag = env.TEAMWAIN_UPDATE_TAG; const file = env.TEAMWAIN_SYNC_JSON;
  const root = env.GITHUB_WORKSPACE || process.cwd();
  if (!parseTag(tag) || !file) { out('::warning::update-render: no exact tag or no output file; nothing was rendered'); return 0; }
  const work = mkdtempSync(join(env.RUNNER_TEMP || tmpdir(), 'tw-update-'));
  try {
    const base = join(work, 'base'); const next = join(work, 'next');
    extract(root, base); extract(root, next); // the tracked files of the default branch, twice: the copy the new code works on and the original to compare with
    const cli = join(root, '.teamwain-new', 'bin', 'teamwain.mjs');
    const e = cleanEnv(join(work, 'home'));
    if (!existsSync(join(next, 'teamwain.config.json'))) { // only a project from before the rename: in any other one a word of the old name is the person's own (their files, packages, secrets)
      const mig = child(process.execPath, [cli, 'migrate', '--dir', next, '--apply'], { env: e, cwd: next, text: true });
      if (mig.status !== 0) throw new Error(`migrate --apply exited ${mig.status}`);
    }
    const sync = child(process.execPath, [cli, 'sync', '--dir', next, '--ref', tag], { env: e, cwd: next, text: true });
    if (sync.status !== 0 && sync.status !== 1) throw new Error(`sync exited ${sync.status}`); // 1 = conflicts (kept as they are)
    const conflicts = parseConflicts(String(sync.stdout).split('\n'));
    const result = diffTrees(readTree(base), readTree(next), tag, conflicts);
    writeFileSync(file, `${JSON.stringify(result)}\n`);
    out(`update-render: ${result.changes.length} change(s), ${result.conflicts.length} conflict(s) for ${tag}`);
  } catch (e) {
    out(`::warning::update-render: the full update could not be prepared (${String(e?.message ?? e).split('\n')[0].slice(0, 160)}); only the pins will be updated`);
  } finally { rmSync(work, { recursive: true, force: true }); }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = run();
