// T88e (#824): a new web project checks its libraries and its code, not only secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { initOptions, normalizeAnswers } from '#core/setup/answers.mjs';
import { adoptPlan } from '#core/setup/adopt.mjs';
import { main as semgrep } from '#core/security/semgrep.mjs';
import { evaluateAudit } from '#core/security/deps-audit-eval.mjs';
import { cli, initIn, read, tmp } from './helpers.mjs';
import { renderCodeRules, renderStarter, starterFilesSection } from '../starter.mjs';
import { TEMPLATES_DIR } from '../plan.mjs';
import { lockfileProblems } from '#core/security/semgrep-core.mjs';
import { ruleIds, readVersion } from '#core/security/semgrep-paths.mjs';
import { loadDepsAuditData, loadSemgrepData, scanTargets } from '#core/security/gate-data.mjs';
import { skippedByProfile } from '#core/security/web-only.mjs';
import { main as depsAudit } from '#core/security/deps-audit.mjs';

const NEW = ['deps-audit', 'semgrep-run'];
const render = (over = {}) => {
  const cfg = { schemaVersion: 1, project: { repo: 'a/b', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, runners: {}, adapters: {}, files: starterFilesSection(), ...over };
  return Object.fromEntries(renderStarter(cfg, { templatesDir: TEMPLATES_DIR }).map((f) => [f.template.split('/')[1], f.text]));
};
const names = (files) => JSON.parse(files['local-checks.json']).checks.map((c) => c.name);

test('both checks are security gates of every run, with --fail-on-skip and --web-only', () => {
  const files = render();
  for (const n of NEW) {
    const check = JSON.parse(files['local-checks.json']).checks.find((c) => c.name === n);
    assert.ok(check?.secGate && !check.fullOnly && check.argv.includes('--fail-on-skip') && check.argv.includes('--web-only'), n);
    assert.deepEqual(JSON.parse(files['gate-risk.json']).areas.checks[n], ['*'], n);
  }
});

test('T88l: the AI add-on check is a security gate of every new project (any profile) and its list is empty', () => {
  const files = render();
  const check = JSON.parse(files['local-checks.json']).checks.find((c) => c.name === 'ai-addon-guard');
  assert.ok(check?.secGate && !check.fullOnly && !check.argv.includes('--web-only'));
  assert.deepEqual(JSON.parse(files['gate-risk.json']).areas.checks['ai-addon-guard'], ['*']);
  assert.deepEqual(JSON.parse(files['approved-ai-addons.json']), { schemaVersion: 1, addons: [] });
});

test('T88l: sync of a project without the list adds no check, no list and no red', () => {
  const dir = tmp();
  writeFileSync(join(dir, 'note.txt'), 'x\n');
  mkdirSync(join(dir, '.claude/skills/old'), { recursive: true });
  writeFileSync(join(dir, '.claude/skills/old/SKILL.md'), 'was here before\n');
  assert.equal(initIn(dir).code, 0);
  const before = read(dir, 'deploy/local-checks.json');
  assert.ok(!before.includes('ai-addon-guard') && !read(dir, 'deploy/gate-risk.json').includes('ai-addon-guard'));
  const r = cli('sync', '--dir', dir);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(read(dir, 'deploy/local-checks.json'), before);
  assert.equal(existsSync(join(dir, 'deploy/approved-ai-addons.json')), false);
  assert.equal(JSON.parse(read(dir, 'teamwain.config.json')).files.approvedAiAddons, undefined);
  assert.equal(cli('sync', '--check', '--dir', dir).code, 0);
});

test('--web-only: a web project is checked, another profile is not', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  assert.equal(skippedByProfile(['--web-only'], dir), false);
  const file = join(dir, 'teamwain.config.json');
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  for (const [profile, skipped] of [['web-pwa', false], ['web-auth', false], ['python-data', true], ['flutter', true]]) {
    writeFileSync(file, JSON.stringify({ ...cfg, app: { profile } }));
    assert.equal(skippedByProfile(['--web-only'], dir), skipped, profile);
    assert.equal(skippedByProfile([], dir), false, profile);
  }
});

test('a config without the starter data files (installed before, or its own Semgrep) gets neither the checks nor the rules', () => {
  const files = starterFilesSection();
  delete files.depsAudit;
  files.semgrep = 'deploy/semgrep.json';
  const out = render({ files });
  for (const n of NEW) assert.ok(!names(out).includes(n));
  assert.deepEqual(renderCodeRules({ files }, { templatesDir: TEMPLATES_DIR }), []);
});

test('a new project has valid data, six rules and a hash-pinned lockfile', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  assert.deepEqual(loadDepsAuditData(dir).dirs, ['.']);
  const data = loadSemgrepData(dir);
  assert.equal(data.expectedRuleCount, ruleIds(dir).length);
  assert.deepEqual(ruleIds(dir).map((r) => r.file), ruleIds(dir).map((r) => `${r.id}.yml`));
  assert.deepEqual(lockfileProblems(read(dir, '.semgrep/requirements.txt'), readVersion(dir)), []);
  assert.deepEqual(scanTargets(dir, data), ['.']);
  assert.ok(data.scanExclude.includes('node_modules'));
  assert.equal(read(dir, '.semgrep/baseline.json').trim(), '[]');
});

