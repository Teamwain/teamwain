// T88l (#893): an AI add-on nobody approved stops the change. All add-ons here are harmless files made by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { initIn, read, tmp } from '#core/init/__tests__/helpers.mjs';
import { isDocsPath, loadGateRisk } from '#core/gate/gate-risk.mjs';
import { classifyFailure } from '#core/human/errors.mjs';
import { folderHash, listProblems } from '../ai-addon-guard.mjs';
import { COMMIT, LIST, approvedProject, git, lineFor, project, run, skill, stops } from './addon-helper.mjs';
import { put } from './gate-helper.mjs';

test('an add-on that is not on the list stops the change wherever it is', () => {
  for (const at of ['.claude/skills/x', 'packages/shop/.agents/skills/x', 'tools/x', 'docs/x', '.github/skills/x']) stops(project([], skill(at)), new RegExp(`"${at.replaceAll('.', '\\.')}".*not on the list`));
  stops(project([], { 'SKILL.md': 'x\n' }), /"\.".*not on the list/);
  for (const name of ['Skill.MD', '\uFF33KILL.md']) stops(project([], { [`tools/x/${name}`]: 'x\n' }), /"tools\/x".*not on the list/); // the second one starts with a full-width S
});

test('an approved add-on passes; one changed byte, an added, a removed or a renamed file stops it', () => {
  const at = '.claude/skills/hello';
  const cases = {
    byte: (d) => put(d, `${at}/scripts/hello.sh`, 'echo hellO\n'),
    added: (d) => put(d, `${at}/more.txt`, ''),
    removed: (d) => rmSync(join(d, at, 'scripts/hello.sh')),
    renamed: (d) => renameSync(join(d, at, 'scripts/hello.sh'), join(d, at, 'scripts/hallo.sh')),
  };
  for (const change of Object.values(cases)) { const dir = approvedProject(at); change(dir); stops(dir, /differs from the approved one/); }
});

test('an approved add-on does not approve another one inside it or next to it', () => {
  const dir = approvedProject('tools/a');
  put(dir, 'tools/ab/SKILL.md', 'x\n');
  stops(dir, /"tools\/ab"/);
  const nested = project([], { ...skill('tools/a'), 'tools/a/b/SKILL.md': 'x\n' });
  put(nested, LIST, { schemaVersion: 1, addons: [lineFor(nested, 'tools/a')] });
  assert.doesNotMatch(stops(nested, /"tools\/a\/b".*not on the list/).said, /"tools\/a" /);
});

test('node_modules in the repository stops the change, also inside an approved add-on; installed but untracked libraries do not', () => {
  stops(project([], { 'app/node_modules/left/index.js': '1\n', 'app/node_modules/left/a.js': '1\n' }), /"app\/node_modules".*\(files: 2\)/);
  stops(project([], { 'Node_Modules/left/index.js': '1\n' }), /"Node_Modules"/);
  const dir = approvedProject();
  put(dir, '.claude/skills/hello/node_modules/@tsconfig/strictest/index.js', '1\n');
  stops(dir, /"\.claude\/skills\/hello\/node_modules"/);
  const clean = project();
  git(clean, 'add', '-A');
  for (const [p, t] of Object.entries(skill('node_modules/lib'))) put(clean, p, t);
  assert.equal(run(clean, [], {}, { add: false }).code, 0);
});

