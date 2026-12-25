// T88l (#893), review round 2: names that differ only in letter case, and what a person sees at the end of a real `local-checks` run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { classifyFailure } from '#core/human/errors.mjs';
import { LIST, approvedProject, git, lineFor, project, run, skill, stops } from './addon-helper.mjs';
import { put } from './gate-helper.mjs';

const REPO = join(import.meta.dirname, '..', '..', '..');
const STARTER = JSON.parse(readFileSync(join(REPO, 'templates/starter/local-checks.json'), 'utf8'));
const found = (path) => new RegExp(`"${path.replaceAll('.', '\\.')}" .*lands in the folder of an approved add-on`);

test('a file that gets into an approved add-on only on a disk without letter case stops the change; the add-on itself stays', () => {
  for (const path of ['tools/A/scripts/hello.sh', 'Tools/a/extra.sh', 'TOOLS/A/b/c.txt', 'tools/\uFF41/x.sh', 'tools/A', 'Tools']) {
    const dir = approvedProject('tools/a');
    put(dir, path, 'echo other\n');
    const { said } = stops(dir, found(path));
    assert.match(said, /1 finding\(s\) \(lookalike\)/, path);
    assert.match(said, /remove this file and keep the approved add-on/);
    assert.doesNotMatch(said, /--print/);
    assert.equal(classifyFailure(said), 'lookalikeAddon');
  }
  const beside = approvedProject('tools/a');
  put(beside, 'tools/AB/x.sh', 'x\n'); put(beside, 'Toolset/a/x.sh', 'x\n');
  assert.equal(run(beside).code, 0, run(beside).said);
});

test('a link and another repository under such a name stop the change with the same advice', () => {
  for (const at of ['tools/A', 'Tools', 'tools/A/scripts']) {
    const linked = approvedProject('tools/a');
    mkdirSync(dirname(join(linked, at)), { recursive: true });
    symlinkSync('../outside', join(linked, at));
    assert.match(stops(linked, found(at)).said, /\(lookalike\)/, at);
    const repo = approvedProject('tools/a');
    put(repo, `${at}/a.txt`, 'x\n');
    const sub = join(repo, at);
    git(sub, 'init', '-q'); git(sub, 'add', '-A'); git(sub, 'commit', '-qm', 'x');
    assert.match(stops(repo, found(at)).said, /\(lookalike\)/, at);
  }
});

test('two approved folders that differ only in letter case: one is reported, the advice never removes both', () => {
  const dir = project([], { ...skill('tools/a'), ...skill('tools/A') });
  put(dir, LIST, { schemaVersion: 1, addons: [lineFor(dir, 'tools/a'), lineFor(dir, 'tools/A')] });
  const { said } = stops(dir, found('tools/a/SKILL.md'));
  assert.doesNotMatch(said, /"tools\/A/);
  const nested = project([], { ...skill('tools/a'), ...skill('tools/A/b') });
  put(nested, LIST, { schemaVersion: 1, addons: [lineFor(nested, 'tools/a'), lineFor(nested, 'tools/A/b')] });
  stops(nested, found('tools/A/b/SKILL.md'));
});

test('next to an add-on nobody approved there is nothing to keep: only that add-on is reported', () => {
  assert.match(stops(project([], { ...skill('tools/a'), 'tools/A/x.sh': 'x\n' }), /"tools\/a"/).said, /1 finding\(s\) \(unapproved\)/);
});

/** The project checked by the real CLI chain a workflow uses: run-task -> local-checks -> ai-addon-guard. */
function localChecks(dir, names = ['ai-addon-guard']) {
  put(dir, 'deploy/local-checks.json', { ...STARTER, checks: STARTER.checks.filter((c) => names.includes(c.name)) });
  git(dir, 'add', '-A', '-f');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|GITHUB_|ACTIONS_|RUNNER_|TEAMWAIN_|NODE_TEST)/.test(k)));
  const r = spawnSync(process.execPath, [join(REPO, 'scripts/workflows/run-task.mjs'), 'local-checks', '--full'], { cwd: dir, encoding: 'utf8', env: { ...env, TEAMWAIN_PROJECT_ROOT: dir }, timeout: 120_000 });
  return { code: r.status, said: r.stdout + r.stderr };
}

test('with many findings the end of the log still chooses the message for a person, and the command is there once', () => {
  const many = (n) => Object.assign({}, ...Array.from({ length: n }, (_, i) => skill(`tools/x${i}`)));
  const plain = localChecks(project([], many(12)));
  assert.equal(plain.code, 1, plain.said);
  assert.equal(classifyFailure(plain.said), 'unapprovedAddon', plain.said);
  assert.deepEqual(plain.said.match(/--print='[^']*'/g), ["--print='<folder>'"]);
  const mixed = approvedProject('tools/a');
  put(mixed, 'tools/a/more.txt', 'x\n');
  for (const [path, text] of Object.entries(many(6))) put(mixed, path, text);
  const r = localChecks(mixed);
  assert.equal(r.code, 1, r.said);
  assert.equal(classifyFailure(r.said), 'changedAddon', r.said);
});

test('the add-on check runs before the code of the project, so that code cannot hide an add-on from it', () => {
  const names = STARTER.checks.map((c) => c.name);
  assert.equal(names[0], 'ai-addon-guard');
  const dir = project([], skill('tools/x'));
  put(dir, 'package.json', { name: 'demo', private: true, scripts: { check: 'git rm -r -q --cached tools && node -e "fs.rmSync(\'tools\', { recursive: true })"' } });
  const r = localChecks(dir, ['ai-addon-guard', 'check']);
  assert.equal(r.code, 1, r.said);
  assert.match(r.said, /✅ check /);
  assert.equal(classifyFailure(r.said), 'unapprovedAddon');
});
