import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../teamwain.mjs';

const H = ['--runner-sha256-x64', 'a'.repeat(64), '--runner-sha256-arm64', 'b'.repeat(64)];

test('server script prints the script (exit 0)', async () => {
  const r = await run(['server', 'script', '--repo', 'o/n', ...H]);
  assert.equal(r.code, 0);
  assert.match(r.lines.join('\n'), /^#!\/usr\/bin\/env bash/);
});

test('--out writes an executable file; repo falls back to teamwain.config.json', async () => {
  const d = mkdtempSync(join(tmpdir(), 'srv-'));
  writeFileSync(join(d, 'teamwain.config.json'), JSON.stringify({ project: { repo: 'cfg/repo' } }));
  const out = join(d, 'i.sh');
  const r = await run(['server', 'script', '--dir', d, '--out', out, ...H]);
  assert.equal(r.code, 0);
  assert.equal(statSync(out).mode & 0o777, 0o755);
  assert.match(readFileSync(out, 'utf8'), /REPO='cfg\/repo'/);
});

test('--out fixes the mode of an existing file (umask / old mode)', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'srv-')), 'i.sh');
  writeFileSync(out, 'old'); chmodSync(out, 0o600);
  assert.equal((await run(['server', 'script', '--repo', 'o/n', '--out', out, ...H])).code, 0);
  assert.equal(statSync(out).mode & 0o777, 0o755);
});

test('bad input exits 2', async () => {
  for (const args of [['server'], ['server', 'script', '--dir', tmpdir(), ...H], ['server', 'script', '--repo', 'x', ...H], ['server', 'script', '--repo', 'o/n', '--label', 'a b', ...H], ['server', 'script', '--repo', 'o/n', '--memory-max', 'abc', ...H], ['server', 'script', '--repo', 'o/n']]) {
    assert.equal((await run(args, {})).code, 2, args.join(' '));
  }
});

test('--role deploy renders the deploy script; --ci-user reaches the script', async () => {
  const r = await run(['server', 'script', '--repo', 'o/n', '--role', 'deploy', '--ci-user', 'ciboss', ...H]);
  assert.equal(r.code, 0);
  const out = r.lines.join('\n');
  assert.match(out, /LABEL='teamwain-deploy'/); assert.match(out, /RUNNER_USER='twdeploy'/); assert.match(out, /CI_USER='ciboss'/);
  const ci = (await run(['server', 'script', '--repo', 'o/n', ...H])).lines.join('\n');
  assert.match(ci, /LABEL='teamwain-ci'/); assert.doesNotMatch(ci, /CI_USER=/);
});

test('--role x exits 2 with the allowed roles; --ci-user is ignored for the ci role', async () => {
  const bad = await run(['server', 'script', '--repo', 'o/n', '--role', 'x', ...H]);
  assert.equal(bad.code, 2); assert.match(bad.lines.join('\n'), /unknown role "x"; allowed: ci, deploy/);
  assert.equal((await run(['server', 'script', '--repo', 'o/n', '--ci-user', 'Bad', ...H])).code, 0);
  assert.equal((await run(['server', 'script', '--repo', 'o/n', '--role', 'deploy', '--ci-user', 'Bad', ...H])).code, 2);
});
