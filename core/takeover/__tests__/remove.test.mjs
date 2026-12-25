// T94h1 (#921): `teamwain takeover remove`: after the installation and the removal the project is byte for byte what it was; what is not certainly ours stays and is named.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { runInit } from '#core/init/init.mjs';
import { MANIFEST_FILE, entryOf } from '#core/init/manifest.mjs';
import { runSync } from '#core/init/sync.mjs';
import { recordVisibility } from '#core/setup/visibility.mjs';
import { run } from '#bin/teamwain.mjs';
import { applyRemoval, removalPlan } from '../remove.mjs';
import { removeLines } from '../remove-report.mjs';
import { RULE, SAMPLES, SIMPLE, WORKFLOW, install, patchManifest, project, put, read, tree } from './remove-helpers.mjs';

const why = (p, path) => p.keep.find((k) => k.path === path)?.why;
const noMarks = (m) => { for (const e of Object.values(m.files)) delete e.wrote; delete m.extras; };
const installed = (files = SIMPLE, more) => { const d = project(files); install(d, more); return d; };

describe('installation and removal give the original project back', () => {
  for (const [name, files] of Object.entries(SAMPLES)) {
    test(`${name}: also after a \`sync\` with newer templates`, () => {
      for (const newer of [false, true]) {
        const d = project(files);
        const [before, folders] = [tree(d), readdirSync(d)];
        install(d, { chat: 'ano' });
        if (newer) {
          put(d, RULE, 'older template\n');
          patchManifest(d, (m) => { m.files[RULE] = entryOf('older template\n', true); });
          assert.equal(runSync({ dir: d, ref: 'v9.9.9' }).code, 0);
          assert.match(read(d, WORKFLOW), /@v9\.9\.9/);
        }
        const p = applyRemoval(d);
        assert.deepEqual(p.failed, []);
        assert.equal(p.manifest, null);
        assert.deepEqual(tree(d), before);
        assert.deepEqual(readdirSync(d), folders, 'no empty folder is left');
      }
    });
  }

  test('a file of the project identical to the template stays', () => {
    const files = { ...SIMPLE, [RULE]: read(installed(), RULE) };
    const d = project(files);
    const before = tree(d);
    install(d);
    const p = applyRemoval(d);
    assert.deepEqual([why(p, RULE), p.manifest], ['project', null], 'it was here before us: it does not hold the manifest');
    assert.deepEqual(tree(d), before);
  });

  test('`init` in an empty folder: only package.json and its lock stay', () => {
    const d = project();
    assert.equal(runInit({ dir: d, repo: 'acme/app', packageJson: 'create' }).code, 0);
    const p = applyRemoval(d);
    assert.deepEqual(Object.keys(tree(d)), ['package-lock.json', 'package.json']);
    assert.equal(why(p, 'package.json'), 'project');
  });

  test('the visibility `setup` records in the settings right after the installation is not an edit of a person', () => {
    const d = installed();
    assert.equal(recordVisibility(d, true), true);
    assert.ok(applyRemoval(d).remove.includes('teamwain.config.json'));
  });
});

describe('what is not certain stays', () => {
  test('an edited file and the manifest stay; once the person deals with it, a second run finishes', () => {
    const d = installed();
    put(d, RULE, `${read(d, RULE)}mine\n`);
    const p = applyRemoval(d);
    assert.equal(why(p, RULE), 'edited');
    assert.equal(p.manifest, 'left');
    assert.match(read(d, RULE), /mine/);
    assert.ok(existsSync(join(d, MANIFEST_FILE)));
    unlinkSync(join(d, RULE));
    assert.equal(applyRemoval(d).manifest, null);
    assert.deepEqual(tree(d), tree(project(SIMPLE)));
  });

  test('settings that were here before the installation stay and are named', () => {
    const d = installed({ ...SIMPLE, 'teamwain.config.json': read(installed(), 'teamwain.config.json') });
    assert.equal(why(applyRemoval(d), 'teamwain.config.json'), 'unknown');
    assert.ok(existsSync(join(d, 'teamwain.config.json')));
  });

  test('an older manifest without marks: nothing is deleted, every file is named', () => {
    const d = installed();
    patchManifest(d, noMarks);
    const before = tree(d);
    const p = applyRemoval(d);
    assert.deepEqual(tree(d), before);
    assert.deepEqual([p.remove, p.manifest], [[], 'unknown']);
    assert.deepEqual(p.keep.map((k) => k.path), Object.keys(before).filter((f) => !(f in SIMPLE) && f !== MANIFEST_FILE).sort());
  });

  test('a manifest an older version rewrote: the files that lost the mark stay', () => {
    const d = installed();
    patchManifest(d, (m) => { delete m.files[RULE].wrote; delete m.extras; });
    const p = applyRemoval(d);
    for (const path of [RULE, 'teamwain.config.json', 'teamwain.templates.json']) { assert.equal(why(p, path), 'unknown', path); assert.ok(existsSync(join(d, path)), path); }
    assert.ok(!existsSync(join(d, WORKFLOW)));
    assert.equal(p.manifest, 'unknown');
    assert.ok(existsSync(join(d, MANIFEST_FILE)));
  });

  test('a path out of the project, into .git, through a link, or with a folder in its place is never deleted', () => {
    const d = installed();
    const outside = project({ 'a.txt': 'x', 'rules/release-vlak.md': read(d, RULE), 'link.md': 'x' });
    put(d, '.git/config', 'x');
    mkdirSync(join(d, 'folder'));
    symlinkSync(join(outside, 'link.md'), join(d, 'link.md'));
    renameSync(join(d, '.claude/rules'), join(outside, 'moved'));
    symlinkSync(join(outside, 'rules'), join(d, '.claude/rules'));
    const bad = [`../${outside.split('/').pop()}/a.txt`, join(outside, 'a.txt'), '.git/config', 'link.md', 'folder'];
    patchManifest(d, (m) => { for (const path of bad) m.files[path] = entryOf('x', true); });
    const before = tree(outside);
    const p = applyRemoval(d);
    assert.deepEqual(tree(outside), before);
    assert.equal(read(d, '.git/config'), 'x');
    for (const path of [...bad, RULE]) assert.equal(why(p, path), 'blocked', path);
    assert.equal(p.manifest, 'left');
  });
});

