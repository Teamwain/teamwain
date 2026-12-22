// Review of PR #44: a files.* entry can be a directory (e.g. a directory of a deploy adapter) - everything under it is protected (risk B).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { CONFIG_FILE, protectedProjectPaths } from '#core/config/index.mjs';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';

test('soubory pod adresářem z files.* jsou chráněné (riziko B)', () => {
  const root = copyProject();
  const p = join(root, CONFIG_FILE);
  const conf = JSON.parse(readFileSync(p, 'utf8'));
  conf.files = { ...(conf.files ?? {}), fingerprintsDir: 'deploy/state' };
  writeFileSync(p, JSON.stringify(conf));
  assert.ok(protectedProjectPaths(root).includes('deploy/state/**'));
  const r = classifyRisk(['deploy/state/default.json'], loadRisk(root));
  assert.equal(r.level ?? r.risk ?? r, 'B', JSON.stringify(r));
});
