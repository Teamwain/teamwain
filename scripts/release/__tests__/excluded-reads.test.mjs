// T24o (#831): a test that stays in the public snapshot must not name a file the snapshot leaves out, unless it says how it copes.
// Cheap static check of the lines that read from the repository, so the next such case shows up in the development repo, not at release time.
// It does NOT see reads made by product code (e.g. an adapter loading `.claude/routines/` or a gate with an allow list), lists of paths
// walked later, whole directories or paths built from parts. Those show up only in the full suite inside the snapshot (publish-public --verify).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { EXCLUDE_FILE, excludePatterns } from '../publish-public.mjs';
import { SKIP_IN_SNAPSHOT } from './dev-repo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** A test that imports the dev-repo helper has decided what it does in the snapshot. */
const COPES = /(?:\bfrom |__tests__\/)[^\n]*dev-repo\.mjs'/;
/** Tests that name an excluded file only as data (fixtures, lists, expected output), each checked by hand. */
const DATA_ONLY = new Set([]);

/** A line that reads from the repository itself (not from a temp folder a test built). Fixture and list literals are not reads. */
const REPO_READ = /\bnew URL\(|\$\{(?:root|ROOT)\}|\b(?:join|resolve)\((?:ROOT|root|REPO)\b|\b(?:readFileSync|readdirSync|read)\(\s*['"`]/;

/** Excluded files of this repo that `source` (a test at `file`) reads by a string literal. */
export function excludedReads(source, file, excluded) {
  const out = new Set();
  for (const line of source.split('\n').filter((l) => REPO_READ.test(l))) {
    for (const [, , raw] of line.matchAll(/(['"`])((?:(?!\1)[^\\])+)\1/g)) {
      const literal = raw.replace(/^\$\{\w+\}\/?/, '');
      for (const p of [literal, posix.join(posix.dirname(file), literal)]) if (excluded.has(p)) out.add(p);
    }
  }
  return [...out];
}

test('the check finds root-relative, template and file-relative paths', () => {
  const excluded = new Set(['CLAUDE.md', 'site/a.md']);
  assert.deepEqual(excludedReads("read(`${root}CLAUDE.md`); read('../../../site/a.md')", 'scripts/x/__tests__/y.test.mjs', excluded), ['CLAUDE.md', 'site/a.md']);
  assert.deepEqual(excludedReads("read('README.md') // CLAUDE.md\nconst fixture = { 'CLAUDE.md': 'x' };\nreadFileSync(join(dir, 'CLAUDE.md'))", 'a/b.test.mjs', excluded), []);
});

test('no test of the snapshot names an excluded file without handling it', { skip: SKIP_IN_SNAPSHOT }, () => {
  const patterns = excludePatterns(readFileSync(join(ROOT, EXCLUDE_FILE), 'utf8'));
  const gone = (p) => patterns.some((re) => re.test(p));
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() }).split('\0').filter(Boolean);
  const excluded = new Set(tracked.filter((p) => gone(p) && existsSync(join(ROOT, p)) && statSync(join(ROOT, p)).isFile()));
  const found = tracked.filter((f) => f.endsWith('.test.mjs') && !gone(f) && !DATA_ONLY.has(f)).flatMap((f) => {
    const source = readFileSync(join(ROOT, f), 'utf8');
    return COPES.test(source) ? [] : excludedReads(source, f, excluded).map((p) => `${f} -> ${p}`);
  });
  assert.deepEqual(found, [], `these tests would fail in the public snapshot: import scripts/release/__tests__/dev-repo.mjs, exclude the test in ${EXCLUDE_FILE}, or add it to DATA_ONLY`);
});