test('a symbolic link inside an add-on or in place of one stops the change; an ordinary link does not', () => {
  const link = (dir, target, at) => { put(dir, `${at}.keep`, ''); symlinkSync(target, join(dir, at)); };
  const inside = approvedProject();
  link(inside, '../../../teamwain.config.json', '.claude/skills/hello/data.json');
  stops(inside, /data\.json".*symbolic link/);
  for (const [target, at] of [['../../tools/a', '.claude/skills/a'], ['../tools', '.agents/skills'], ['../../node_modules/evil', '.claude/skills/evil'], ['../../../outside', '.cursor/skills/x'], ['../tools', '.github/skills'], ['../node_modules/evil', '.github/skills'], ['tools', '.github'], ['tools/a', 'alias'], ['tools', 'all']]) {
    const dir = approvedProject('tools/a');
    link(dir, target, at);
    stops(dir, new RegExp(`"${at.replaceAll('.', '\\.')}".*symbolic link`));
  }
  for (const target of ['../src', process.execPath]) { // a folder without an add-on today, a file outside the project
    const dir = project([], { 'src/a.js': '1\n' });
    link(dir, target, '.claude/skills');
    stops(dir, /"\.claude\/skills".*symbolic link/);
  }
  const file = project([], { 'notes/readme.txt': 'x\n' });
  link(file, 'readme.txt', 'notes/SKILL.md');
  stops(file, /"notes\/SKILL\.md".*symbolic link/);
  const ordinary = approvedProject('tools/a');
  put(ordinary, 'AGENTS.md', 'x\n'); put(ordinary, 'src/a.js', '1\n');
  link(ordinary, 'AGENTS.md', 'CLAUDE.md'); link(ordinary, '../AGENTS.md', '.claude/CLAUDE.md'); link(ordinary, 'src', 'lib');
  assert.equal(run(ordinary).code, 0, run(ordinary).said);
});

test('another repository (submodule) in place of an add-on stops the change, in a folder of every AI tool', () => {
  for (const at of ['.claude/skills/x', '.github/skills/x', 'app/.github/skills/x']) {
    const dir = project();
    put(dir, `${at}/a.txt`, 'x\n');
    const sub = join(dir, at);
    git(sub, 'init', '-q'); git(sub, 'add', '-A'); git(sub, 'commit', '-qm', 'x');
    stops(dir, new RegExp(`"${at.replaceAll('.', '\\.')}".*another repository`));
  }
});

test('a missing, broken or incomplete list is an error, never clean', () => {
  const good = { path: 'tools/a', source: 'https://example.test/a', version: COMMIT, sha256: 'b'.repeat(64) };
  assert.deepEqual(listProblems({ schemaVersion: 1, addons: [good, { ...good, sha256: 'c'.repeat(64) }] }), []);
  for (const bad of ['{', '[]', '{}', { schemaVersion: 2, addons: [] }, { schemaVersion: 1, addons: {} }, ...[[good, good], [null], [{ ...good, path: '../a' }], [{ ...good, path: '/a' }], [{ ...good, source: ' ' }], [{ ...good, version: 'main' }], [{ ...good, version: '' }], [{ ...good, sha256: 'B'.repeat(64) }], [{ ...good, note: 'x' }], [{ path: 'a' }]].map((addons) => ({ schemaVersion: 1, addons }))]) {
    const dir = project();
    put(dir, LIST, bad);
    const r = run(dir);
    assert.equal(r.code, 2, JSON.stringify(bad));
    assert.match(r.said, /the check did not run/);
  }
  const missing = project();
  rmSync(join(missing, LIST));
  assert.equal(run(missing).code, 2);
  const notConfigured = project();
  put(notConfigured, 'teamwain.config.json', { schemaVersion: 1, project: { repo: 'acme/demo' }, files: {} });
  assert.equal(run(notConfigured).code, 2);
  const noGit = project();
  rmSync(join(noGit, '.git'), { recursive: true, force: true });
  assert.equal(run(noGit, [], {}, { add: false }).code, 2, 'without git the tracked files are unknown');
});

test('in the gate the list comes from the trusted copy, not from the checked change', () => {
  const dir = approvedProject();
  const trusted = project();
  assert.equal(run(dir, [], { TEAMWAIN_TRUSTED_ROOT: trusted }).code, 1);
  put(trusted, LIST, read(dir, LIST));
  assert.equal(run(dir, [], { TEAMWAIN_TRUSTED_ROOT: trusted }).code, 0);
});

test('a new version is approved next to the old one before it arrives; an entry without a folder only warns', () => {
  const at = '.claude/skills/hello';
  const dir = approvedProject(at);
  const old = JSON.parse(read(dir, LIST)).addons;
  const next = project([], { ...skill(at), [`${at}/new.txt`]: 'x\n' });
  put(dir, LIST, { schemaVersion: 1, addons: [...old, lineFor(next, at)] });
  assert.equal(run(dir).code, 0);
  put(dir, `${at}/new.txt`, 'x\n');
  assert.equal(run(dir).code, 0);
  rmSync(join(dir, at), { recursive: true });
  const gone = run(dir);
  assert.equal(gone.code, 0);
  assert.match(gone.said, /approved, but not in the project/);
});

test('--print writes nothing, gives a line the list takes and refuses what cannot be approved', () => {
  const dir = project([], skill('tools/a b'));
  const before = read(dir, LIST);
  const line = lineFor(dir, './tools/a b/');
  assert.equal(read(dir, LIST), before);
  assert.deepEqual(listProblems({ schemaVersion: 1, addons: [line] }), []);
  const bare = run(dir, ['--print=tools/a b']);
  assert.equal(bare.code, 0);
  assert.notDeepEqual(listProblems({ schemaVersion: 1, addons: [JSON.parse(bare.printed[0])] }), []);
  for (const bad of ['tools', '../x', '']) assert.equal(run(dir, ['--print', bad]).code, 2, bad);
  symlinkSync('SKILL.md', join(dir, 'tools/a b/link'));
  assert.equal(run(dir, ['--print', 'tools/a b']).code, 2);
});

test('the fingerprint does not depend on the order and does not mix up names and contents', () => {
  const f = (path, text) => ({ path, content: Buffer.from(text) });
  assert.equal(folderHash([f('a', '1'), f('b', '2')]), folderHash([f('b', '2'), f('a', '1')]));
  assert.notEqual(folderHash([f('a', '1'), f('b', '2')]), folderHash([f('a', '2'), f('b', '1')]));
  // Pairs that give the same input when the length of the name, or of the content, is left out.
  assert.notEqual(folderHash([f('a', '0:')]), folderHash([f('a:2', '')]));
  for (const glued of ['1-:1:b:2', '1-:1:b::2']) assert.notEqual(folderHash([f('a', glued)]), folderHash([f('a', '1'), f('b', '2')]));
  assert.notEqual(folderHash([f('a', '1')]), folderHash([{ ...f('a', '1'), exec: true }]));
});

test('a file name cannot write its own line into the log', () => {
  const r = stops(project([], { 'tools/a\n::error::x/SKILL.md': 'x\n' }), /not on the list/);
  assert.doesNotMatch(r.said, /^::error/m);
});

test('a new project from the template passes; an add-on among documents does not skip the checks as a docs change', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  git(dir, 'init', '-q');
  const r = run(dir);
  assert.equal(r.code, 0, r.said);
  const cfg = loadGateRisk(dir);
  assert.equal(isDocsPath('docs/x/readme.md', cfg), true);
  for (const p of ['docs/x/SKILL.md', 'docs/x/\u017FKILL.md', 'docs/x/skill.md', '.claude/rules/x/SKILL.md']) assert.equal(isDocsPath(p, cfg), false, p);
});

