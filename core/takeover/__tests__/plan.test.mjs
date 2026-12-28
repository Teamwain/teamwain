// T94f1 (#920): the takeover plan over sample projects made in temporary folders. No network; one test runs the real command under Node's permission model.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { runInit } from '#core/init/init.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { listFiles } from '#core/template/adopt.mjs';
import { run } from '#bin/teamwain.mjs';
import { answersProblems, gitFacts, planFolder } from '../plan-disk.mjs';
import { planLines } from '../plan-report.mjs';
import { COMPARE_PATH, takeoverPlan } from '../plan.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const fresh = (files = {}) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't94f1-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), typeof data === 'string' ? data : JSON.stringify(data));
  }
  return d;
};
const codes = (list) => list.map((x) => x.code);
const added = (p) => p.add.map((f) => f.path);
const conflict = (p, path) => p.conflicts.find((c) => c.path === path);
const stateOf = (d) => listFiles(d).map((f) => [f, readFileSync(join(d, f), 'utf8'), statSync(join(d, f)).mtimeMs]);
/** Assembled at run time: the source of the test holds no key. */
const SECRET = ['sk', 'ant', 'q7Rz2Lm9Xc4Vb8Nd1Kf6Hj3T'].join('-');

const SIMPLE = { 'package.json': { name: 'w', dependencies: { react: '1' }, scripts: { build: 'vite build', lint: 'eslint', test: 'vitest' } }, 'package-lock.json': '{}', 'index.html': '', 'vercel.json': '{}' };
const DATABASE = {
  'package.json': { name: 's', dependencies: { '@supabase/supabase-js': '2' }, scripts: { build: 'b', check: 'c', test: 't' } }, 'pnpm-lock.yaml': '', 'supabase/migrations/1.sql': '',
  'deploy/risk.json': '{"mine":1}', 'deploy/teamwain-risk.json': '{"mine":2}', 'deploy/release-train.json': '{"mine":3}', '.claude/rules/brana-git.md': 'mine', '.github/dependabot.yml': 'mine',
};
const MONOREPO = {
  'package.json': { name: 'root', private: true, workspaces: ['panel'], scripts: { test: 'node --test' } }, 'package-lock.json': '{}', 'panel/package.json': { name: 'panel', dependencies: { react: '1' }, scripts: { build: 'vite build' } },
  'firebase.json': { hosting: {} }, 'CLAUDE.md': 'mine', 'AGENTS.md': 'mine', 'panel/CLAUDE.md': 'mine',
  '.github/workflows/pr-tests.yml': 'on: pull_request\njobs:\n  a:\n    steps:\n      - run: npm test\n', '.github/workflows/ship.yml': 'on: push\njobs:\n  a:\n    steps:\n      - run: npx firebase-tools@13 deploy\n',
};
const SAMPLES = { SIMPLE, DATABASE, MONOREPO };

describe('what holds for every project', () => {
  for (const [name, files] of Object.entries(SAMPLES)) {
    test(`${name}: no file of the project is planned to be replaced, and the planning writes nothing`, () => {
      const d = fresh(files);
      const before = stateOf(d);
      const p = planFolder(d);
      assert.deepEqual(stateOf(d), before);
      assert.ok(p.add.length > 10);
      for (const path of added(p)) assert.ok(!existsSync(join(d, path)), `${path} exists`);
      for (const c of p.conflicts) {
        assert.ok(existsSync(join(d, c.path)), c.path);
        assert.ok(p.stays.some((s) => s.path === c.path), `${c.path} stays`);
        for (const to of c.to) assert.ok(!existsSync(join(d, to)) && added(p).includes(to), to);
      }
      assert.equal(new Set(added(p)).size, p.add.length);
      assert.ok(p.add.every((f) => f.why));
    });

    test(`${name}: every part stays off, the only workflow added is the comparison`, () => {
      const p = planFolder(fresh(files), { repo: 'acme/app' });
      assert.deepEqual(p.config.updates, { autoMerge: 'off' });
      assert.deepEqual(p.config.adapters, { deploy: 'none', approve: 'none', notify: 'console' });
      for (const key of ['dispatch', 'ai', 'server', 'servers']) assert.equal(p.config[key], undefined, key);
      assert.deepEqual(added(p).filter((f) => f.startsWith('.github/')), [COMPARE_PATH]);
      assert.deepEqual(p.config.takeover, { compare: 'on', parts: [] });
      for (const off of ['teamwain-captain.yml', 'teamwain-window.yml', 'update-automerge.yml', 'hotfix.yml', 'pr-health.yml', 'setup-check.yml', 'master-health.yml']) assert.ok(p.later.includes(`.github/workflows/${off}`), off);
      for (const off of ['.claude/settings.json', '.claude/hooks/connector-guard.mjs']) assert.ok(p.later.includes(off), off);
    });
  }

  test('the comparison may only read', () => {
    const text = readFileSync(join(TEMPLATES_DIR, 'workflows', COMPARE_PATH.split('/').at(-1)), 'utf8');
    assert.doesNotMatch(text, /: write\b|write-all|pull_request_target/);
  });
});

