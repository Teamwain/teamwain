// T234 (#1511): `local-checks --gate --root=<PR> --secrets-only`: only Teamwain's own secret tools of the TRUSTED list run, nothing the change or the project brings.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeKeys } from '#core/security/secret-scan.mjs';
import { NOT_SCANNED, SCANNED, secretChecks } from '../lib/secret-checks.mjs';

const LOCAL = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const KEY = fakeKeys().github;
const SCAN = { name: 'secret-scan', kind: 'fast', argv: ['node', '{TEAMWAIN}/core/security/bin/secret-scan.mjs'], secGate: true };
let base;
beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'secrets-only-')); });
afterEach(() => rmSync(base, { recursive: true, force: true }));

/** `list`: checks, a text (a broken file) or null (no file). */
function project(name, list, readme = '# x\n') {
  const dir = join(base, name);
  mkdirSync(join(dir, 'deploy'), { recursive: true });
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } }));
  if (list !== null) writeFileSync(join(dir, 'deploy', 'local-checks.json'), typeof list === 'string' ? list : JSON.stringify({ schemaVersion: 1, checks: list }));
  writeFileSync(join(dir, 'README.md'), readme);
  return dir;
}
function run(trusted, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|GITHUB_|ACTIONS_|RUNNER_|TEAMWAIN_)/.test(k)));
  const r = spawnSync(process.execPath, [LOCAL, ...args], { encoding: 'utf8', env: { ...env, TEAMWAIN_PROJECT_ROOT: trusted }, timeout: 120_000 });
  return { code: r.status, out: r.stdout + r.stderr };
}
const only = (trusted, pr) => run(trusted, ['--gate', `--root=${pr}`, '--secrets-only']);

test('the list is the one of the default branch: a change that empties its own list is still scanned', () => {
  const r = only(project('t', [SCAN]), project('pr', [{ name: 'x', kind: 'fast', argv: ['node', '-e', '0'] }], `${KEY}\n`));
  assert.equal(r.code, 1, r.out);
  assert.ok(!r.out.includes(KEY));
});

test('no other check runs, not even one that only has the name of the scan', () => {
  const marker = join(base, 'ran');
  const own = (name) => ({ name, kind: 'fast', argv: ['node', '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'x')`] });
  const r = only(project('t', [own('secret-scan'), own('check')]), project('pr', [SCAN]));
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(NOT_SCANNED));
  assert.ok(!existsSync(marker));
  assert.deepEqual(secretChecks({ checks: [own('check'), SCAN] }), [SCAN]);
});

test('no list = as before (green, said aloud); a broken list or a broken config = error, never "clean"', () => {
  const pr = project('pr', [SCAN]);
  const none = only(project('none', null), pr);
  assert.equal(none.code, 0, none.out);
  assert.ok(none.out.includes(NOT_SCANNED));
  assert.equal(only(project('broken', '{ no'), pr).code, 2);
  assert.equal(only(join(base, 'missing'), pr).code, 2);
  assert.ok(only(project('ok', [SCAN]), pr).out.includes(SCANNED));
});

test('the switch works only over a checkout with a trusted list', () => {
  const t = project('t', [SCAN]); const pr = project('pr', [SCAN]);
  assert.equal(run(t, ['--full', '--secrets-only']).code, 2);
  assert.equal(only(t, t).code, 2);
  assert.equal(run(t, ['--gate', `--root=${pr}`, '--secrets-only', '--docs-only']).code, 2);
  assert.equal(run(t, ['--gate', `--root=${pr}`, '--secrets-only=1']).code, 2);
});
