// Parity port of upstream findings/__tests__/gitenv.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (synthetic ledgers: prefix DEM, repo demo; see helpers.mjs).
// Regrese: testy spouštěné z git hooku (zděděné GIT_DIR / GIT_WORK_TREE) nesmí psát do SKUTEČNÉHO repa.
//
// 29. 9. 2026: `gitRepo()` v scripts.test.mjs pouštěl `git init` / `git commit` s dědičným prostředím.
// Pod pre-push hookem v linked worktree to přepsalo `core.bare` / `core.worktree` v .git/config
// a vyrobilo commit „bug" (t <t@t>) ve skutečném repu. Tenhle test pustí verify testy s GIT_DIR
// a GIT_WORK_TREE ukazujícími na „skutečné" (dočasné) repo a ověří, že se nezměnilo nic:
// .git/config, HEAD ani refs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanGitEnv } from '../lib/clean-git-env.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS_TEST = resolve(HERE, 'parity-scripts.test.mjs');

test('cleanGitEnv: odstraní všechny GIT_*, ostatní nechá', () => {
  const env = cleanGitEnv({ PATH: '/bin', GIT_DIR: 'x', GIT_WORK_TREE: 'y', GIT_INDEX_FILE: 'z', git_common_dir: 'w', HOME: '/h', MYGIT_X: '1' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', MYGIT_X: '1' });
});

test('verify testy pod zděděným GIT_DIR / GIT_WORK_TREE nezmění skutečné repo (config, HEAD, refs)', () => {
  const real = mkdtempSync(join(tmpdir(), 'c6-realrepo-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=real', '-c', 'user.email=real@real', ...a], {
    cwd: real, encoding: 'utf8', env: cleanGitEnv(),
  }).trim();
  git('init', '-q', '-b', 'master');
  writeFileSync(join(real, 'a.txt'), 'skutečné repo\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'skutecny commit');

  const gitDir = join(real, '.git');
  const snapshot = () => ({
    config: createHash('sha256').update(readFileSync(join(gitDir, 'config'))).digest('hex'),
    head: git('rev-parse', 'HEAD'),
    refs: git('for-each-ref', '--format=%(refname) %(objectname)'),
    log: git('log', '--format=%an %s'),
  });
  const before = snapshot();

  const env = { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: real };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', '--test-name-pattern=verify: (selže před opravou|„oprava")', SCRIPTS_TEST],
    { env, encoding: 'utf8', timeout: 240000 });

  const after = snapshot();
  assert.deepEqual(after, before, `skutečné repo se změnilo!\n${r.stdout}\n${r.stderr}`);
  assert.equal(after.log, 'real skutecny commit');
  assert.equal(r.status, 0, `verify testy pod GIT_DIR selhaly:\n${r.stdout.slice(-3000)}`);
});