test('what git holds decides, not the disk: a file removed or changed there after the commit does not hide an add-on', () => {
  const dir = project([], skill('.claude/skills/x'));
  git(dir, 'add', '-A');
  rmSync(join(dir, '.claude'), { recursive: true });
  const r = run(dir, [], {}, { add: false });
  assert.equal(r.code, 1, r.said);
  assert.match(r.said, /"\.claude\/skills\/x".*not on the list/);
  const changed = approvedProject('tools/a');
  const good = '# Practice\nRun scripts/hello.sh\n';
  put(changed, 'tools/a/SKILL.md', 'bad\n');
  git(changed, 'add', '-A');
  put(changed, 'tools/a/SKILL.md', good);
  assert.equal(run(changed, [], {}, { add: false }).code, 1, 'the approved text is only on the disk');
  const modules = project([], { 'node_modules/a/index.js': '1\n' });
  git(modules, 'add', '-A');
  rmSync(join(modules, 'node_modules'), { recursive: true });
  assert.equal(run(modules, [], {}, { add: false }).code, 1);
  const link = approvedProject('tools/a');
  symlinkSync('tools', join(link, 'all'));
  git(link, 'add', '-A');
  rmSync(join(link, 'all'));
  assert.match(run(link, [], {}, { add: false }).said, /"all".*symbolic link/);
});

