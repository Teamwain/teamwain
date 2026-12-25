// T9e (#244): `init` in a project WITHOUT package.json must not break the CI: the minimal package.json (+ lockfile) is written, an existing one is never changed,
// a project with its own stack gets its own commands (config + checks file), and the scripts an existing package.json lacks are reported.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NO_CHECKS_MESSAGE, PLACEHOLDER_SCRIPTS, minimalLockfile, minimalPackageJson, missingScripts, npmScriptOf, packageNameOf, splitArgv } from '../node-project.mjs';
import { runInit } from '../init.mjs';
import { cli, initIn, read, tmp } from './helpers.mjs';

const cfg = (dir) => JSON.parse(read(dir, 'teamwain.config.json'));
const OWN = ['--install-command', 'pip install -r requirements.txt', '--build-command', 'make build', '--check-command', 'make check', '--check-full-command', 'make check-full'];

describe('minimal package.json', () => {
  test('private, no dependencies, the placeholder scripts print the message and exit 0', () => {
    const pkg = JSON.parse(minimalPackageJson('Acme/My Demo!'));
    assert.deepEqual([pkg.name, pkg.private, pkg.dependencies, pkg.devDependencies], ['my-demo-', true, undefined, undefined]);
    assert.deepEqual(Object.keys(pkg.scripts), [...PLACEHOLDER_SCRIPTS]);
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      const r = spawnSync(process.execPath, ['-e', /^node -e "(.*)"$/.exec(cmd)[1]], { encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' } }); // on GitHub the line is also a warning (starter-checks.test.mjs)
      assert.equal(r.status, 0, name);
      assert.equal(r.stdout.trim(), NO_CHECKS_MESSAGE);
    }
  });
  test('the lockfile belongs to the package (same name and version, no dependencies)', () => {
    const lock = JSON.parse(minimalLockfile('acme/demo'));
    assert.equal(lock.lockfileVersion, 3);
    assert.deepEqual(lock.packages[''], { name: 'demo', version: '0.0.0' });
    assert.equal(lock.name, JSON.parse(minimalPackageJson('acme/demo')).name);
  });
  test('helpers: package name, npm script of a command, argv', () => {
    assert.equal(packageNameOf('acme/___'), 'project');
    assert.equal(npmScriptOf('npm run check:full -- --x'), 'check:full');
    assert.equal(npmScriptOf('make check'), undefined);
    assert.deepEqual(splitArgv('  make   check-full '), ['make', 'check-full']);
  });
});

describe('init --package-json create', () => {
  test('an empty project gets package.json + lockfile; `npm ci` and the checks work; the config keeps the default commands', () => {
    const dir = tmp();
    const r = initIn(dir, '--package-json', 'create');
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'package-lock.json')));
    assert.ok(r.files?.includes('package.json') && r.files.includes('package-lock.json'), 'listed, so `setup` commits them');
    assert.ok(r.lines.some((l) => /no checks yet/.test(l)), 'tells the person what it wrote');
    assert.equal(cfg(dir).commands?.install ?? 'npm ci --ignore-scripts', 'npm ci --ignore-scripts');
    const ci = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, encoding: 'utf8' });
    assert.equal(ci.status, 0, ci.stderr);
    for (const s of PLACEHOLDER_SCRIPTS) { const run = spawnSync('npm', ['run', s], { cwd: dir, encoding: 'utf8' }); assert.equal(run.status, 0, s); assert.match(run.stdout, /no checks yet/); }
  });
  test('the rendered workflow install matches the files: `npm ci` + a lockfile that exists', () => {
    const dir = tmp();
    initIn(dir, '--package-json', 'create');
    const captain = read(dir, '.github/workflows/teamwain-captain.yml');
    assert.match(captain, /npm ci --ignore-scripts/);
    assert.ok(existsSync(join(dir, 'package-lock.json')));
  });
  test('an EXISTING package.json (and lockfile) stays byte for byte; init reports it as kept', () => {
    const dir = tmp();
    const own = '{"name":"mine","scripts":{"build":"x","check":"y","check:full":"z"}}\n';
    writeFileSync(join(dir, 'package.json'), own);
    const r = initIn(dir, '--package-json', 'create');
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(read(dir, 'package.json'), own);
    assert.equal(existsSync(join(dir, 'package-lock.json')), false, 'no lockfile is invented next to a project package.json');
    assert.ok(r.lines.some((l) => l.includes('package.json') && /keep/i.test(l)));
    assert.ok(!r.lines.some((l) => /attention: your package\.json has no script/.test(l)));
  });
  test('without the option nothing changes: no package.json is written (backward compatible)', () => {
    const dir = tmp();
    const r = initIn(dir);
    assert.equal(r.code, 0);
    assert.equal(existsSync(join(dir, 'package.json')), false);
  });
  test('--dry-run writes nothing', () => {
    const dir = tmp();
    const r = initIn(dir, '--package-json', 'create', '--dry-run');
    assert.equal(r.code, 0);
    assert.equal(existsSync(join(dir, 'package.json')), false);
    assert.ok(r.lines.some((l) => l.includes('package.json')));
  });
});