describe('sample projects', () => {
  test('a simple web app: settings only from evidence, each with its source; the rest is a question', () => {
    const p = planFolder(fresh(SIMPLE));
    assert.equal(p.state, 'ready');
    assert.deepEqual(p.conflicts, []);
    assert.deepEqual(p.config.commands, { install: 'npm ci --ignore-scripts', build: 'npm run build', check: 'npm run lint', checkFull: 'npm run test' });
    assert.deepEqual(p.facts.map((f) => f.source), Array(4).fill('package.json'));
    assert.deepEqual(codes(p.questions), ['repo', 'defaultBranch', 'timezone', 'approver']);
    assert.deepEqual(p.config.project, { language: 'en' }, 'no repository, branch or zone is invented');
    assert.equal(p.config.trust, undefined);
    assert.deepEqual(p.stays, [{ path: 'vercel.json', why: 'deployment' }]);
    assert.ok(p.add.some((f) => f.path === 'CLAUDE.md' && f.why === 'instructions'), 'the project has none');
  });

  test('an app with a database: a taken data file gets a free name next to it, a taken rule is a question', () => {
    const p = planFolder(fresh(DATABASE));
    assert.deepEqual(conflict(p, 'deploy/risk.json'), { path: 'deploy/risk.json', way: 'beside', to: ['deploy/teamwain-2-risk.json'] });
    assert.equal(p.config.files.risk, 'deploy/teamwain-2-risk.json');
    assert.equal(p.config.files.releaseTrain, 'deploy/teamwain-release-train.json');
    assert.equal(p.config.files.workQueue, 'deploy/work-queue.json');
    assert.deepEqual(conflict(p, '.claude/rules/brana-git.md'), { path: '.claude/rules/brana-git.md', way: 'question', to: [] });
    assert.ok(p.stays.some((s) => s.path === '.github/dependabot.yml'));
    assert.equal(p.config.commands.install, 'pnpm install');
  });

  test('a monorepo with its own deployment and CLAUDE.md: everything stays, Teamwain connects through its own rules', () => {
    const p = planFolder(fresh(MONOREPO));
    for (const path of ['CLAUDE.md', 'AGENTS.md']) {
      assert.equal(conflict(p, path).way, 'attach');
      assert.ok(conflict(p, path).to.length && conflict(p, path).to.every((f) => f.startsWith('.claude/rules/')));
      assert.ok(!added(p).includes(path));
    }
    assert.equal(conflict(p, '.github/workflows/pr-tests.yml'), undefined, 'Teamwain adds no checks yet, so nothing collides');
    assert.equal(conflict(p, '.github/workflows/ship.yml'), undefined);
    const why = Object.fromEntries(p.stays.map((s) => [s.path, s.why]));
    assert.equal(why['.github/workflows/ship.yml'], 'workflow');
    assert.equal(why['firebase.json'], 'deployment');
    assert.equal(why['panel/CLAUDE.md'], 'ai');
    assert.ok(codes(p.blockers).includes('ownDeploy'));
    assert.deepEqual(p.config.commands, { install: 'npm ci --ignore-scripts', check: 'npm run test', checkFull: 'npm run test' }, 'the build belongs to a part, not to the main folder');
    assert.deepEqual(p.questions.find((q) => q.code === 'commands').items, ['build']);
  });

  test('a linked CLAUDE.md stays a link, its target is not read', () => {
    const d = fresh(SIMPLE);
    symlinkSync(join(fresh({ x: SECRET }), 'x'), join(d, 'CLAUDE.md'));
    const p = planFolder(d);
    assert.equal(conflict(p, 'CLAUDE.md').way, 'attach');
    assert.ok(!added(p).includes('CLAUDE.md'));
  });
});