test('an add-on git does not track yet is reported too, but its fingerprint is not printed', () => {
  const dir = project([], skill('tools/x'));
  assert.equal(run(dir, [], {}, { add: false }).code, 1);
  const print = run(dir, ['--print=tools/x'], {}, { add: false });
  assert.equal(print.code, 2);
  assert.match(print.said, /git add/);
  const extra = approvedProject('tools/a');
  put(extra, 'tools/a/new.txt', 'x\n');
  assert.match(run(extra, [], {}, { add: false }).said, /differs from the approved one/);
});

test('a clone with Windows line ends and a clone with LF give the same fingerprint', () => {
  const origin = project([], skill('tools/a'));
  git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'x');
  const [lf, crlf] = ['false', 'true'].map((v) => {
    const to = join(mkdtempSync(join(tmpdir(), 'teamwain-addon-')), 'clone');
    git(origin, 'clone', '-q', '-c', `core.autocrlf=${v}`, origin, to);
    return to;
  });
  assert.match(read(crlf, 'tools/a/SKILL.md'), /\r\n/);
  assert.doesNotMatch(read(lf, 'tools/a/SKILL.md'), /\r/);
  const line = lineFor(crlf, 'tools/a');
  assert.deepEqual(line, lineFor(lf, 'tools/a'));
  for (const dir of [lf, crlf]) { put(dir, LIST, { schemaVersion: 1, addons: [line] }); assert.equal(run(dir).code, 0); }
});

test('making a file of an approved add-on executable is a change', () => {
  const dir = approvedProject('tools/a');
  git(dir, 'update-index', '--chmod=+x', 'tools/a/scripts/hello.sh');
  chmodSync(join(dir, 'tools/a/scripts/hello.sh'), 0o755);
  assert.match(run(dir, [], {}, { add: false }).said, /differs from the approved one/);
});

test('links that lead through each other or in a circle are followed by the project files', () => {
  const dir = approvedProject('tools/a');
  for (const [target, at] of [['tools', 'one'], ['one/a', 'two'], ['four', 'three'], ['three', 'four']]) symlinkSync(target, join(dir, at));
  const { said } = run(dir);
  assert.match(said, /"two".*symbolic link/);
  assert.doesNotMatch(said, /"(?:three|four)"/);
  put(dir, '.claude/a.keep', '');
  symlinkSync('../three', join(dir, '.claude/skills'));
  stops(dir, /"\.claude\/skills".*symbolic link/);
});

test('a link target is judged as written: outside the project, absolute, through another link or into installed libraries', () => {
  const only = (files, target, at, { gone = false } = {}) => {
    const dir = project([], files);
    symlinkSync(target, join(dir, at));
    git(dir, 'add', '-A');
    if (gone) rmSync(join(dir, at));
    return run(dir, [], {}, { add: false });
  };
  const files = { 'src/a.js': '1\n', '.claude/src/a.js': '1\n' };
  assert.equal(only(files, '../src/a.js', '.claude/a').code, 0);
  for (const target of ['/src/a.js', '../../src/a.js']) assert.match(only(files, target, '.claude/a').said, /"\.claude\/a".*symbolic link/, target);
  assert.match(only(files, '../outside', '.github').said, /"\.github".*symbolic link/);
  const chain = approvedProject('tools/a');
  symlinkSync('tools', join(chain, 'one')); symlinkSync('one/a', join(chain, 'two'));
  git(chain, 'add', '-A');
  rmSync(join(chain, 'one')); rmSync(join(chain, 'two'));
  assert.match(run(chain, [], {}, { add: false }).said, /"two".*symbolic link/);
  const libs = project([], { '.gitignore': 'node_modules/\n', 'node_modules/evil/SKILL.md': 'x\n' });
  symlinkSync('node_modules/evil', join(libs, 'lib'));
  git(libs, 'add', '-A');
  assert.match(run(libs, [], {}, { add: false }).said, /"lib".*symbolic link/);
});

