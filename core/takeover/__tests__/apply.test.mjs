// T94k (#966): `takeover apply` writes exactly the files of the plan, changes nothing that is here, switches nothing on, and the removal puts the project back to the last byte.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { parseManifest } from '#core/init/manifest.mjs';
import { runSync } from '#core/init/sync.mjs';
import { run } from '#bin/teamwain.mjs';
import { applyPlan, isExactRef, writeTakeover } from '../apply.mjs';
import { applyLines, failureLine } from '../apply-report.mjs';
import { planFolder } from '../plan-disk.mjs';
import { applyRemoval } from '../remove.mjs';
import { SAID, WEB, fresh, put, tree } from './apply-helpers.mjs';

const RISK = { schemaVersion: 1, b: { paths: ['firestore.rules', 'deploy/risk.json'], accounts: [] } };
/** Assembled at run time: the source of the test holds no key. */
const SECRET = ['sk', 'ant', 'q7Rz2Lm9Xc4Vb8Nd1Kf6Hj3T'].join('-');

const SHAPES = {
  'a simple web app': WEB,
  'an app with its own data files in the same folder': { ...WEB, 'deploy/risk.json': RISK, 'deploy/teamwain-risk.json': '{"mine":2}', 'deploy/work-queue.json': '{"mine":3}', 'firestore.rules': 'r', 'firebase.json': { firestore: { rules: 'firestore.rules' } } },
  'a monorepo with rules for AI and its own automation': {
    'package.json': { name: 'root', private: true, workspaces: ['panel'], scripts: { test: 'node --test' } }, 'package-lock.json': '{}', 'panel/package.json': { name: 'panel', dependencies: { react: '1' } },
    'CLAUDE.md': 'mine', '.claude/rules/brana-git.md': 'mine', '.claude/settings.json': '{}', '.github/dependabot.yml': 'mine', '.github/workflows/pr-tests.yml': 'on: push\n',
    '.github/workflows/merge.yml': 'on: push\njobs:\n  a:\n    steps:\n      - run: gh pr merge 1\n', '.github/CODEOWNERS': '* @ann\n',
  },
  'files without any known stack': { 'main.zig': '', 'docs/a.md': '' },
};

describe('for every shape of a project', () => {
  for (const [name, files] of Object.entries(SHAPES)) {
    test(`${name}: writes exactly the plan, changes nothing, and the removal returns the last byte`, () => {
      const d = fresh(files);
      mkdirSync(join(d, 'empty'));
      chmodSync(join(d, 'package.json' in files ? 'package.json' : 'main.zig'), 0o600);
      symlinkSync('empty', join(d, 'link'));
      const before = tree(d);
      const plan = planFolder(d, SAID);
      const r = applyPlan(d, { answers: SAID });
      assert.deepEqual(tree(d), before, 'planning writes nothing');
      writeTakeover(d, r.files);
      const after = tree(d);
      for (const [path, what] of Object.entries(before)) assert.equal(after[path], what, path);
      assert.deepEqual(Object.keys(after).filter((p) => !(p in before) && !after[p].endsWith(' folder')).sort(), plan.add.map((f) => f.path).sort());
      assert.equal(runSync({ dir: d, check: true }).code, 0, 'sync has nothing to add');
      assert.equal(runSync({ dir: d }).code, 0);
      assert.deepEqual(tree(d), after);
      assert.equal(applyRemoval(d).manifest, null);
      assert.deepEqual(tree(d), before);
      assert.equal(applyPlan(d, { answers: SAID }).refusal, undefined, 'it can be taken over again');
    });
  }
});

test('nothing is switched on: the settings load, no part is on, the takeover is in the manifest too, the only workflow only compares', () => {
  const d = fresh(WEB);
  writeTakeover(d, applyPlan(d, { answers: SAID }).files);
  const config = parseProjectConfig(JSON.parse(readFileSync(join(d, 'teamwain.config.json'), 'utf8')));
  assert.deepEqual([config.takeover, config.updates.autoMerge, config.adapters.deploy], [{ compare: 'on', parts: [] }, 'off', 'none']);
  assert.equal(parseManifest(readFileSync(join(d, '.teamwain/manifest.json'), 'utf8')).takenOver, true);
  assert.deepEqual(readdirSync(join(d, '.github/workflows')), ['takeover-compare.yml']);
  assert.deepEqual(applyPlan(d, { answers: SAID }).refusal, { code: 'installed' });
});

