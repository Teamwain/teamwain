// T94k (#966): the rules of today in the data of Teamwain: never milder than today, and what we do not understand makes everything risk B.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { levelOf } from '#core/approval/require.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { classifyRisk } from '#core/risk/risk.mjs';
import { inspectProject } from '../inspect.mjs';
import { EVERYTHING, approversOf, ownerGlobs } from '../owners.mjs';
import { WITH_RULES, rulesOf } from '../rules.mjs';

const blank = (name) => JSON.parse(readFileSync(join(TEMPLATES_DIR, 'starter', `${name}.json`), 'utf8'));
const projectOf = (files) => {
  const text = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' || v === undefined ? v : JSON.stringify(v)]));
  const base = { files: Object.keys(text), read: (path) => text[path] };
  return { ...base, report: inspectProject({ ...base, complete: true, size: (path) => text[path]?.length }) };
};
const made = (files) => { const p = projectOf(files); const rules = rulesOf(p); const risk = WITH_RULES.risk(blank('risk'), rules); return { rules, risk, level: (path) => classifyRisk([path], risk, { readFile: p.read }).level }; };
const RISK = { schemaVersion: 1, $comment: 'x', b: { paths: ['firestore.rules', 'money/**'], accounts: [{ name: 'robot' }], contentScope: ['src/**'], contentPatterns: ['onCall'], testWeakening: { mode: 'enforce' } } };

test('sensitive paths, accounts and content rules of today hold, next to the blank ones', () => {
  const { rules, risk, level } = made({ 'deploy/risk.json': RISK, 'src/api.js': 'onCall()', 'src/b.js': 'x' });
  assert.deepEqual([rules.used, rules.unread], [['deploy/risk.json'], []]);
  for (const path of ['firestore.rules', 'money/a.js', 'src/api.js', '.github/x.yml', 'teamwain.config.json']) assert.equal(level(path), 'B', path);
  assert.equal(level('src/b.js'), 'A');
  assert.deepEqual([risk.b.accounts, risk.b.testWeakening], [[{ name: 'robot' }], { mode: 'enforce' }]);
  assert.equal(classifyRisk(['src/b.js'], risk, { functionsByAccount: { robot: ['f'] }, readFile: () => 'x' }).level, 'B');
});

test('what we do not understand makes every change risk B and is named', () => {
  const cases = {
    'broken JSON': { 'deploy/risk.json': '{' },
    'an unknown key': { 'deploy/risk.json': { ...RISK, c: {} } },
    'an unknown key inside': { 'deploy/risk.json': { ...RISK, b: { ...RISK.b, except: ['money/x.js'] } } },
    'a bad pattern': { 'deploy/risk.json': { ...RISK, b: { ...RISK.b, paths: ['../x'] } } },
    'an empty list': { 'deploy/risk.json': { ...RISK, b: { ...RISK.b, paths: [] } } },
    'an unreadable file': { 'deploy/risk.json': undefined },
    'a list instead of an object': { 'deploy/risk.json': '[]' },
    'other letters': { 'Deploy/Risk.json': 'no' },
    'rules of another tool': { '.mergify.yml': 'x' },
    'odd owners': { '.github/CODEOWNERS': '/a[bc]/ @ann\n' },
    'an unknown section of the steps': { 'deploy/approval-tiers.json': { A: {}, D: {} } },
    'a step in two sections': { 'deploy/approval-tiers.json': { A: { x: '' }, C: { x: '' } } },
    'an odd list of checks': { 'deploy/release-train.json': { redCheckWatch: 'test' } },
    'a project that merges by itself without a list we know': { '.github/workflows/merge.yml': 'on: push\njobs:\n  a:\n    steps:\n      - run: gh pr merge 1\n' },
  };
  for (const [what, files] of Object.entries(cases)) {
    const { rules, risk, level } = made(files);
    assert.deepEqual(rules.unread, Object.keys(files), what);
    assert.ok(risk.b.paths.includes(EVERYTHING), what);
    for (const path of ['README.md', 'src/deep/x.js', '.hidden']) assert.equal(level(path), 'B', `${what}: ${path}`);
  }
  assert.equal(made({ 'README.md': '' }).level('README.md'), 'A', 'a project without any rules is not blocked');
});

