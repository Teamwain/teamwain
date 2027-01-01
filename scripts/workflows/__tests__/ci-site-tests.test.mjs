// T65g (#989): ci.yml tests the website before the merge - only when site/ or brand/ changed, and without a built site/dist (as deploy-site.yml does).
// The script of the step really runs here, in a small git repository with a fake npm.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { parse } from 'yaml';
import { WF_DIR, read } from './wf-helpers.mjs';

const { steps } = parse(read(join(WF_DIR, 'ci.yml'))).jobs.test;
const siteSteps = steps.filter((s) => /^cd site$/m.test(s.run ?? ''));
const step = siteSteps[0];
const ALL = ['ci --ignore-scripts', 'test', 'run build'];
const ZERO = '0'.repeat(40);

const root = mkdtempSync(join(tmpdir(), 'ci-site-'));
after(() => rmSync(root, { recursive: true, force: true }));
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "$*" >> "$NPM_LOG"\n[ "$*" != "$NPM_FAIL" ]\n');
chmodSync(join(bin, 'npm'), 0o755);

let n = 0;
function repo() {
  const dir = join(root, `r${++n}`);
  mkdirSync(dir);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (file) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), String(++n));
    git('add', '-A');
    git('commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  commit('site/a.txt');
  return { dir, git, commit };
}

function run(dir, base, fail = '') {
  const log = join(root, `log${++n}`);
  // The default shell of a `run:` step on a Linux runner: bash -e.
  const r = spawnSync('bash', ['-e', '-c', step.run], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: bin + delimiter + process.env.PATH, BASE: base, NPM_LOG: log, NPM_FAIL: fail } });
  return { status: r.status, out: r.stdout, npm: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
}

describe('ci.yml: the tests of the website', () => {
  test('one step of the job `test`, after the checkout with the whole history; it needs no secret and cannot be ignored', () => {
    assert.equal(siteSteps.length, 1);
    const checkout = steps.findIndex((s) => s.uses?.startsWith('actions/checkout@'));
    assert.ok(checkout >= 0 && checkout < steps.indexOf(step));
    assert.equal(steps[checkout].with['fetch-depth'], 0);
    assert.equal(step['continue-on-error'], undefined);
    assert.equal(step.if, undefined);
    assert.doesNotMatch(JSON.stringify(step), /secrets\./);
    assert.equal(step.env.BASE, "${{ github.event_name == 'pull_request' && 'HEAD^1' || github.event.before }}");
  });
  test('nothing builds the site before its tests', () => {
    const lines = step.run.split('\n').map((l) => l.trim());
    assert.ok(lines.indexOf('npm test') > lines.indexOf('npm ci --ignore-scripts'));
    assert.ok(lines.indexOf('npm run build') > lines.indexOf('npm test'));
    for (const s of steps.slice(0, steps.indexOf(step))) assert.doesNotMatch(s.run ?? '', /\bsite\b.*build|build.*\bsite\b/);
  });
  test('a PR that changes site/, brand/ or core/mail/ runs install, tests, build in this order; another PR runs nothing, also when main changed site/ meanwhile', () => {
    for (const [file, npm] of [['site/b.txt', ALL], ['brand/theme.css', ALL], ['core/mail/layout.mjs', ALL], ['core/site/x.mjs', []]]) {
      const { dir, git, commit } = repo();
      git('checkout', '-qb', 'pr');
      commit(file);
      git('checkout', '-q', 'main');
      commit('site/from-main.txt');
      git('merge', '-q', '--no-ff', '-m', 'merge ref', 'pr');
      const r = run(dir, 'HEAD^1');
      assert.equal(r.status, 0, file);
      assert.deepEqual(r.npm, npm, file);
      if (!npm.length) assert.match(r.out, /skipped/);
    }
  });
  test('a push is compared with the state before it (all its commits); an unknown state before runs the tests', () => {
    const { dir, commit } = repo();
    const before = commit('core/a.mjs');
    commit('site/b.txt');
    const last = commit('core/b.mjs');
    assert.deepEqual(run(dir, before).npm, ALL);
    assert.deepEqual(run(dir, last).npm, []);
    assert.deepEqual(run(dir, ZERO).npm, ALL);
  });
  test('a red install, test or build of the site fails the job and stops there', () => {
    const { dir } = repo();
    ALL.forEach((cmd, i) => {
      const r = run(dir, ZERO, cmd);
      assert.notEqual(r.status, 0, cmd);
      assert.deepEqual(r.npm, ALL.slice(0, i + 1));
    });
  });
});
