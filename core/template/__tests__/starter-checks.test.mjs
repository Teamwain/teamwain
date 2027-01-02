// T25-0 (#798): a change of a Python / mobile project is really tested by `npm run check`, and where it is not, nothing reads like passed tests.
// OFFLINE: Python is a shim on PATH (it answers the version, makes the venv, "lints" by compiling src/ with the real python3), so a broken file must reach the exit code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { followUps } from '#core/setup/ci.mjs';
import { copyProject } from '#core/fixtures/project.mjs';
import { NO_CHECKS_MESSAGE, minimalPackageJson } from '#core/init/node-project.mjs';
import { PROFILES_WITHOUT_CHECKS, planNativeStarterWrites, starterFilesFor } from '../starter-native.mjs';

const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 't25-0-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const write = (root, files) => { for (const [rel, f] of files) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), f.data); } };
const scripts = (profile) => JSON.parse(starterFilesFor(profile, { appName: 'X' }).get('package.json').data).scripts;

const SHIM = `#!/bin/sh
case "$1 $2" in
  "-c "*) echo "$SHIM_VERSION" ;;
  "-m venv") mkdir -p "$3/bin" && cp "$0" "$3/bin/python" ;;
  "-m pip") echo "$*" > pip.log ;;
  "-m ruff") exec "$REAL_PYTHON" -c 'import ast,pathlib; [ast.parse(p.read_text()) for p in pathlib.Path("src").rglob("*.py")]' ;;
  "-m pytest") test ! -f fail-tests ;;
esac
`;

test('python-data: npm run check installs the pinned tools and fails on broken code, a failing test and a missing Python', { skip: process.platform === 'win32' }, () => {
  const root = fresh();
  write(root, planNativeStarterWrites({ root, profile: 'python-data', appName: 'X' }).files);
  assert.deepEqual([scripts('python-data').check, scripts('python-data')['check:full']], ['node scripts/run-tests.mjs', 'node scripts/run-tests.mjs']);
  const bin = fresh();
  for (const name of ['python3.12', 'python3', 'python']) { writeFileSync(join(bin, name), SHIM); chmodSync(join(bin, name), 0o755); }
  const real = spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
  const check = (version = '3.12') => spawnSync('npm', ['run', 'check'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SHIM_VERSION: version, REAL_PYTHON: real } });
  const ok = check();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(readFileSync(join(root, 'pip.log'), 'utf8'), /--require-hashes --no-deps -r requirements\.txt/);
  writeFileSync(join(root, 'fail-tests'), '');
  assert.notEqual(check().status, 0, 'a failing test fails the check');
  rmSync(join(root, 'fail-tests'));
  writeFileSync(join(root, 'src/app/core/items.py'), 'def broken(:\n');
  assert.notEqual(check().status, 0, 'broken code fails the check');
  const none = check('3.11');
  assert.notEqual(none.status, 0);
  assert.match(none.stderr, /NOTHING was tested/);
});

test('python-data: the check uses the Python version of app-build.yml', () => {
  const env = parse(readFileSync(new URL('../../../templates/workflows/app-build.yml', import.meta.url), 'utf8')).jobs.python.env;
  const script = String(starterFilesFor('python-data', { appName: 'X' }).get('scripts/run-tests.mjs').data);
  assert.ok(script.includes(`PYTHON_MINOR = '${env.PYTHON_MINOR}'`));
});

test('expo: the commands of the factory exist and run the tests and the type check', () => {
  const s = scripts('expo');
  assert.equal(s.check, 'npm run test && npm run typecheck');
  for (const name of ['build', 'check:full']) assert.ok(s[name], name);
});

test('a project with its own package.json keeps its commands', () => {
  const root = fresh();
  writeFileSync(join(root, 'package.json'), '{"name":"own","scripts":{"check":"make test"}}\n');
  const plan = planNativeStarterWrites({ root, profile: 'python-data', appName: 'X' });
  assert.ok(!plan.files.has('package.json') && !plan.files.has('package-lock.json'));
  assert.ok(plan.files.has('requirements.txt'), 'the Python pair does not depend on the npm pair');
});

test('without a real check the output and the summary say that tests are not there yet', () => {
  const root = fresh();
  writeFileSync(join(root, 'package.json'), minimalPackageJson('a/b'));
  const out = (actions) => spawnSync('npm', ['run', 'check'], { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: actions } }).stdout;
  assert.match(out(''), /TESTS ARE NOT THERE YET/);
  assert.ok(out('true').includes(`::warning::${NO_CHECKS_MESSAGE}`));
  for (const profile of PROFILES_WITHOUT_CHECKS) assert.ok(followUps({ starter: { status: 'written', profile } }).includes('testsMissing'), profile);
  for (const profile of ['python-data', 'expo', 'web-pwa']) assert.ok(!followUps({ starter: { status: 'written', profile } }).includes('testsMissing'), profile);
});

test('local-checks shows the placeholder as a warning, not as passed; other checks print as before', () => {
  const root = copyProject();
  dirs.push(root);
  writeFileSync(join(root, 'package.json'), minimalPackageJson('a/b'));
  const old = 'node -e "console.log(\'no checks yet\')"'; // the script of a project installed before T25-0
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, old } }));
  const checks = [{ name: 'old', kind: 'fast', argv: ['npm', 'run', 'old'] }, { name: 'check', kind: 'fast', argv: ['npm', 'run', 'check'] }, { name: 'own', kind: 'fast', argv: ['node', '-e', '0'] }];
  writeFileSync(join(root, 'deploy/local-checks.json'), JSON.stringify({ schemaVersion: 1, checks }));
  const bin = fileURLToPath(new URL('../../checks/bin/local-checks.mjs', import.meta.url));
  const run = (actions) => spawnSync(process.execPath, [bin], { encoding: 'utf8', env: { ...process.env, TEAMWAIN_PROJECT_ROOT: root, GITHUB_ACTIONS: actions } });
  for (const actions of ['', 'true']) {
    const r = run(actions);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /⚠️ {2}check — testy zatím nejsou \(/);
    assert.match(r.stdout, /⚠️ {2}old — testy zatím nejsou \(/);
    assert.doesNotMatch(r.stdout, /✅ (check|old) /);
    assert.match(r.stdout, /✅ own \(/);
    assert.equal(r.stdout.includes(`::warning::check: ${NO_CHECKS_MESSAGE}`), actions === 'true');
  }
});
