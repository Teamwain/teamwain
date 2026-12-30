// T11d: shipped workflows and workflow templates carry no names of the origin project (runner / approvals service account), not even in comments.
// Runners come from `config.runners` (fallback hosted runner), see core/init/workflows.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ORIGIN_NAMES = /\bpm-(arm64|approvals|ctl|deploy|reader|admin|fn-)/;
const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.ya?ml$/.test(e.name) ? [join(d, e.name)] : [])) : []);

test('teamwain-*.yml and templates/workflows contain no origin-project names (comments included)', () => {
  const files = [...walk(join(ROOT, '.github/workflows')).filter((f) => /teamwain-[^/]*\.ya?ml$/.test(f)), ...walk(join(ROOT, 'templates/workflows'))];
  assert.ok(files.length > 30, 'scan found too few workflows');
  const hits = files.filter((f) => ORIGIN_NAMES.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});

test('self-test: the detector reports origin names and ignores neutral ones', () => {
  for (const s of ['runs-on: pm-arm64', '# account `pm-approvals`', 'pm-deploy']) assert.ok(ORIGIN_NAMES.test(s), s);
  for (const s of ['example-arm64', 'ubuntu-24.04', 'npm-run']) assert.ok(!ORIGIN_NAMES.test(s), s);
});