describe('CODEOWNERS', () => {
  test('a pattern covers at least the files GitHub gives it', () => {
    const covers = (pattern, path) => classifyRisk([path], { b: { paths: ownerGlobs(pattern), accounts: [] } }).level === 'B';
    for (const [pattern, path] of [['*', 'a/b.js'], ['*.js', 'a/b/c.js'], ['/build/logs/', 'build/logs/x/y'], ['docs/*', 'docs/a.md'], ['apps/', 'x/apps/y/z'], ['/apps', 'apps/a'], ['/apps', 'apps'], ['**/logs', 'a/logs/b'], ['Makefile', 'x/Makefile']]) assert.ok(covers(pattern, path), `${pattern} × ${path}`);
    assert.ok(!covers('/apps/', 'x/apps/y'));
    for (const odd of ['!a', 'a[b]', 'a\\ b', '../a']) assert.throws(() => ownerGlobs(odd), odd);
  });
  test('every line counts, also one a later line takes the owners from', () => {
    const { level, rules } = made({ CODEOWNERS: '# all\n/pay/ @ann # money\n/pay/free/\n', 'pay/free/a': '' });
    assert.deepEqual([rules.used, level('pay/free/a'), level('pay/x'), level('b.js')], [['CODEOWNERS'], 'B', 'B', 'A']);
  });
  test('who approves: only people who own all files, from the file GitHub uses', () => {
    const who = (files) => approversOf(projectOf(files))?.value;
    assert.deepEqual(who({ CODEOWNERS: '* @ann @bob\n/x @eve\n' }), ['ann', 'bob']);
    assert.deepEqual(who({ CODEOWNERS: '* @ann\n* @bob\n' }), ['bob'], 'the last line counts');
    assert.deepEqual(who({ CODEOWNERS: '* @ann\n', '.github/CODEOWNERS': '* @bob\n' }), ['bob']);
    for (const unsure of ['* @acme/team\n', '* a@b.c\n', '* @ann @acme/team\n', '/x @ann\n', '* @ann\n*\n', '* @ann\na[b] @eve\n', '* @_acme\n', '* ann\n']) assert.equal(who({ CODEOWNERS: unsure }), undefined, unsure);
    assert.deepEqual(who({ CODEOWNERS: '* @jana_acme\n' }), ['jana_acme'], 'an account a company runs'); assert.equal(who({ 'a.js': '' }), undefined);
  });
});

test('what deploys, keeps the data or is started by the automation is sensitive', () => {
  const { level } = made({
    'package.json': { scripts: { deploy: 'node tools/ship.mjs', start: 'node src/run.js' } }, 'firebase.json': '{}', 'supabase/migrations/1.sql': '',
    '.github/workflows/a.yml': 'on: push\njobs:\n  a:\n    steps:\n      - run: node scripts/ci/check.mjs && ./run.sh\n',
    'scripts/ci/check.mjs': '', 'scripts/ci/lib.mjs': '', 'run.sh': '', 'tools/ship.mjs': '', 'src/run.js': '', 'src/a.js': '',
  });
  for (const path of ['firebase.json', 'supabase/migrations/2.sql', 'scripts/ci/check.mjs', 'scripts/ci/lib.mjs', 'run.sh', 'tools/ship.mjs']) assert.equal(level(path), 'B', path);
  for (const path of ['src/run.js', 'src/a.js']) assert.equal(level(path), 'A', path);
});

describe('steps', () => {
  const tiers = (files) => WITH_RULES.approvalTiers(blank('approval-tiers'), rulesOf(projectOf(files)));
  test('the stricter of the two levels wins, in both directions', () => {
    const t = tiers({ 'deploy/approval-tiers.json': { _comment: 'x', A: { deploy: 'free', tidy: 'free' }, C: { 'merge-pr': 'me' } } });
    assert.deepEqual(['deploy', 'tidy', 'merge-pr', 'pricing'].map((s) => levelOf(s, t)), ['B', 'A', 'C', 'C']);
  });
  test('with rules we do not understand no step of ours goes without a person', () => {
    assert.equal(levelOf('merge-pr', tiers({ '.kodiak.toml': '' })), 'B');
    assert.equal(levelOf('merge-pr', tiers({ 'a.js': '' })), 'A');
  });
});
