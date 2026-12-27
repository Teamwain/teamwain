// T94k (#966), review of PR #1021: approving after the takeover is never milder than today, whatever could not be carried over makes everything risk B and is named, and the report never says more than what is true.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { SAID, WEB, fresh, outcome, withoutOwner } from './apply-helpers.mjs';

const TIERS = 'deploy/approval-tiers.json';
const TRAIN = 'deploy/release-train.json';
const NOT_MILDER = /nothing (?:in them )?became milder/;
const everything = (o, what) => assert.equal(o.risk('src/deep/any.js'), 'B', what);

describe('1. a step the project does not name has the level the project gives it, not ours', () => {
  for (const [what, tiers, want] of [
    ['no section B: today it is B', { A: { tidy: 'x' }, C: { pricing: 'me' } }, 'B'],
    ['a section B without it: today it is refused', { A: { tidy: 'x' }, B: { deploy: 'x' } }, 'B'],
    ['an empty file', {}, 'B'],
    ['today owner only', { C: { 'merge-pr': 'me' } }, 'C'],
    ['today without a person', { A: { 'merge-pr': 'x' } }, 'A'],
  ]) test(`merge-pr, ${what}`, () => assert.equal(outcome({ [TIERS]: tiers }).level('merge-pr'), want));

  test('a stricter level of ours stays, a step of theirs keeps its own', () => {
    const { level } = outcome({ [TIERS]: { A: { deploy: 'x', pricing: 'x', tidy: 'x' } } });
    assert.deepEqual(['deploy', 'pricing', 'tidy', 'odd'].map(level), ['B', 'C', 'A', 'refused']);
  });
  test('a damaged section is a file we did not understand', () => {
    for (const bad of [{ B: 5 }, { B: [] }, { A: 'x' }]) { const o = outcome({ [TIERS]: bad }); assert.deepEqual([o.r.unread, o.level('merge-pr')], [[TIERS], 'B']); everything(o); }
  });
});