test('dependabot: library security updates only, grouped', () => {
  const npm = readFileSync(join(TEMPLATES_DIR, 'dependabot.yml'), 'utf8');
  assert.match(npm, /package-ecosystem: npm\n.*\n {4}schedule:\n {6}interval: weekly\n {4}open-pull-requests-limit: 0\n {4}groups:\n {6}security:\n {8}applies-to: security-updates/);
});

test('the starter audit of a new project: clean passes, a vulnerable library and a dead registry stop it', async () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
  const vuln = { vulnerabilities: { bad: { name: 'bad', severity: 'high', via: [{ severity: 'high', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' }] } } };
  const run = (json, ...flags) => depsAudit([`--root=${dir}`, ...flags], { out: () => {}, err: () => {}, warn: () => {}, env: {}, audit: async () => ({ json, err: '' }), git: () => ({ hasBase: true, ahead: true, changedFiles: ['src/a.ts'] }) });
  assert.equal(await run({ vulnerabilities: {} }, '--fail-on-skip'), 0);
  assert.equal(await run(vuln, '--strict'), 1);
  assert.equal(await run(null, '--fail-on-skip'), 1);
  assert.equal(await run(null), 0, 'without the flag nothing changes for existing projects');
});

test('--allow-empty: a new project without libraries passes; libraries without a lockfile do not', async () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  const run = (...flags) => depsAudit([`--root=${dir}`, '--fail-on-skip', ...flags], { out: () => {}, err: () => {}, warn: () => {}, env: {}, audit: async () => assert.fail('nothing to audit'), git: () => ({ hasBase: false }) });
  rmSync(join(dir, 'package-lock.json'), { force: true });
  rmSync(join(dir, 'package.json'), { force: true });
  assert.equal(await run('--allow-empty'), 0);
  assert.equal(await run(), 2, 'without the flag nothing changes for existing projects');
  writeFileSync(join(dir, 'package.json'), '{"dependencies":{"left-pad":"1.0.0"}}');
  assert.equal(await run('--allow-empty'), 2);
});

test('an existing project (init or the adoption of setup) gets neither check nor the rules: no red run for old code', () => {
  for (const file of ['note.txt', 'pnpm-lock.yaml']) {
    const dir = tmp();
    writeFileSync(join(dir, file), 'x\n');
    assert.equal(initIn(dir).code, 0);
    const checks = JSON.parse(read(dir, 'deploy/local-checks.json')).checks.map((c) => c.name);
    for (const n of NEW) assert.ok(!checks.includes(n), `${file}: ${n}`);
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.equal(cfg.files.depsAudit, undefined);
    assert.equal(cfg.files.semgrep, undefined);
    assert.equal(existsSync(join(dir, '.semgrep')), false);
  }
  const dir = tmp();
  writeFileSync(join(dir, 'note.txt'), 'x\n');
  const plan = adoptPlan({ root: dir, a: normalizeAnswers({ repo: 'acme/demo' }, { ctx: {} }).answers ?? { repo: 'acme/demo' } });
  assert.ok(!plan.error, plan.error);
  assert.ok(plan.create.every((f) => !f.path.startsWith('.semgrep/') && !/depsAudit|semgrep-starter/.test(f.path)));
});

test('--allow-empty: pnpm or yarn in a new project is a loud warning, not a permanent red', async () => {
  for (const [lock, manager] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn']]) {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    rmSync(join(dir, 'package-lock.json'), { force: true });
    writeFileSync(join(dir, 'package.json'), '{"dependencies":{"left-pad":"1.0.0"}}');
    writeFileSync(join(dir, lock), '');
    const warned = [];
    const code = await depsAudit([`--root=${dir}`, '--fail-on-skip', '--allow-empty'], { out: () => {}, err: () => {}, warn: (m) => warned.push(m), env: {}, audit: async () => assert.fail('no npm lockfile'), onBase: () => false });
    assert.equal(code, 0, lock);
    assert.match(warned.join('\n'), new RegExp(`NEPROBĚHLA.*${manager}`));
  }
});

test('any error answer of the registry is "did not run", never a finding and never clean', () => {
  for (const code of ['E500', 'E429', 'ENOAUDIT', undefined]) {
    const ev = evaluateAudit('.', { statusCode: 500, error: { code, summary: 'boom' } }, [], '2026-12-22');
    assert.equal(ev.status, 'skipped', String(code));
    assert.deepEqual(ev.findings, []);
  }
});

test('a missing Semgrep on an own runner warns (starter data); a failed install on a hosted runner stays red', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const run = (env, ...flags) => {
    const said = [];
    const code = semgrep([`--root=${dir}`, '--fail-on-skip', '--use-tree', ...flags], { out: (m) => said.push(m), err: (m) => said.push(m), warn: (m) => said.push(m), env, gitCtx: () => ({ hasBase: true, ahead: true, changedFiles: [] }) });
    return { code, said: said.join('\n') };
  };
  for (const flag of ['--no-strict', '--strict']) {
    const own = run({ RUNNER_ENVIRONMENT: 'self-hosted' }, flag);
    assert.equal(own.code, 0, own.said);
    assert.match(own.said, /kontrola kódu neproběhla, protože/);
  }
  assert.equal(run({ RUNNER_ENVIRONMENT: 'self-hosted' }, '--self-test').code, 0);
  writeFileSync(join(dir, '.semgrep/requirements.txt'), 'semgrep==0\n');
  assert.notEqual(run({ RUNNER_ENVIRONMENT: 'github-hosted' }, '--no-strict').code, 0);
});

test('a change cannot switch the library audit off: npm lockfile of the default branch removed, unknown, or left stale', async () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  const git = (...a) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { cwd: dir }).status, 0, a.join(' '));
  const run = async () => {
    const said = [];
    const io = (m) => said.push(m);
    const code = await depsAudit([`--root=${dir}`, '--fail-on-skip', '--allow-empty'], { out: io, err: io, warn: io, env: {}, audit: async () => ({ json: { vulnerabilities: {} }, err: '' }) });
    return { code, said: said.join('\n') };
  };
  const put = (file, value) => writeFileSync(join(dir, file), typeof value === 'string' ? value : JSON.stringify(value));
  const dependencies = { lodash: '4.17.15' };
  put('package-lock.json', { lockfileVersion: 3, packages: { '': {} } });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');

  put('package.json', { dependencies }); put('yarn.lock', '');
  put('package-lock.json', { lockfileVersion: 3, packages: { '': {} } });
  const stale = await run();
  assert.equal(stale.code, 1); assert.match(stale.said, /nezná lodash/);
  put('package-lock.json', { lockfileVersion: 3, packages: { '': { dependencies: { lodash: '^4.17.21' } } } });
  assert.equal((await run()).code, 1, 'another version range');
  put('package-lock.json', { lockfileVersion: 3, packages: { '': { dependencies } } });
  assert.equal((await run()).code, 0);
  put('package-lock.json', { lockfileVersion: 1, dependencies: { lodash: {} } });
  assert.equal((await run()).code, 0, 'lockfile v1 has names only');

  rmSync(join(dir, 'package-lock.json'));
  const removed = await run();
  assert.equal(removed.code, 1); assert.match(removed.said, /větev main má package-lock\.json/);

  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal((await run()).code, 1, 'an unreadable default branch fails closed');

  git('add', '-A'); git('commit', '-qm', 'yarn on the default branch'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal((await run()).code, 0, 'npm lockfile never there: a warning only');
});

