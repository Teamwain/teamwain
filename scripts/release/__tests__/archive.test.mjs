// T102 (#1136): the archive of this repository (`slop.archiveDir`). Here and not in core/: core must not import from scripts/ (coupling gate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasArchiveNote } from '#core/checks/slop-guard.mjs';
import { excludePatterns } from '../publish-public.mjs';
import { SKIP_IN_SNAPSHOT } from './dev-repo.mjs';

const REPO = join(import.meta.dirname, '..', '..', '..');

test('the archive of this repository: noted documents, never in the public snapshot', { skip: SKIP_IN_SNAPSHOT }, () => {
  const { archiveDir } = JSON.parse(readFileSync(join(REPO, 'teamwain.slop.json'), 'utf8'));
  const files = spawnSync('git', ['-C', REPO, 'ls-files', archiveDir], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.ok(files.length);
  const patterns = excludePatterns(readFileSync(join(REPO, 'scripts/release/publish-exclude.txt'), 'utf8'));
  for (const f of files) {
    assert.ok(hasArchiveNote(readFileSync(join(REPO, f), 'utf8')), f);
    assert.ok(patterns.some((p) => (p.test ? p.test(f) : p(f))), `${f} would be published`);
  }
});

test('the archived decision record of the Recenzent holds no real one-time code', { skip: SKIP_IN_SNAPSHOT }, () => {
  assert.doesNotMatch(readFileSync(join(REPO, 'docs/archiv/T2v3-recenzent.md'), 'utf8'), /recenzent-b-kod:[0-9a-f]{40}:[0-9a-f]{32}/);
});