describe('unknown is a question', () => {
  test('two package managers, no main part: no command is certain', () => {
    const two = planFolder(fresh({ ...SIMPLE, 'yarn.lock': '' }));
    assert.equal(two.config.commands.install, undefined);
    assert.deepEqual(two.questions.find((q) => q.code === 'commands').items, ['install']);
    const parts = planFolder(fresh({ 'a/package.json': { name: 'a', scripts: { build: 'b' } }, 'b/package.json': { name: 'b' } }));
    assert.deepEqual(parts.config.commands, {});
    assert.deepEqual(parts.questions.find((q) => q.code === 'commands').items, ['install', 'build', 'check', 'checkFull']);
  });

  test('a list that is not whole gives no command', () => {
    const report = { complete: false, kind: 'single', parts: [{ path: '.', commands: { install: 'npm ci' }, signals: ['package.json'] }], questions: [], blockers: [{ code: 'incomplete', level: 'stop', items: [] }], workflows: [], deployments: [], aiFiles: [] };
    const p = takeoverPlan({ report, adoption: { config: { exists: false }, vars: '{}', manifestExists: false, create: [], own: [], starterKept: [], same: [] }, occupant: () => undefined });
    assert.deepEqual(p.config.commands, {});
    assert.equal(p.blockers[0].level, 'stop');
  });

  test('repository and branch from git; the password in the address stays there', () => {
    const git = (url, head = 'ref: refs/remotes/origin/trunk\n') => fresh({ ...SIMPLE, '.git/config': `[remote "fork"]\n\turl = https://github.com/x/fork\n[remote "origin"]\n\turl = ${url}\n[branch "main"]\n`, '.git/refs/remotes/origin/HEAD': head });
    const d = git(`https://user:${SECRET}@github.com/acme/app.git`);
    const p = planFolder(d);
    assert.deepEqual([p.config.project.repo, p.config.project.defaultBranch], ['acme/app', 'trunk']);
    assert.deepEqual(codes(p.questions), ['timezone', 'approver']);
    assert.ok(!JSON.stringify(p).includes(SECRET));
    assert.deepEqual(gitFacts(git('git@github.com:acme/app.git')).repo, 'acme/app');
    for (const url of ['https://gitlab.com/acme/app', 'https://github.com.evil.test/acme/app', 'https://evil.test/?github.com/acme/app', '../app']) assert.equal(gitFacts(git(url)).repo, undefined, url);
    assert.equal(gitFacts(git('x', 'abc')).defaultBranch, undefined);
  });

  test('an answer fills the gap, wins over a guess and is named as an answer', () => {
    const p = planFolder(fresh(SIMPLE), { repo: 'acme/app', owner: 'jo', defaultBranch: 'main', timezone: 'Europe/Prague', language: 'cs', commands: { check: 'make check' } });
    assert.deepEqual(p.questions, []);
    assert.deepEqual(p.config.project, { repo: 'acme/app', defaultBranch: 'main', timezone: 'Europe/Prague', language: 'cs' });
    assert.deepEqual(p.config.trust, { actors: ['jo'] });
    assert.deepEqual(p.facts.filter((f) => f.key === 'commands.check'), [{ key: 'commands.check', value: 'make check', source: 'answer', found: 'npm run lint', foundIn: 'package.json' }]);
  });
});

describe('nothing to plan', () => {
  test('a project taken over already and an empty repository give an empty plan', () => {
    const d = fresh();
    assert.equal(runInit({ dir: d, repo: 'acme/app' }).code, 0);
    const empty = { add: [], stays: [], conflicts: [], later: [], facts: [], config: null, configComplete: false, configMissing: [], questions: [], blockers: [] };
    assert.deepEqual(planFolder(d), { version: 1, state: 'installed', ...empty });
    assert.deepEqual(planFolder(fresh({ 'README.md': '' })), { version: 1, state: 'empty', ...empty });
  });

  test('settings without the list of files are a conflict, never rewritten', () => {
    const p = planFolder(fresh({ ...SIMPLE, 'teamwain.config.json': { schemaVersion: 1, project: { repo: 'acme/app' } } }));
    assert.equal(conflict(p, 'teamwain.config.json').way, 'question');
    assert.ok(!added(p).includes('teamwain.config.json'));
    assert.equal(p.config, null);
  });

  test('a link in the way or a damaged file stops the plan; the text of the file does not get out', () => {
    const d = fresh(SIMPLE);
    symlinkSync(fresh({ 'settings.json': '{}' }), join(d, '.claude'));
    const linked = planFolder(d);
    assert.deepEqual([linked.add, linked.config], [[], null]);
    assert.deepEqual(linked.blockers[0].items, ['.claude'], 'the link itself, not a file below it');
    assert.deepEqual([linked.blockers[0].code, linked.blockers[0].level], ['cannotPlan', 'stop']);
    const broken = planFolder(fresh({ ...SIMPLE, 'teamwain.config.json': SECRET }));
    assert.equal(broken.blockers[0].code, 'cannotPlan');
    assert.ok(![JSON.stringify(broken), planLines(broken, 'en').join()].some((s) => s.includes(SECRET.slice(-8))));
  });
});