test('the rules folder waits for a person like deploy/*.json; a project without the starter rules gets no new line', () => {
  const lists = (files) => { const r = JSON.parse(files['release-train.json']).riskB; return [JSON.parse(files['risk.json']).b.paths, r.vetoPaths, r.tapPaths]; };
  for (const list of lists(render())) assert.ok(list.includes('.semgrep/**'));
  const files = starterFilesSection();
  delete files.semgrep;
  const old = render({ files });
  for (const list of lists(old)) assert.ok(!list.includes('.semgrep/**'));
  for (const f of ['risk.json', 'release-train.json']) assert.equal(old[f], render()[f].replaceAll(/ *"\.semgrep\/\*\*",\n/g, ''), f);
});

test('scanExclude: folder names only, no wildcards and nothing outside the project', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  const file = join(dir, 'deploy/semgrep-starter.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const bad of ['*', 'src/*', '../x', '/', '', '!a', 5]) {
    writeFileSync(file, JSON.stringify({ ...data, scanExclude: [bad] }));
    assert.throws(() => loadSemgrepData(dir), /scanExclude/, String(bad));
  }
});

test('the whole project is scanned: "." is the target, the exceptions and the rules folder are excluded', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  let args;
  semgrep([`--root=${dir}`, '--use-tree', '--no-strict'], { out: () => {}, err: () => {}, warn: () => {}, env: {}, gitCtx: () => ({ hasBase: true, ahead: true, changedFiles: [] }), acquire: () => ({ binary: 'x' }), runSemgrep: (_b, a) => { args = a; return { status: 0, stdout: '{"results":[],"errors":[],"paths":{"scanned":["a"]}}' }; } });
  assert.equal(args.at(-1), '.');
  for (const e of ['--exclude=/.semgrep', '--exclude=node_modules']) assert.ok(args.includes(e), e);
  assert.ok(!args.some((a) => /exclude=\/?(api|js|src|migrations)/.test(a)));
});