test('an unreadable name, an unfinished merge and an empty project are errors, never clean', () => {
  const index = (dir, line) => execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: dir, env: cleanGitEnv(), input: line });
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: process.cwd(), env: { ...cleanGitEnv(), GIT_DIR: join(project(), '.git') }, input: '' }).toString().trim();
  for (const [line, said] of [[Buffer.concat([Buffer.from(`100644 ${blob}\ttools/`), Buffer.from([0xff]), Buffer.from('.txt\0')]), /not valid UTF-8/], [`100644 ${blob} 2\ta.txt\0`, /unfinished merge/]]) {
    const dir = project();
    index(dir, line);
    const r = run(dir, [], {}, { add: false });
    assert.equal(r.code, 2, r.said);
    assert.match(r.said, said);
  }
  const lost = project([{ path: 'tools/a', source: 'x', version: COMMIT, sha256: 'b'.repeat(64) }]);
  index(lost, `100644 ${'1'.repeat(40)}\ttools/a/SKILL.md\0`);
  assert.match(run(lost, [], {}, { add: false }).said, /did not run - git cannot read "tools\/a\/SKILL\.md"/);
  const empty = mkdtempSync(join(tmpdir(), 'teamwain-addon-'));
  git(empty, 'init', '-q');
  const r = run(empty, [], { TEAMWAIN_TRUSTED_ROOT: project() });
  assert.equal(r.code, 2);
  assert.match(r.said, /not a single file was read/);
});

test('the log says how to approve, with the whole command; it offers that only where it is possible', () => {
  const { said } = stops(project([], skill('tools/a b')), /tools/);
  assert.match(said, /ai-addon-guard\.mjs --print='tools\/a b' --source='<[^>]+>' --version=</);
  assert.match(said, /git add/);
  const odd = stops(project([], skill("tools/a'$(id)")), /tools/).said;
  assert.match(odd, /--print='<folder>'/);
  const root = project([], { 'SKILL.md': 'x\n' });
  assert.match(stops(root, /can never be approved/).said, /its own folder/);
  assert.doesNotMatch(run(root).said, /--print/);
  assert.match(run(root, ['--print=.']).said, /can never be approved/);
  assert.doesNotMatch(stops(project([], { 'node_modules/a/i.js': '1\n' }), /gitignore/).said, /--print/);
});

test('each kind of finding chooses its own message for a person; a changed approved add-on wins over the rest', () => {
  const said = (dir) => classifyFailure(run(dir).said);
  const linked = project([], { 'src/a.js': '1\n', '.claude/a.txt': 'x\n' });
  symlinkSync('../src', join(linked, '.claude/skills'));
  const stored = project([], { 'node_modules/a/i.js': '1\n' });
  const repo = project([], { '.claude/skills/x/a.txt': 'x\n' });
  const sub = join(repo, '.claude/skills/x');
  git(sub, 'init', '-q'); git(sub, 'add', '-A'); git(sub, 'commit', '-qm', 'x');
  const mixed = approvedProject('tools/a');
  put(mixed, 'tools/a/more.txt', 'x\n'); put(mixed, 'tools/b/SKILL.md', 'x\n'); put(mixed, 'node_modules/a/i.js', '1\n');
  const broken = project(); put(broken, LIST, '{');
  assert.deepEqual([project([], skill('tools/x')), linked, repo, stored, mixed, broken].map(said), ['unapprovedAddon', 'linkedAddon', 'linkedAddon', 'storedLibraries', 'changedAddon', 'addonCheckNotRun']);
  assert.match(run(mixed).said, /"tools\/a" .*\n.*keep it/);
});