describe('the command', () => {
  test('writing and starting processes forbidden by Node: the plan is still made and the project stays as it was', () => {
    const d = fresh(MONOREPO);
    const before = stateOf(d);
    const r = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', join(import.meta.dirname, '../../../bin/teamwain.mjs'), 'takeover', 'plan', '--dir', d, '--json'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).state, 'ready');
    assert.deepEqual(stateOf(d), before);
  });

  test('every text exists in every language; every added file and every conflict is shown', () => {
    resetMissing();
    const linked = fresh(SIMPLE);
    symlinkSync(fresh(), join(linked, '.claude'));
    const said = { repo: 'a/b', owner: 'jo', timezone: 'UTC', defaultBranch: 'main', commands: { install: 'x', build: 'x', check: 'x', checkFull: 'x' } };
    const plans = [...Object.values(SAMPLES).map((s) => planFolder(fresh(s))), planFolder(linked), planFolder(fresh()), planFolder(fresh({ 'a.txt': '' })), planFolder(fresh(SIMPLE), said), takeoverPlan({ installed: true })];
    for (const l of LANGUAGES) for (const p of plans) {
      const text = planLines(p, l).join('\n');
      assert.doesNotMatch(text, /\{\w+\}|undefined/);
      for (const path of [...added(p), ...p.conflicts.map((c) => c.path)]) assert.ok(text.includes(path), path);
    }
    assert.deepEqual(missingKeys(), []);
  });

  test('a path cannot steer the terminal', () => {
    const text = planLines(planFolder(fresh({ ...SIMPLE, 'a\u001b[2J/CLAUDE.md': '' })), 'en').join('\n');
    assert.doesNotMatch(text, /\u001b/);
  });

  test('answers from a file, language, bad usage is 2', async () => {
    const d = fresh(SIMPLE);
    const file = join(fresh({ 'a.json': { timezone: 'Europe/Prague', language: 'cs' }, 'bad.json': { timezone: 'Mars' }, 'odd.json': 'no' }), 'a.json');
    const go = (...args) => run(['takeover', ...args, '--dir', d]);
    const ok = await go('plan', '--answers', file);
    assert.match(ok.lines[0], /Co by převzetí/);
    assert.match(ok.lines.join('\n'), /Europe\/Prague/);
    assert.match((await go('plan', '--language', 'de')).lines[0], /Übernahme/);
    for (const bad of [[], ['apply'], ['plan', 'x'], ['plan', '--language', 'xx'], ['plan', '--answers', join(dirname(file), 'bad.json')], ['plan', '--answers', join(dirname(file), 'odd.json')], ['plan', '--answers', 'missing.json']]) assert.equal((await go(...bad)).code, 2, bad.join(' '));
    assert.equal((await run(['takeover', 'plan', '--dir', join(d, 'missing')])).code, 2);
  });

  test('odd answers are refused', () => {
    assert.deepEqual(answersProblems({}), []);
    for (const bad of [null, [], { z: 1 }, { repo: 'x' }, { repo: 7 }, { owner: 'a b' }, { language: 'xx' }, { defaultBranch: '-f' }, { commands: 'x' }, { commands: { foo: 'x' } }, { commands: { check: '' } }, { commands: { check: 'a\nb' } }, { commands: { check: '${{ secrets.X }}' } }, { commands: { check: 'npm test \u202e# x' } }, { commands: { build: 'a\u200bb' } }]) assert.notDeepEqual(answersProblems(bad), [], JSON.stringify(bad));
  });
});
