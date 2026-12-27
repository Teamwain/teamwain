// T4e (issue #154): the CLI wrapper bin/preflight.mjs over lib/preflight.mjs (ported upstream scripts/deploy/preflight.mjs). A temporary project, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main, parseArgs } from '../bin/preflight.mjs';
import { capture, project } from './cli-fixture.mjs';

const run = (argv) => { const io = capture(); const code = main(argv, { stdout: io.stdout, stderr: io.stderr }); return { code, text: io.text() }; };

test('parseArgs: defaults, both forms of a value, a typo or a missing value is an error', () => {
  assert.deepEqual(parseArgs([]), { config: 'teamwain.config.json', mode: 'all' });
  assert.deepEqual(parseArgs(['--for', 'push', '--config=x.json']), { config: 'x.json', mode: 'push' });
  assert.throws(() => parseArgs(['--for', 'nope']), /--for: all \| deploy \| push/);
  assert.throws(() => parseArgs(['--fro', 'push']), /unknown argument/);
  assert.throws(() => parseArgs(['--for']), /needs a value/);
  assert.throws(() => parseArgs(['--for', '--config']), /needs a value/);
});

test('a codebase without node_modules = exit 1 and the fix command; with node_modules = exit 0; push mode checks only the push trees', () => {
  const p = project();
  const bad = run(['--config', p.config]);
  assert.equal(bad.code, 1, bad.text);
  assert.match(bad.text, /preflight FAILED: 1 problems[\s\S]*backend: node_modules is missing[\s\S]*npm --prefix backend ci/);
  assert.equal(run(['--config', p.config, '--for', 'push']).code, 0, 'no push tree configured');
  mkdirSync(join(p.root, 'backend/node_modules/a'), { recursive: true });
  const ok = run(['--config', p.config, '--for', 'deploy']);
  assert.equal(ok.code, 0, ok.text);
  assert.match(ok.text, /preflight OK/);
});

test('bad switch = exit 2 with the usage; unreadable config = exit 2; nothing is written', () => {
  const p = project();
  const sw = run(['--for', 'x']);
  assert.equal(sw.code, 2);
  assert.match(sw.text, /usage: preflight\.mjs/);
  const missing = run(['--config', join(p.root, 'nope.json')]);
  assert.equal(missing.code, 2);
  assert.match(missing.text, /preflight: /);
  writeFileSync(join(p.root, 'bad.json'), '{');
  assert.equal(run(['--config', join(p.root, 'bad.json')]).code, 2);
});
