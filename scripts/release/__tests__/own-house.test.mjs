// T88o (#1062): this repository checks itself the way it checks the projects of customers (#824): Dependabot, vulnerable libraries and code rules in CI.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { main as depsAudit } from '#core/security/deps-audit.mjs';
import { evaluateBaseline, acceptedWarningProblems, lockfileProblems } from '#core/security/semgrep-core.mjs';
import { applyExcludes, EXCLUDE_FILE } from '../publish-public.mjs';
import { SKIP_IN_SNAPSHOT } from './dev-repo.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));
const config = json('teamwain.config.json');
const lockDirs = () => execFileSync('git', ['ls-files', '--', ':(glob)**/package-lock.json'], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() }).trim().split('\n').map((f) => dirname(f)).sort();

describe('Dependabot and the audited folders', { skip: SKIP_IN_SNAPSHOT }, () => {
  test('every folder with a package-lock.json is audited and followed; weekly and grouped', () => {
    assert.deepEqual([...json(config.files.depsAudit).dirs].sort(), lockDirs());
    const { updates } = parse(read('.github/dependabot.yml'));
    const by = Object.fromEntries(updates.map((u) => [u['package-ecosystem'], u]));
    assert.deepEqual(by.npm.directories.map((d) => d.slice(1) || '.').sort(), lockDirs());
    for (const u of updates) { assert.equal(u.schedule.interval, 'weekly'); assert.ok(Object.values(u.groups).every((g) => g.patterns.includes('*'))); }
    assert.deepEqual(by['github-actions'].directories, ['/', '/actions/*']);
    assert.ok(by['github-actions'].ignore.some((i) => i['dependency-name'] === 'teamwain/teamwain*'), 'the @v0 marks of the release stay');
  });
});

test('a release leaves out the Dependabot file of this repository and keeps the one for customers (T88o2)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-house-'));
  const [own, customers] = ['.github/dependabot.yml', 'templates/dependabot.yml'];
  try {
    for (const p of [own, customers]) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), read(customers)); }
    assert.deepEqual(applyExcludes(dir, read(EXCLUDE_FILE)), [own]);
    assert.ok(existsSync(join(dir, customers)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CI runs both checks in the test job, without a switch that would soften them', () => {
  const { jobs } = parse(read('.github/workflows/ci.yml'));
  for (const cmd of ['node core/security/bin/deps-audit.mjs --fail-on-skip', 'node core/security/bin/semgrep-run.mjs --fail-on-skip']) {
    const step = jobs.test.steps.find((s) => s.run === cmd);
    assert.ok(step, cmd);
    assert.equal(step['continue-on-error'], undefined);
    assert.equal(step.if, undefined);
  }
});

test('the code rules are the ones customers get; the exceptions are well formed', () => {
  const data = json(config.files.semgrep);
  const own = data.configDir;
  for (const f of ['VERSION', 'requirements.txt', ...readdirSync(join(ROOT, 'templates/code-rules/rules')).map((n) => `rules/${n}`)]) assert.equal(read(`${own}/${f}`), read(`templates/code-rules/${f}`), f);
  assert.equal(readdirSync(join(ROOT, own, 'rules')).length, data.expectedRuleCount);
  assert.deepEqual(lockfileProblems(read(`${own}/requirements.txt`), read(`${own}/VERSION`).trim()), []);
  assert.deepEqual(evaluateBaseline(json(`${own}/baseline.json`), '2026-12-25').problems, []);
  assert.deepEqual(acceptedWarningProblems(json(`${own}/accepted-warnings.json`), '2026-12-25').problems, []);
});

test('a vulnerable library in a trial project stops the check, without it the check passes; an unreachable registry is not "clean"', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-house-'));
  try {
    const put = (p, v) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), JSON.stringify(v)); };
    put('teamwain.config.json', config);
    put(config.files.depsAudit, json(config.files.depsAudit));
    put('package.json', { dependencies: { lodash: '4.17.11' } });
    put('package-lock.json', { lockfileVersion: 3, packages: { '': { dependencies: { lodash: '4.17.11' } }, 'node_modules/lodash': { version: '4.17.11' } } });
    // The answer of `npm audit --json` for this lockfile (tests never use the network).
    const vulnerable = { vulnerabilities: { lodash: { name: 'lodash', severity: 'critical', via: [{ severity: 'critical', url: 'https://github.com/advisories/GHSA-jf85-cpcp-j695' }] } } };
    const run = async (answer, changedFiles) => { const lines = []; const add = (l) => lines.push(l); return { code: await depsAudit([`--root=${dir}`, '--fail-on-skip'], { out: add, err: add, warn: add, env: {}, audit: async () => ({ json: answer, err: '' }), git: () => ({ hasBase: true, ahead: true, changedFiles }) }), text: lines.join('\n') }; };
    const red = await run(vulnerable, ['package-lock.json']);
    assert.equal(red.code, 1);
    assert.match(red.text, /lodash \(critical\) GHSA-jf85-cpcp-j695/);
    assert.equal((await run({ vulnerabilities: {} }, ['package-lock.json'])).code, 0);
    assert.equal((await run({ error: { code: 'ENOTFOUND' } }, ['README.md'])).code, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
