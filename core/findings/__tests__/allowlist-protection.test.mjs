// Review of PR #30: the command allowlist of `findings verify` is decided only by teamwain.config.json (never by findings.config.json
// inside the ledger, which sessions edit) and is a protected control file (risk B, never taken by an unattended Routine).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { protectedProjectPaths, CONFIG_FILE } from '#core/config/index.mjs';
import { repoConfig } from '#core/findings/lib/model.mjs';
import { loadRisk, classifyRisk } from '#core/risk/risk.mjs';
import { forbiddenTouches } from '#core/queue/day-claim.mjs';

const ALLOW = 'docs/ledgers/findings/verify-allowlist.json';

test('allowlist path: default in the ledger dir, protected as a control file', () => {
  const root = copyProject();
  assert.equal(repoConfig(root).allowlistFile, ALLOW);
  assert.ok(protectedProjectPaths(root).includes(ALLOW));
  assert.equal(classifyRisk([ALLOW], loadRisk(root), {}).level, 'B');
  assert.equal(forbiddenTouches([ALLOW], protectedProjectPaths(root)).length, 1);
});

test('findings.config.json inside the ledger cannot move the allowlist', () => {
  const root = copyProject();
  mkdirSync(join(root, 'docs/ledgers/findings'), { recursive: true });
  writeFileSync(join(root, 'docs/ledgers/findings/findings.config.json'), JSON.stringify({ allowlist_file: 'docs/ledgers/findings/evil.json' }));
  assert.equal(repoConfig(root).allowlistFile, ALLOW);
});

test('teamwain.config.json findings.allowlistFile moves it, and the new place is protected', () => {
  const root = copyProject();
  const p = join(root, CONFIG_FILE);
  const conf = JSON.parse(readFileSync(p, 'utf8'));
  conf.findings = { ...(conf.findings ?? {}), allowlistFile: 'tools/verify-allowlist.json' };
  writeFileSync(p, JSON.stringify(conf));
  assert.equal(repoConfig(root).allowlistFile, 'tools/verify-allowlist.json');
  assert.ok(protectedProjectPaths(root).includes('tools/verify-allowlist.json'));
});

test('legacy_ledger from findings.config.json cannot read outside the project (path or symlink)', async () => {
  const { loadLegacyIds } = await import('#core/findings/lib/model.mjs');
  const { symlinkSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const root = copyProject();
  const ledger = join(root, 'docs/ledgers/findings');
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, 'findings.config.json'), JSON.stringify({ legacy_ledger: '../outside.md', legacy_id_pattern: '.+' }));
  assert.throws(() => loadLegacyIds(root), /outside the project root/);
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  writeFileSync(join(outside, 'secret.md'), '### SECRET-1\n');
  symlinkSync(join(outside, 'secret.md'), join(root, 'legacy.md'));
  writeFileSync(join(ledger, 'findings.config.json'), JSON.stringify({ legacy_ledger: 'legacy.md', legacy_id_pattern: '.+' }));
  assert.throws(() => loadLegacyIds(root), /symlink/);
  writeFileSync(join(root, 'old.md'), '### OLD-1 x\n');
  writeFileSync(join(ledger, 'findings.config.json'), JSON.stringify({ legacy_ledger: 'old.md', legacy_id_pattern: 'OLD-\\d' }));
  assert.deepEqual([...loadLegacyIds(root)], ['OLD-1'], 'a legacy ledger inside the project keeps working');
});