describe('the command', () => {
  const go = (d, ...args) => run(['takeover', 'remove', '--dir', d, ...args], { env: {} });

  test('without --apply it only shows, with it it deletes; the second run has nothing to do', async () => {
    const d = installed();
    const before = tree(d);
    const shown = await go(d, '--language', 'en');
    assert.equal(shown.code, 0);
    assert.deepEqual(tree(d), before);
    assert.match(shown.lines.join('\n'), /Will be deleted[\s\S]*teamwain\.config\.json[\s\S]*--apply/);
    assert.equal((await go(d, '--json')).code, 0);
    assert.deepEqual(tree(d), before);
    assert.equal((await go(d, '--apply')).code, 0);
    assert.deepEqual(tree(d), tree(project(SIMPLE)));
    assert.match((await go(d, '--apply', '--language', 'en')).lines.join('\n'), /Nothing was deleted/);
  });

  test('bad usage and a damaged manifest are an error, nothing is deleted', async () => {
    const d = installed();
    put(d, MANIFEST_FILE, '{');
    const before = tree(d);
    assert.equal((await go(d, '--apply')).code, 2);
    assert.equal((await go(d, '--answers', 'x')).code, 2);
    assert.equal((await run(['takeover', 'plan', '--apply', '--dir', d])).code, 2);
    assert.deepEqual(tree(d), before);
  });

  test('what git does not undo is named: labels, environments, secrets by name only, rules, what keeps running', () => {
    const d = installed(SIMPLE, { sessions: 'claude-routines', run: 'actions', dispatch: 'actions' });
    const SECRET = ['ghp', 'q7Rz2Lm9Xc4Vb8Nd1Kf6Hj3Tq7Rz2Lm9Xc4V'].join('_'); // a value typed in the place of a name
    const config = JSON.parse(read(d, 'teamwain.config.json'));
    config.workflows = { ...config.workflows, newFnApprovalEnvironment: SECRET };
    put(d, 'teamwain.config.json', JSON.stringify(config));
    const p = removalPlan(d);
    assert.ok(p.outside.labels.includes('prompt'), String(p.outside.labels));
    assert.ok(p.outside.secrets.includes('TEAMWAIN_DISPATCH_ENV') && !p.outside.secrets.includes('GITHUB_TOKEN'), String(p.outside.secrets));
    assert.ok(p.outside.environments.length && p.outside.rulesets.length);
    assert.equal(p.outside.ai, 'claude-routines');
    assert.ok(p.running.scheduled.includes(WORKFLOW));
    assert.ok(!JSON.stringify(p).includes(SECRET));
    for (const lang of LANGUAGES) {
      resetMissing();
      const text = [removeLines(p, lang), removeLines({ ...p, failed: ['x'] }, lang, { applied: true }), removeLines({ state: 'none' }, lang)].flat().join('\n');
      assert.deepEqual(missingKeys(), []);
      assert.match(text, /TEAMWAIN_DISPATCH_ENV/);
    }
  });

  test('damaged settings do not stop the removal', () => {
    const d = installed();
    put(d, 'teamwain.config.json', '{');
    rmSync(join(d, 'deploy/work-queue.json'));
    const p = applyRemoval(d);
    assert.equal(why(p, 'teamwain.config.json'), 'edited');
    assert.ok(p.remove.includes(RULE));
  });
});