test('a new version never replaces the rules with blank ones', () => {
  const d = fresh({ ...WEB, 'deploy/risk.json': RISK });
  writeTakeover(d, applyPlan(d, { answers: SAID }).files);
  const risk = readFileSync(join(d, 'deploy/teamwain-risk.json'), 'utf8');
  assert.equal(runSync({ dir: d, ref: 'v9.9.9' }).code, 0);
  assert.equal(readFileSync(join(d, 'deploy/teamwain-risk.json'), 'utf8'), risk);
});

describe('the pin', () => {
  test('only an exact version or a whole commit', () => {
    for (const ok of ['v1.2.3', 'a'.repeat(40)]) assert.ok(isExactRef(ok), ok);
    for (const bad of ['v1', 'main', 'v1.2', 'a'.repeat(39), 'A'.repeat(40), 'v1.2.3 ', '']) assert.ok(!isExactRef(bad), bad);
  });
  test('stands in the workflow and in the manifest, also as a commit', () => {
    const ref = '0123456789'.repeat(4);
    const { files } = applyPlan(fresh(WEB), { answers: SAID, ref });
    const text = (path) => files.find((f) => f.path === path).text;
    const pins = [...text('.github/workflows/takeover-compare.yml').matchAll(/uses: \S+@(\S+)/g)].map((m) => m[1]);
    assert.ok(pins.length && pins.every((p) => p === ref));
    assert.equal(JSON.parse(text('.teamwain/manifest.json')).ref, ref);
  });
});

describe('when it must not write', () => {
  test('unknown settings, a blocked name, a key in the files, an empty and an installed project', () => {
    const code = (files, answers = SAID, o = {}) => applyPlan(fresh(files), { answers, ...o }).refusal;
    assert.deepEqual(code({ 'index.html': '' }, {}).questions.map((q) => q.code), ['repo', 'defaultBranch', 'timezone', 'approver', 'commands']);
    assert.deepEqual(code({ ...WEB, deploy: 'x' }).blockers.map((b) => b.code), ['cannotPlan']);
    assert.deepEqual(code({ ...WEB, 'Deploy/a': 'x' }).blockers.map((b) => b.code), ['folderCase']);
    const leaked = { ...WEB, 'a.js': `const k = '${SECRET}';\n` };
    assert.deepEqual(code(leaked).blockers.map((b) => b.code), ['secrets']);
    assert.equal(code(leaked, SAID, { checkedSecrets: true }), undefined);
    assert.equal(code({ ...leaked, deploy: 'x' }, SAID, { checkedSecrets: true }).code, 'blocked', 'the option answers only the keys');
    assert.equal(code({}).code, 'empty');
  });
  test('a file that appeared meanwhile stays, and nothing is written', () => {
    const d = fresh(WEB);
    const { files } = applyPlan(d, { answers: SAID });
    put(d, files.at(-2).path, 'mine');
    const before = tree(d);
    assert.throws(() => writeTakeover(d, files), /already here/);
    assert.deepEqual(tree(d), before);
  });
  test('a failure in the middle takes the written files and folders back, an empty folder that was here stays', () => {
    const d = fresh(WEB);
    mkdirSync(join(d, 'deploy'));
    mkdirSync(join(d, '.claude'), { mode: 0o700 });
    const before = tree(d);
    const { files } = applyPlan(d, { answers: SAID });
    assert.throws(() => writeTakeover(d, [...files, { path: 'new/one', text: undefined }]), (e) => { assert.deepEqual(e.left, []); return true; });
    assert.deepEqual(tree(d), before);
  });
});

