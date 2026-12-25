// Port fix (review PR #78): the Semgrep rules dir and .semgrepignore are protected control paths when the project uses the Semgrep gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { protectedProjectPaths } from '#core/config/index.mjs';

test('port: s files.semgrep jsou chráněné <configDir>/** a **/.semgrepignore; bez něj ne', () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-prot-'));
  mkdirSync(join(dir, 'deploy'));
  writeFileSync(join(dir, 'deploy/semgrep.json'), JSON.stringify({ configDir: 'sec/rules', scanDirs: ['src'] }));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, files: { semgrep: 'deploy/semgrep.json' } }));
  const p = protectedProjectPaths(dir);
  assert.ok(p.includes('sec/rules/**') && p.includes('**/.semgrepignore'), p.join(','));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, files: {} }));
  assert.ok(!protectedProjectPaths(dir).some((x) => x.includes('semgrep')));
});
