// Hardening after the adversarial review of PR #32: placeholders never in the command and only for sibling/emulator checks,
// a missing sibling never turns `{APP}/x` into `/x`, the gate stamp covers all teamwain code, files.* has no symlink on its path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { validateChecksFile } from '#core/checks/checks-file.mjs';
import { runCheck } from '#core/checks/run.mjs';
import { scriptFiles } from '#core/checks/lib/check-full-cache.mjs';
import { loadProjectFile, CONFIG_FILE } from '#core/config/index.mjs';

const base = (checks) => ({ schemaVersion: 1, siblings: { APP: { path: '../app', marker: 'pubspec.yaml' } }, checks });

test('placeholder in argv[0] is refused (upstream substituted only arguments)', () => {
  assert.throws(() => validateChecksFile(base([{ name: 'x', kind: 'sibling', argv: ['{APP}/bin/sh', '-c', 'id'] }])), /argv\[0\]: placeholders are not allowed/);
});

test('placeholders only for sibling/emulator checks', () => {
  assert.throws(() => validateChecksFile(base([{ name: 'x', kind: 'fast', argv: ['cat', '{APP}/etc/passwd'] }])), /only allowed for kind/);
  assert.doesNotThrow(() => validateChecksFile(base([{ name: 'x', kind: 'sibling', argv: ['node', 'scripts/x.mjs', '--app', '{APP}'] }])));
});

test('runCheck: a missing sibling means the check is not run at all', async () => {
  const root = copyProject();
  const r = await runCheck(root, { name: 'x', kind: 'sibling', argv: ['node', '-e', 'process.exit(0)', '{APP}/x'] }, {});
  assert.equal(r.code, 1);
  assert.match(r.out, /sibling not available: APP/);
});

test('gate stamp fingerprint covers all teamwain code, not only core/checks', () => {
  const files = scriptFiles('/nonexistent-project');
  for (const needle of ['/core/config/index.mjs', '/core/gate/gate-risk.mjs', '/core/findings/lib/clean-git-env.mjs', '/schemas/teamwain.config.schema.json']) {
    assert.ok(files.some((f) => f.endsWith(needle)), needle);
  }
  assert.ok(!files.some((f) => f.includes('/__tests__/') || f.includes('/fixtures/')));
});

test('files.*: a symlinked directory on the path inside the root is refused', () => {
  const root = copyProject();
  mkdirSync(join(root, 'real'));
  renameSync(join(root, 'deploy', 'risk.json'), join(root, 'real', 'risk.json'));
  symlinkSync(join(root, 'real'), join(root, 'linked'));
  const p = join(root, CONFIG_FILE);
  const conf = JSON.parse(readFileSync(p, 'utf8'));
  conf.files = { ...(conf.files ?? {}), risk: 'linked/risk.json' };
  writeFileSync(p, JSON.stringify(conf));
  assert.throws(() => loadProjectFile('risk', root), /symlink/);
});

test('teamwain.config.json itself must not be a symlink', async () => {
  const { loadProjectConfig } = await import('#core/config/index.mjs');
  const root = copyProject();
  renameSync(join(root, CONFIG_FILE), join(root, 'docs-conf.json'));
  symlinkSync(join(root, 'docs-conf.json'), join(root, CONFIG_FILE));
  assert.throws(() => loadProjectConfig(root), /must not be a symlink/);
});
