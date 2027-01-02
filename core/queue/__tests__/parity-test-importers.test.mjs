// Parity port of upstream test-importers.test.mjs (EFEKT-3-TOUCHES #1147) @ 8de3c4039e59f2457559709d3d91b41a889656c7: test → lib → changed file (2 levels), not 3, dynamic import with a variable ignored.
// The upstream "real case" (dispatch-model.mjs → dispatch-payload.test.mjs over the whole product repo) is replaced by the same shape on this repo (core/checks/lib/tap-failures.mjs → its test, < 5 s).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { findImporterTests, importSpecifiers } from '#core/queue/test-importers.mjs';
import { gitBatchReader } from '#core/queue/bin/repo-inputs.mjs';

const files = {
  'a/lib/target.mjs': 'export const x = 1;',
  'a/lib/mid.mjs': "import { x } from './target.mjs';\nexport { x };",
  'a/lib/mid2.mjs': "export * from './mid.mjs';",
  'a/lib/top.mjs': "const m = await import('./mid.mjs');",
  'a/lib/cjs.js': "const t = require('./target.mjs');",
  'a/lib/dyn.mjs': 'const n = "./target.mjs"; await import(n);',
  'a/__tests__/two.test.mjs': "import './../lib/mid.mjs';",
  'a/__tests__/three.test.mjs': "import '../lib/mid2.mjs';",
  'a/__tests__/direct.test.mjs': "import { x } from '../lib/target.mjs';",
  'a/__tests__/dyn.test.mjs': "import '../lib/dyn.mjs';",
  'a/__tests__/req.test.mjs': "const c = require('../lib/cjs.js');",
  'b/test/other.test.mjs': 'import "../a/lib/top.mjs";',
};
const opts = { repoFiles: Object.keys(files), readFile: (f) => files[f] ?? null };

test('řetěz test → lib → měněný soubor (2 úrovně) najde test; 3. úroveň ne', () => {
  const r = findImporterTests(['a/lib/target.mjs'], opts);
  assert.deepEqual(Object.keys(r).sort(), ['a/__tests__/direct.test.mjs', 'a/__tests__/req.test.mjs', 'a/__tests__/two.test.mjs']);
  assert.ok(!r['a/__tests__/three.test.mjs']);
});
test('dynamický import s proměnnou se ignoruje, literál ne', () => {
  assert.deepEqual(importSpecifiers('await import(n); await import("./x.mjs"); import("../y")'), ['./x.mjs', '../y']);
  assert.ok(!findImporterTests(['a/lib/target.mjs'], opts)['a/__tests__/dyn.test.mjs']);
});
test('maxDepth 1 = jen přímé importy', () => {
  assert.deepEqual(Object.keys(findImporterTests(['a/lib/target.mjs'], { ...opts, maxDepth: 1 })), ['a/__tests__/direct.test.mjs']);
});
test('reálný případ nad tímto repem: gitBatchReader + findImporterTests, celé repo < 5 s; core nevolá git (jen bin/)', () => {
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 << 20 });
  const repoFiles = git('ls-files').split('\n').filter(Boolean);
  const t0 = Date.now();
  const r = findImporterTests(['core/checks/lib/tap-failures.mjs'], { repoFiles, readFile: gitBatchReader(process.cwd(), 'HEAD', repoFiles) });
  assert.ok(r['core/checks/__tests__/tap-failures.test.mjs'], Object.keys(r).join(', '));
  assert.ok(Date.now() - t0 < 5000, `trvalo ${Date.now() - t0} ms`);
});