describe('4. taking back touches only what this run wrote', () => {
  /** Runs `act` right before the file number `at` is written (0 = the manifest). */
  const during = (d, at, act, more = []) => {
    const { files } = applyPlan(d, { answers: SAID });
    const order = [files.at(-1), ...files.slice(0, -1)];
    const { text } = order[at];
    const hooked = Object.defineProperty({ ...order[at] }, 'text', { get: () => { act(order.map((f) => f.path)); return text; } });
    let error;
    try { writeTakeover(d, [...order.map((f, i) => (i === at ? hooked : f)), ...more]); } catch (e) { error = e; }
    return { error, order: order.map((f) => f.path) };
  };
  test('a file somebody made meanwhile stays, with its folder; the rest is as before', () => {
    const d = fresh(WEB);
    const before = tree(d);
    const { error, order } = during(d, 2, (paths) => put(d, paths.at(-1), 'mine'));
    assert.equal(error.code, 'EEXIST');
    assert.deepEqual(error.left, []);
    assert.equal(readFileSync(join(d, order.at(-1)), 'utf8'), 'mine');
    const rest = Object.keys(tree(d)).filter((p) => !(p in before) && !order.at(-1).startsWith(p));
    assert.deepEqual(rest, []);
  });
  test('the file being written: the one of somebody else stays too', () => {
    const d = fresh(WEB);
    const { error, order } = during(d, 5, (paths) => { if (!existsSync(join(d, paths[5]))) put(d, paths[5], 'mine'); });
    assert.equal(error.code, 'EEXIST');
    assert.equal(readFileSync(join(d, order[5]), 'utf8'), 'mine');
  });
  test('a file of ours somebody changed meanwhile stays, is named, and the list of files stays with it', () => {
    const d = fresh(WEB);
    const { error, order } = during(d, 4, (paths) => put(d, paths[1], 'edited'), [{ path: 'new/one', text: undefined }]);
    assert.deepEqual(error.left, [order[1]]);
    assert.equal(readFileSync(join(d, order[1]), 'utf8'), 'edited');
    assert.ok(existsSync(join(d, order[0])) && !existsSync(join(d, order[2])) && !existsSync(join(d, 'new')));
    assert.deepEqual(applyRemoval(d).keep.map((k) => [k.path, k.why]), [[order[1], 'edited']]);
  });
});

describe('interrupted in the middle', () => {
  test('the list of files is written first, so the removal cleans up after any number of written files', () => {
    for (const n of [1, 2, 6]) {
      const d = fresh(WEB);
      const before = tree(d);
      const { files } = applyPlan(d, { answers: SAID });
      const order = [];
      writeTakeover(d, files.map((f) => Object.defineProperty({ ...f }, 'text', { get: () => { if (!order.includes(f.path)) order.push(f.path); return f.text; } })));
      assert.equal(order[0], '.teamwain/manifest.json');
      for (const path of order.slice(n)) unlinkSync(join(d, path)); // what a computer switched off after `n` files leaves
      assert.deepEqual(applyPlan(d, { answers: SAID }).refusal, { code: 'interrupted' });
      assert.equal(applyRemoval(d).manifest, null);
      for (const folder of ['.github', '.claude', 'deploy']) rmSync(join(d, folder), { recursive: true, force: true }); // the empty ones are only of this test
      assert.deepEqual(tree(d), before);
    }
  });
  test('empty folders that were here stay after the removal, with their rights, also after `sync`', () => {
    const d = fresh(WEB);
    mkdirSync(join(d, 'deploy'), { mode: 0o700 });
    mkdirSync(join(d, '.claude/rules'), { recursive: true });
    const before = tree(d);
    writeTakeover(d, applyPlan(d, { answers: SAID }).files);
    assert.equal(runSync({ dir: d, ref: 'v9.9.9' }).code, 0);
    applyRemoval(d);
    assert.deepEqual(tree(d), before);
  });
});

