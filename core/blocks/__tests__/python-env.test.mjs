// T96i (#992): the Python tests of the blocks: a missing Python is a skip, an empty run is no pass, a package comes only with the right hash. Offline, except the last test (CI).
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBlocks } from '../blocks.mjs';
import { CI_WORKFLOW, INSTALL_TIMEOUT_MS, RUN_TIMEOUT_MS, checkPinned, findPython, installPackages, mayDownload, runPython, unittestProblem } from './python-env.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEMPLATES = join(ROOT, 'templates');
const FIXTURE = join(import.meta.dirname, 'fixtures', 'templates');
const HASH = 'a'.repeat(64);
const found = findPython();
const skip = found.why ?? false;
const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 't96i-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe('no Python', () => {
  test('is a reason to skip, and a test file with it is reported as skipped, not as passed', () => {
    const env = { ...process.env, TEAMWAIN_BLOCKS_PYTHON: join(tmp(), 'no-such-python') };
    assert.match(findPython(env).why, /^NOT TESTED: no Python/);
    delete env.NODE_TEST_CONTEXT; // a nested run reports as if it was started by a person
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', join(import.meta.dirname, 'block-plate-weight.test.mjs')], { encoding: 'utf8', env });
    assert.match(r.stdout, /# SKIP NOT TESTED: no Python/);
    assert.match(r.stdout, /^# pass 0$/m);
    assert.match(r.stdout, /^# skipped 1$/m);
  });
});

describe('a run counts only when it tested something', () => {
  const run = (code) => { const file = join(tmp(), 't.py'); writeFileSync(file, `import unittest\nclass T(unittest.TestCase):\n    ${code}\nunittest.main()\n`); return unittestProblem(runPython(found, [file])); };
  test('passed, failed, empty and skipped', { skip }, () => {
    assert.equal(run('def test_a(self): pass'), null);
    assert.match(run('def test_a(self): self.fail()'), /exit 1/);
    assert.match(run('pass'), /no test ran|exit 5/);
    assert.match(run('def test_a(self): self.skipTest("x")'), /skipped|exit 5/);
  });
  test('an old Python that ends an empty run with 0 is no pass either', () => assert.match(unittestProblem({ status: 0, stderr: 'Ran 0 tests in 0.000s\n\nOK\n' }), /no test ran/));
});

describe('packages', () => {
  test('only an exact version with a hash is accepted', () => {
    checkPinned(`# note\nruff==0.14.10 \\\n    --hash=sha256:${HASH} \\\n    --hash=sha256:${HASH}\n    # via x\ncolorama==0.4.6 ; sys_platform == 'win32' --hash=sha256:${HASH}\n`);
    for (const bad of ['', 'ruff==0.14.10', `ruff>=0.14 --hash=sha256:${HASH}`, `ruff --hash=sha256:${HASH}`, `a==1 --hash=md5:${HASH}`, `https://example.com/a.whl --hash=sha256:${HASH}`, '--index-url https://example.com/simple', `a==1 --hash=sha256:${HASH}\nb==1`]) assert.throws(() => checkPinned(bad), undefined, bad);
  });
  test('they are downloaded in the workflow CI or on request, never by a deploy or a plain `npm test`', () => {
    const workflow = (file) => ({ GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW_REF: `acme/demo/.github/workflows/${file}@refs/heads/main` });
    for (const env of [workflow('ci.yml'), { TEAMWAIN_BLOCKS_PACKAGES: '1' }]) assert.equal(mayDownload(env), true, JSON.stringify(env));
    for (const env of [{}, { CI: 'true' }, { GITHUB_ACTIONS: 'true' }, workflow('deploy-site.yml'), workflow('deploy-worker.yml'), workflow('not-ci.yml')]) assert.equal(mayDownload(env), false, JSON.stringify(env));
    assert.match(readFileSync(join(ROOT, CI_WORKFLOW), 'utf8'), /^ +- run: npm test$/m, 'the workflow that downloads them still runs the tests');
  });
  test('without the right to download or without pip the test with packages is skipped, not failed and not passed', { skip }, () => {
    const noPip = join(tmp(), 'python-without-pip');
    writeFileSync(noPip, `#!/bin/sh\nexec ${found.python} -S "$@"\n`, { mode: 0o755 }); // -S: no installed packages, so no pip
    const { NODE_TEST_CONTEXT: _, TEAMWAIN_BLOCKS_PACKAGES: __, GITHUB_ACTIONS: ___, ...env } = process.env;
    const cases = [[{ GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW_REF: 'acme/demo/.github/workflows/deploy-site.yml@refs/heads/main' }, 'packages are downloaded only'], [{ TEAMWAIN_BLOCKS_PACKAGES: '1', TEAMWAIN_BLOCKS_PYTHON: noPip }, 'no pip']];
    for (const [more, why] of cases) {
      const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=code rules of the Python starter', import.meta.filename], { encoding: 'utf8', env: { ...env, ...more } });
      assert.equal(r.status, 0, r.stdout);
      assert.ok(r.stdout.includes(`# SKIP NOT TESTED: ${why}`), r.stdout);
      assert.match(r.stdout, /^# pass 0$/m);
    }
  });
  test('the time limits keep CI below two minutes more', () => assert.ok(INSTALL_TIMEOUT_MS + RUN_TIMEOUT_MS < 120_000));

  test('the right hash installs and is used again, a wrong one installs nothing (a wheel made here, no network)', { skip }, (t) => {
    const [wheels, cache] = [tmp(), tmp()];
    const wheel = join(wheels, 'tiny_demo-1.0-py3-none-any.whl');
    const make = 'import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1], "w")\nd = "tiny_demo-1.0.dist-info/"\nz.writestr("tiny_demo.py", "VALUE = 7\\n")\nz.writestr(d + "METADATA", "Metadata-Version: 2.1\\nName: tiny-demo\\nVersion: 1.0\\n")\nz.writestr(d + "WHEEL", "Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n")\nz.writestr(d + "RECORD", "")\nz.close()\n';
    assert.equal(runPython(found, ['-c', make, wheel]).status, 0);
    const good = `tiny-demo==1.0 --hash=sha256:${createHash('sha256').update(readFileSync(wheel)).digest('hex')}\n`;
    const options = { cache, wheels };
    const first = installPackages(found, good, options);
    if (first.why) return t.skip(first.why);
    rmSync(first.dir, { recursive: true });
    assert.throws(() => installPackages(found, `tiny-demo==1.0 --hash=sha256:${HASH}\n`, options), /not installed[\s\S]*hash/i);
    assert.deepEqual(readdirSync(cache), [], 'nothing is left of a refused package');
    const { dir } = installPackages(found, good, options);
    assert.equal(runPython(found, ['-c', 'import tiny_demo; print(tiny_demo.VALUE)'], [dir]).stdout.trim(), '7');
    rmSync(wheel);
    assert.deepEqual(installPackages(found, good, options), { dir }, 'the second time nothing is installed');
  });
});

test('the Python files of the blocks pass the code rules of the Python starter (`ruff check .` of a project reads .teamwain/ too)', { skip }, (t) => {
  const starter = join(TEMPLATES, 'starter-app', 'python');
  const pinned = /^ruff==.*(?:\n {4}--hash=.*)+/m.exec(readFileSync(join(starter, 'requirements.txt'), 'utf8'))[0].replace(/\s*\\$/, '');
  const packages = installPackages(found, pinned);
  if (packages.why) return t.skip(packages.why);
  const paths = [FIXTURE, TEMPLATES].flatMap((dir) => readBlocks(dir).flatMap((b) => b.files.filter((f) => f.path.endsWith('.py')).map((f) => join(dir, 'blocks', b.id, f.path))));
  assert.ok(paths.length && paths.every((p) => existsSync(p)));
  const ruff = (...files) => runPython(found, ['-m', 'ruff', 'check', '--no-cache', '--config', join(starter, 'pyproject.toml'), ...files], [packages.dir]);
  const r = ruff(...paths);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const bad = join(tmp(), 'bad.py');
  writeFileSync(bad, 'import os\n');
  assert.equal(ruff(bad).status, 1, 'the check finds a mistake');
});