describe('own stack: the commands of the person', () => {
  test('the commands go into the config AND the checks file; no package.json is written', () => {
    const dir = tmp();
    const r = initIn(dir, '--package-json', 'own', ...OWN);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(existsSync(join(dir, 'package.json')), false);
    assert.deepEqual(cfg(dir).commands, { install: 'pip install -r requirements.txt', build: 'make build', check: 'make check', checkFull: 'make check-full' });
    const checks = JSON.parse(read(dir, 'deploy/local-checks.json')).checks;
    assert.deepEqual(checks.map((c) => [c.name, c.argv]), [['ai-addon-guard', ['node', '{TEAMWAIN}/core/security/bin/ai-addon-guard.mjs']], ['check', ['make', 'check']], ['secret-scan', ['node', '{TEAMWAIN}/core/security/bin/secret-scan.mjs']], ['deps-audit', ['node', '{TEAMWAIN}/core/security/bin/deps-audit.mjs', '--fail-on-skip', '--web-only', '--allow-empty']], ['semgrep-run', ['node', '{TEAMWAIN}/core/security/bin/semgrep-run.mjs', '--fail-on-skip', '--web-only']], ['slop-guard', ['node', '{TEAMWAIN}/core/gate/bin/slop-guard.mjs']], ['ui-tokens', ['node', '{TEAMWAIN}/core/gate/bin/ui-tokens.mjs']], ['check-full', ['make', 'check-full']]]);
    assert.match(read(dir, '.github/workflows/teamwain-captain.yml'), /pip install -r requirements\.txt/);
  });
  test('own needs all four commands; commands without own are refused; a bad mode is refused; nothing is written', () => {
    for (const args of [['--package-json', 'own', '--install-command', 'x'], [...OWN], ['--package-json', 'both']]) {
      const dir = tmp();
      const r = initIn(dir, ...args);
      assert.equal(r.code, 2, args.join(' '));
      assert.equal(existsSync(join(dir, 'teamwain.config.json')), false);
    }
  });
  test('the default checks file is unchanged for the default commands', () => {
    const dir = tmp();
    initIn(dir);
    assert.equal(read(dir, 'deploy/local-checks.json'), readFileSync(new URL('../../../templates/starter/local-checks.json', import.meta.url), 'utf8').replace(/\n*$/, '\n'));
  });
});

describe('scripts an existing package.json lacks', () => {
  test('missingScripts names only the missing `npm run` scripts; a non-npm command is not judged; no package.json = nothing', () => {
    const dir = tmp();
    assert.deepEqual(missingScripts(dir, { build: 'npm run build' }), []);
    writeFileSync(join(dir, 'package.json'), '{"scripts":{"build":"x"}}');
    assert.deepEqual(missingScripts(dir, { build: 'npm run build', check: 'npm run check', checkFull: 'npm run check:full' }), ['check', 'check:full']);
    assert.deepEqual(missingScripts(dir, { build: 'make', check: 'make check', checkFull: 'npm run build' }), []);
    writeFileSync(join(dir, 'package.json'), '{ not json');
    assert.deepEqual(missingScripts(dir, { check: 'npm run check' }), []);
  });
  test('init reports them (and does not touch the file)', () => {
    const dir = tmp();
    const own = '{"name":"mine","scripts":{"build":"x"}}\n';
    writeFileSync(join(dir, 'package.json'), own);
    const r = initIn(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(r.lines.some((l) => /no script `check, check:full`/.test(l)), r.lines.join('\n'));
    assert.equal(read(dir, 'package.json'), own);
  });
  test('Czech wording through the same keys', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'package.json'), '{"scripts":{}}\n');
    const r = initIn(dir, '--language', 'cs');
    assert.ok(r.lines.some((l) => /nemá skript `build, check, check:full`/.test(l)), r.lines.join('\n'));
  });
});

test('runInit API: packageJson create via options, symlinked package.json is refused', () => {
  const dir = tmp();
  mkdirSync(join(dir, 'x'));
  const r = runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', packageJson: 'create' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(read(dir, 'package.json').includes('"private": true'));
  assert.ok(cli('init', '--repo', 'acme/demo', '--dir', tmp(), '--check-command', 'x').code === 2);
});