describe('what the person has to do', () => {
  test('own lists of sensitive paths name only our files missing in them', () => {
    const d = fresh({ ...WEB, 'deploy/risk.json': { schemaVersion: 1, b: { paths: ['deploy/*.json', '.github/**'], accounts: [] } } });
    const [{ path, files }] = applyPlan(d, { answers: SAID }).uncovered;
    assert.equal(path, 'deploy/risk.json');
    assert.deepEqual(files.filter((f) => /^(?:deploy|\.github)\//.test(f)), []);
    assert.ok(files.includes('teamwain.config.json') && files.includes('.teamwain/manifest.json'));
  });
  test('tests that list a folder we add to are named; others are not', () => {
    const lists = "const x = readdirSync('.github/workflows');\n";
    const d = fresh({ ...WEB, 'test/a.test.js': lists, 'test/b.test.js': "readdirSync(join(root, '.github', 'workflows'))\n", 'test/c.test.js': "readdirSync('src')\n", 'test/d.test.js': "read('.github/workflows/x.yml')\n", 'src/e.js': lists });
    assert.deepEqual(applyPlan(d, { answers: SAID }).tests, ['test/a.test.js', 'test/b.test.js']);
  });
  test('it is all said in every language, also the refusals', () => {
    resetMissing();
    const d = fresh({ ...WEB, 'deploy/risk.json': RISK, 'deploy/work-queue.json': '{}', '.mergify.yml': '', 'test/a.test.js': "readdirSync('.github/workflows')\n" });
    const r = applyPlan(d, { answers: SAID });
    for (const l of LANGUAGES) {
      const text = applyLines(r, l, { written: false }).join('\n');
      for (const path of [...r.files.map((f) => f.path), 'deploy/risk.json', '.mergify.yml', 'deploy/work-queue.json', 'test/a.test.js', r.ref]) assert.ok(text.includes(path), `${l}: ${path}`);
      assert.doesNotMatch(text, /\{\w+\}/);
      for (const bad of [applyPlan(fresh(WEB)), applyPlan(fresh({})), applyPlan(fresh({ ...WEB, deploy: 'x' }), { answers: SAID }), { refusal: { code: 'interrupted' } }, { refusal: { code: 'taken', paths: ['x'] } }]) assert.ok(applyLines(bad, l, { written: false }).length > 1);
      applyLines(r, l, { written: true });
      assert.ok(failureLine({ left: ['a/b'] }, l).includes('a/b') && failureLine({}, l) !== failureLine({ left: ['a/b'] }, l));
    }
    assert.deepEqual(missingKeys(), []);
  });
});

describe('the command', () => {
  const go = (d, ...args) => run(['takeover', 'apply', '--dir', d, '--language', 'en', ...args], { env: {} });
  const answers = () => join(fresh({ 'a.json': SAID }), 'a.json');
  test('shows first; only --yes writes', async () => {
    const d = fresh(WEB);
    const before = tree(d);
    const shown = await go(d, '--answers', answers());
    assert.equal(shown.code, 0);
    assert.match(shown.lines.join('\n'), /Nothing was written yet/);
    assert.deepEqual(tree(d), before);
    const done = await go(d, '--answers', answers(), '--yes');
    assert.equal(done.code, 0);
    assert.ok(existsSync(join(d, 'teamwain.config.json')));
    assert.doesNotMatch(done.lines.join('\n'), /Nothing was written/);
  });
  test('a refusal is 2 and writes nothing; a moving pin and options of other commands are refused', async () => {
    const d = fresh(WEB);
    const before = tree(d);
    assert.equal((await go(d, '--yes')).code, 2);
    for (const ref of ['v1', 'main']) assert.equal((await go(d, '--answers', answers(), '--yes', '--ref', ref)).code, 2);
    for (const args of [['plan', '--yes'], ['remove', '--checked-secrets'], ['plan', '--ref', 'v1.2.3'], ['apply', '--apply']]) assert.equal((await run(['takeover', ...args, '--dir', d], { env: {} })).code, 2, args.join(' '));
    assert.deepEqual(tree(d), before);
  });
});

test('after a removal that leaves an edited file the project is no longer a taken-over one', () => {
  const d = fresh(WEB);
  writeTakeover(d, applyPlan(d, { answers: SAID }).files);
  put(d, 'deploy/ruleset.json', '{"edited":true}');
  assert.equal(applyRemoval(d).manifest, 'left');
  assert.ok(!existsSync(join(d, 'teamwain.config.json')));
  assert.equal(parseManifest(readFileSync(join(d, '.teamwain/manifest.json'), 'utf8')).takenOver, false);
});