describe('2. who approves', () => {
  const actors = (text, answers = withoutOwner()) => { const o = outcome({ CODEOWNERS: text }, { answers }); return o.r.refusal ? o.r.refusal.questions.map((q) => q.code) : o.config.trust.actors; };
  test('only a line for all files names them: /* is the main folder only', () => {
    assert.deepEqual(actors('* @boss\n/* @intern\n'), ['boss']);
    assert.deepEqual(actors('** @boss\n/pay/ @intern\n*.js @intern\n'), ['boss']);
  });
  test('without such a line, without an owner in the last one, or with a later line that may cover everything, the person is asked', () => {
    for (const text of ['/* @intern\n', '* @boss\n*\n', '* @boss\n** @acme/team\n', '* @boss\n/** @intern\n', '* @boss\n**/* @intern\n', '* @boss\n*/ @intern\n', '* @boss\n/*/ @intern\n', '* @boss\n/**/* @intern\n']) assert.deepEqual(actors(text), ['approver'], JSON.stringify(text));
    assert.deepEqual(actors('/** @intern\n* @boss\n'), ['boss'], 'a later line for all files settles it');
  });
  test('the report says who and from where, also when the person said somebody else', () => {
    assert.match(outcome({ CODEOWNERS: '* @boss\n' }, { answers: withoutOwner() }).lines(), /who approves: boss \(from CODEOWNERS\)/);
    assert.match(outcome({ CODEOWNERS: '* @boss\n' }).lines(), /who approves: jo \(you told us, but CODEOWNERS says boss\)/);
    assert.match(outcome({}).lines(), /who approves: jo \(you told us\)/);
  });
  test('owners of single places are not carried over: they are named, the places stay sensitive, and nothing is promised', () => {
    const o = outcome({ CODEOWNERS: '* @boss\n/pay/ @eve\n/docs/ @boss\n/free/\n' }, { answers: withoutOwner() });
    assert.deepEqual(o.r.owners, [{ path: 'CODEOWNERS', patterns: ['/pay/'] }]);
    assert.match(o.lines(), /\/pay\//);
    assert.doesNotMatch(o.lines(), NOT_MILDER);
    const team = outcome({ CODEOWNERS: '\uFEFF/pay/ @ann\n* @acme/team\n' });
    assert.deepEqual([team.r.owners[0].patterns, team.risk('pay/a')], [['/pay/', '*'], 'B']);
  });
});

describe('3. the merging data', () => {
  test('a key we do not know = the file was not understood', () => {
    for (const data of [{ forbiddenPaths: ['pay/**'] }, { riskB: { approvers: ['x'] } }, { limits: { perDay: 1 } }, { docsOnly: { except: [] } }, { windows: { captainHourly: {} } }, { shared: { odd: 1 } }, { deploy: { odd: 1 } }, { riskB: { recenzent: { odd: 1 } } }, { toleranceMin: { odd: 1 } },
      { limits: { maxPerWindow: 'two' } }, { limits: { maxPerWindow: -1 } }, { limits: [] }, { riskB: null }, { docsOnly: { extensions: '.md' } }, { riskB: { tapPaths: ['../x'] } }, { riskB: { moneyWords: '(' } }, { windows: { captain: ['25:00'] } }, { timezone: 'Nowhere' }, { redCheckWatch: 'x' }]) {
      const o = outcome({ [TRAIN]: data });
      assert.deepEqual(o.r.unread, [TRAIN], JSON.stringify(data));
      everything(o, JSON.stringify(data));
      assert.equal(o.level('merge-pr'), 'B');
      assert.doesNotMatch(o.lines(), NOT_MILDER);
    }
  });
  test('of a key we know the stricter value holds', () => {
    const o = outcome({ [TRAIN]: {
      timezone: 'Asia/Tokyo', windows: { captain: ['09:00'], deploy: [] }, toleranceMin: { late: 5 }, labels: { ready: 'go' }, redCheckWatch: ['tests'],
      limits: { maxPerWindow: 1, maxSharedPerWindow: 5, windowBudgetMin: 0 }, docsOnly: { extensions: [], prefixes: ['docs/', 'src/'] }, shared: { titleTag: '[all]', prefixes: ['lib/'] },
      riskB: { mode: 'veto', requireTap: false, workflowVeto: true, tapPaths: ['pay/**'], vetoPaths: ['deploy/**', 'x/**'], trustRoots: ['ops/a.mjs'], trustClosure: ['ops/a.mjs', 'ops/b.mjs'], vetoMin: 60, moneyWords: 'price', recenzent: { maxFiles: 5, maxAgeDays: 90 } }, deploy: { includeCritical: false, hotfixMaxFunctions: 50 },
    } });
    const t = o.train();
    assert.deepEqual([o.r.unread, o.r.left], [[], []]);
    assert.deepEqual([t.timezone, t.windows, t.toleranceMin, t.labels.ready, t.labels.blocked, t.redCheckWatch], ['Asia/Tokyo', { captain: ['09:00'], deploy: [] }, { early: 2, late: 5, hourlyLate: 20 }, 'go', 'ship-blocked', ['tests']]);
    assert.deepEqual([t.limits, t.docsOnly, t.shared], [{ maxPerWindow: 1, maxSharedPerWindow: 1, windowBudgetMin: 0 }, { extensions: [], prefixes: ['docs/'], files: [] }, { titleTag: '[all]', basenames: [], prefixes: ['lib/'] }]);
    const { riskB } = t;
    assert.deepEqual([riskB.mode, riskB.workflowVeto, riskB.requireTap, riskB.vetoNight, riskB.vetoMin, riskB.moneyWords, riskB.vetoPaths, riskB.workflowTapFiles, riskB.trustRoots], [undefined, undefined, true, false, 60, 'price', ['deploy/**'], [], ['ops/a.mjs']]);
    assert.ok(riskB.tapPaths.includes('pay/**') && riskB.tapPaths.includes('.github/**'));
    assert.deepEqual([riskB.recenzent.maxFiles, riskB.recenzent.maxAgeDays], [5, 7]);
    assert.deepEqual([t.deploy.includeCritical, t.deploy.hotfixMaxFunctions], [false, 10]);
    assert.deepEqual(['pay/a.js', 'ops/b.mjs', 'src/a.js'].map(o.risk), ['B', 'B', 'A'], 'the places that always wait for a person are sensitive');
    assert.match(o.lines(), NOT_MILDER);
  });
  test('what we know and do not carry over is named and everything is risk B', () => {
    const o = outcome({ [TRAIN]: { deploy: { workflow: 'x.yml', mode: 'fast' }, names: { environment: 'prod' }, riskB: { recenzent: { publicKey: 'k' } } } });
    assert.deepEqual(o.r.left, [{ path: TRAIN, keys: ['deploy.workflow', 'names', 'riskB.recenzent.publicKey'] }]);
    everything(o);
    assert.equal(o.level('merge-pr'), 'B');
    assert.match(o.lines(), /deploy\/release-train\.json \(deploy\.workflow, names, riskB\.recenzent\.publicKey\)/);
    assert.doesNotMatch(o.lines(), NOT_MILDER);
  });
  test('own rules of the checks and of the main branch are not carried over either', () => {
    for (const path of ['deploy/gate-risk.json', 'deploy/ruleset.json']) {
      const o = outcome({ [path]: '{"mine":1}' });
      assert.deepEqual([o.r.left, o.r.blank], [[{ path, keys: [] }], []]);
      everything(o, path);
      assert.doesNotMatch(o.lines(), NOT_MILDER);
    }
  });
});

describe('3b. places in the merging data are read at least as wide as today', () => {
  for (const key of ['tapPaths', 'trustRoots', 'trustClosure']) test(key, () => {
    const o = outcome({ [TRAIN]: { riskB: { [key]: ['billing/', 'src/{pay,auth}/**', 'ops', 'lib/[ab].js'] } }, 'ops/x/y.sh': '' });
    assert.deepEqual(['billing/x.js', 'src/pay/x.js', 'ops/x/y.sh', 'lib/a.js', 'src/a.js'].map(o.risk), ['B', 'B', 'B', 'B', 'A']);
    const written = JSON.parse(o.r.files.find((f) => f.path === 'deploy/teamwain-release-train.json').text).riskB[key];
    assert.ok(written.includes('billing/**') && written.includes('ops/**') && written.every((p) => !/[{}[\]()|]|\/$/.test(p)), String(written));
    for (const odd of ['!x', 'src/{a,{b,c}}/**']) { const u = outcome({ [TRAIN]: { riskB: { [key]: ['y', odd] } } }); assert.deepEqual(u.r.unread, [TRAIN], odd); everything(u, odd); }
  });
});

describe('5. merging hidden in a script', () => {
  const flow = (run) => `on: push\njobs:\n  a:\n    steps:\n      - run: ${run}\n`;
  const AM = 'scripts/am.mjs';
  const M = '.github/workflows/m.yml';
  for (const [what, files, named] of [
    ['a script a workflow starts', { [M]: flow('node scripts/am.mjs'), [AM]: "const S = ['src/pay.js']; sh(`gh pr merge ${n}`);\n" }, [AM]],
    ['the arguments as a list', { [M]: flow('node scripts/am.mjs'), [AM]: "execFileSync('gh', ['pr', 'merge', n]);\n" }, [AM]],
    ['the interface of GitHub', { [M]: flow('node scripts/am.mjs'), [AM]: "api('PUT', '/repos/x/pulls/' + n + '/merge');\n" }, [AM]],
    ['Python', { 'tools/am.py': 'subprocess.run(["gh", "pr", "merge", n])\n' }, ['tools/am.py']],
    ['a script something else starts it from', { [M]: flow('node scripts/run.mjs'), 'scripts/run.mjs': "import './lib/am.mjs';\n", 'scripts/lib/am.mjs': 'octokit.rest.pulls.merge({});\n' }, ['scripts/lib/am.mjs']],
    ['a command of package.json', { 'package.json': { name: 'w', scripts: { am: 'gh pr merge --auto' } } }, ['package.json']],
    ['an action of the project', { '.github/actions/am/action.yml': 'runs:\n  steps:\n    - run: gh -R a/b pr merge 1\n' }, ['.github/actions/am/action.yml']],
    ['a script without an extension', { 'ops/am': '#!/bin/sh\ngh pr merge 1\n' }, ['ops/am']],
    ['an action of somebody else', { [M]: 'jobs:\n  a:\n    steps:\n      - uses: acme/dependabot-automerge@v1\n' }, [M]],
    ['a workflow of another repository', { [M]: 'jobs:\n  a:\n    uses: acme/shared/.github/workflows/merge.yml@v1\n' }, [M]],
    ['branches put together without a pull request', { [M]: flow('git merge origin/x && git push origin main') }, [M]],
    ['an approval by a command', { [M]: flow('gh pr review 1 --approve') }, [M]],
    ['an approval as a list', { 'ops/a.mjs': "run('gh', ['pr', 'review', n, '--body', 'ok', '--approve']);\n" }, ['ops/a.mjs']],
    ['a script in a folder of tests the workflow starts', { [M]: flow('node test/am.mjs'), 'test/am.mjs': 'gh pr merge 1\n' }, ['test/am.mjs']],
    ['git in another folder', { 'ops/a.sh': 'git -C repo merge origin/x\ngit -C repo push\n' }, ['ops/a.sh']],
    ['the interface for merging a branch', { 'ops/a.sh': 'gh api -X POST repos/a/b/merges -f base=main -f head=x\n' }, ['ops/a.sh']],
    ['code after a comment in the same line', { 'ops/a.mjs': '/* go */ sh("gh pr merge 1");\n' }, ['ops/a.mjs']],
    ['a list of sensitive paths the script does not read', { 'deploy/risk.json': { schemaVersion: 1, b: { paths: ['db/**'], accounts: [] } }, [M]: flow('node scripts/am.mjs'), [AM]: 'gh pr merge\n' }, [AM]],
  ]) test(what, () => { const o = outcome(files); assert.deepEqual(o.r.unread, named); everything(o); assert.doesNotMatch(o.lines(), NOT_MILDER); });

  test('reading or naming the list we carry over changes nothing: the script may have more rules next to it', () => {
    const list = { 'deploy/risk.json': { schemaVersion: 1, b: { paths: ['db/**'], accounts: [] } }, [M]: flow('node scripts/am.mjs') };
    const own = "const S = ['src/pay/**']; gh(['pr', 'merge']);\n";
    for (const [what, files] of [
      ['a comment that names it', { [AM]: `// does not read deploy/risk.json\n${own}` }], ['a text that names it', { [AM]: `console.log('see deploy/risk.json');\n${own}` }], ['it is read, next to an own list', { [AM]: `read('deploy/risk.json');\n${own}` }],
      ['another file reads it', { [AM]: `import './lib/risk.mjs';\n${own}`, 'scripts/lib/risk.mjs': "read('deploy/risk.json')\n" }], ['the workflow names it', { [M]: `on:\n  push:\n    paths: [deploy/risk.json]\n${flow('node scripts/am.mjs').split('\n').slice(1).join('\n')}`, [AM]: own }],
    ]) { const o = outcome({ ...list, ...files }); assert.deepEqual([o.r.unread, o.risk('src/pay/x.js')], [[AM], 'B'], what); }
  });
  test('a comment, a test and a text for people merge nothing', () => {
    const o = outcome({ [AM]: '// gh pr merge 1\n', 'test/am.test.mjs': 'gh pr merge 1\n', 'docs/a.md': 'gh pr merge 1\n', [M]: 'jobs:\n  a:\n    steps:\n      - uses: actions/upload-artifact/merge@v4\n' });
    assert.deepEqual([o.r.unread, o.risk('src/a.js')], [[], 'A']);
  });
  test('what cannot be read is not passed over: a workflow, a started script', () => {
    const o = outcome({ [M]: flow('node scripts/am.mjs && sh scripts/x.sh'), [AM]: '\0', '.github/workflows/n.yml': '\0', 'src/other.mjs': '\0' });
    assert.deepEqual(o.r.unread, ['.github/workflows/n.yml', AM]);
    everything(o);
    const d = fresh({ ...WEB, [M]: flow('node scripts/am.mjs; node ops/x.mjs'), 'else/a': '' });
    symlinkSync('else', join(d, 'ops'));
    symlinkSync('else', join(d, 'dist'));
    assert.deepEqual(outcome(d).r.unread, ['ops']);
  });
});

describe('6. a name that is taken', () => {
  test('without our comparison the report does not promise one, and says what is missing', () => {
    const o = outcome({ '.github/workflows/takeover-compare.yml': 'on: push\n', '.claude/rules/brana-git.md': 'mine' });
    assert.equal(o.config.takeover.compare, 'off');
    for (const written of [false, true]) {
      const text = o.lines('en', written);
      assert.doesNotMatch(text, /will only compare/);
      for (const path of ['.github/workflows/takeover-compare.yml', '.claude/rules/brana-git.md']) assert.match(text, new RegExp(`^- ${path.replaceAll('.', '\\.')}: .*stays`, 'm'));
    }
    assert.match(outcome({}).lines(), /will only compare/);
  });
  test('without a name Teamwain itself needs nothing is written', () => {
    for (const path of ['teamwain.templates.json', 'Teamwain.Config.json']) assert.deepEqual(outcome({ [path]: { schemaVersion: 1, vars: { teamwainDir: 'x' } } }).r.refusal, { code: 'taken', paths: [path] });
  });
});

describe('smaller ones', () => {
  test('rules in a link are named, everything is risk B, and nobody is taken from another file', () => {
    for (const path of ['CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS', '.mergify.yml', '.github/workflows/x.yml', 'Codeowners']) {
      const d = fresh({ ...WEB, '.github/workflows/a': '', 'docs/x': '' });
      symlinkSync('nowhere', join(d, path));
      const o = outcome(d);
      assert.deepEqual(o.r.unread, [path]);
      everything(o, path);
    }
    const d = fresh({ ...WEB, '.github/x': '', CODEOWNERS: '* @ann\n' });
    symlinkSync('../x', join(d, '.github/CODEOWNERS'));
    assert.deepEqual(outcome(d, { answers: withoutOwner() }).r.refusal.questions.map((q) => q.code), ['approver']);
  });
  test('files .gitignore hides are named', () => {
    const o = outcome({ '.gitignore': '# x\ndeploy/\n!deploy/risk.json\n/.claude\n.team*\n*.config.json\n!teamwain.config.json\n' });
    const hidden = o.r.files.map((f) => f.path).filter((p) => /^(?:deploy|\.claude|\.teamwain)\//.test(p)).sort();
    assert.deepEqual([...o.r.ignored].sort(), hidden);
    assert.match(o.lines(), /\.gitignore.*deploy\/risk\.json/);
    assert.deepEqual(outcome({ '.gitignore': 'dist\nsrc/deploy/\n/risk.json\n' }).r.ignored, []);
    assert.deepEqual(outcome({ 'deploy/.gitignore': 'r[a-j]s?.json\n' }).r.ignored, ['deploy/risk.json']);
    assert.ok(outcome({ '.git/info/exclude': '**/rules/*.md\n' }).r.ignored.every((p) => p.startsWith('.claude/rules/')));
  });
  test('patterns another tool reads in its own way cover at least the same files', () => {
    const o = outcome({ 'deploy/risk.json': { schemaVersion: 1, b: { paths: ['app/[a-c]/**', 'x/{one,two/three}/y', 'fns/', 'db'], accounts: [] } }, 'db/a.sql': '' });
    assert.deepEqual(['app/b/x', 'app/[a-c]/x', 'x/one/y', 'x/two/three/y', 'fns/a/b', 'db/a.sql', 'src/a.js'].map(o.risk), ['B', 'B', 'B', 'B', 'B', 'B', 'A']);
    for (const odd of ['!src/**', '@(a|b)/x', 'src/{pay,{auth,login}}/**', 'src/(pay|auth)/**', 'src/{pay/**', 'a|b']) assert.deepEqual(outcome({ 'deploy/risk.json': { schemaVersion: 1, b: { paths: ['x', odd], accounts: [] } } }).r.unread, ['deploy/risk.json'], odd);
  });
  test('the same person twice is one approver', () => {
    assert.deepEqual(outcome({ CODEOWNERS: '* @boss @Boss @ann\n' }, { answers: withoutOwner() }).r.approver.value, ['boss', 'ann']);
  });
  test('it says that merging is recognised only by reading', () => assert.match(outcome({}).lines(), /only by reading its files.*a person has to check it/));
  test('all of it is said in every language', () => {
    const o = outcome({ CODEOWNERS: '/pay/ @eve\n', [TRAIN]: { names: {} }, '.gitignore': 'deploy/\n', '.github/workflows/takeover-compare.yml': 'x', '.claude/rules/brana-git.md': 'x', 'CLAUDE.md': 'x' });
    resetMissing();
    for (const l of LANGUAGES) {
      for (const written of [false, true]) { const text = o.lines(l, written); assert.doesNotMatch(text, /\{\w+\}/); for (const x of ['/pay/', 'names', '.gitignore', 'takeover-compare.yml', 'CLAUDE.md', SAID.owner]) assert.ok(text.includes(x), `${l}: ${x}`); }
      assert.ok(outcome({}).lines(l));
    }
    assert.deepEqual(missingKeys(), []);
  });
});
