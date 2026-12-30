// T88r (#1196): getting the files of an add-on. The projects are made here on the disk; nothing goes to the network.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { folderHash, readEntries } from '#core/security/ai-addon-guard.mjs';
import { inspectAddon } from '../inspect.mjs';
import { AddonError, parseLink, pickSkill, readFolder, readFromGitHub } from '../source.mjs';

const root = mkdtempSync(join(tmpdir(), 't88r-'));
process.env.TMPDIR = join(root, 'tmp'); mkdirSync(process.env.TMPDIR); // another program on this computer cannot change what is left here
after(() => rmSync(root, { recursive: true, force: true }));
const base = `file://${root}`;
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { env: cleanGitEnv(), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
const put = (dir, files) => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); } };
function project(name, files) {
  const dir = join(root, 'acme', name);
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'uploadpack.allowFilter', 'true');
  put(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'x');
  return dir;
}
const left = () => readdirSync(tmpdir()).filter((n) => n.startsWith('teamwain-addon-'));
const codeOf = (p) => p.then(() => 'read', (e) => (e instanceof AddonError ? e.code : `not an AddonError: ${e.message}`));

test('what a person pastes', () => {
  for (const [text, want] of [
    ['https://github.com/o/r', { repo: 'o/r' }], ['https://github.com/jana_acme/r', { repo: 'jana_acme/r' }], ['https://github.com/_acme/r', null], ['https://github.com/o/r.git', { repo: 'o/r' }], ['  https://www.github.com/o/r/?tab=readme#x ', { repo: 'o/r' }],
    ['https://github.com/o/r/tree/main/skills/a', { repo: 'o/r', rest: ['main', 'skills', 'a'] }], ['https://github.com/o/r/blob/v1/a%20b/SKILL.md', { repo: 'o/r', rest: ['v1', 'a b', 'SKILL.md'] }],
    ['https://skills.sh/o/r/pdf', { repo: 'o/r', skill: 'pdf' }], ['https://skills.sh/o/r', { repo: 'o/r' }], ['o/r', { repo: 'o/r' }], ['o/r@pdf', { repo: 'o/r', skill: 'pdf' }],
    ['npx skills add o/r --skill pdf', { repo: 'o/r', skill: 'pdf' }], ['npx -y skills add https://github.com/o/r -s pdf -g', { repo: 'o/r', skill: 'pdf' }], ['npx skills add o/r --skill=pdf', { repo: 'o/r', skill: 'pdf' }], ['/plugin marketplace add o/r', { repo: 'o/r' }],
    ['', null], ['hello', null], ['http://github.com/o/r', null], ['https://github.com.evil.example/o/r', null], ['https://evil.example/o/r', null], ['https://github.com@evil.example/o/r', null], ['https://github.com/o', null], ['--upload-pack=x/y', null], ['file:///etc/passwd', null], ['ext::sh -c x', null], ['https://github.com/o/r/tree/%E0%A4%A', null],
  ]) assert.deepEqual(parseLink(text), want, text);
});

test('which folder is meant', () => {
  const paths = ['README.md', 'skills/a/SKILL.md', 'skills/a/x.md', 'skills/b/skill.md', 'c/SKILL.md'];
  assert.equal(pickSkill(paths, { folder: 'skills/a' }), 'skills/a');
  assert.equal(pickSkill(paths, { folder: '', skill: 'B' }), 'skills/b');
  assert.equal(pickSkill(['SKILL.md', 'sub/SKILL.md'], { folder: '' }), '');
  assert.equal(pickSkill(['SKILL.md'], { folder: '', skill: 'any' }), '');
  const error = (want) => { try { pickSkill(paths, want); return null; } catch (e) { return [e.code, e.vars.folders]; } };
  assert.deepEqual(error({ folder: '' }), ['choose', ['c', 'skills/a', 'skills/b']]);
  assert.deepEqual(error({ folder: 'skills' }), ['choose', ['skills/a', 'skills/b']]);
  assert.deepEqual(error({ folder: '', skill: 'z' }), ['choose', ['c', 'skills/a', 'skills/b']]);
  assert.deepEqual(error({ folder: 'skill' }), ['noSkill', []], 'skill is no beginning of skills/');
});

test('a public project: the exact commit, only the asked folder, the same fingerprint as the guard, nothing left on the disk', async () => {
  const before = left();
  const dir = project('one', { 'README.md': 'x', 'skills/a/SKILL.md': '---\nname: a\n---\nHi\n', 'skills/a/run.sh': 'echo\r\n', 'skills/ab/SKILL.md': 'other' });
  chmodSync(join(dir, 'skills/a/run.sh'), 0o755);
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'y');
  const got = await readFromGitHub({ repo: 'acme/one', rest: ['main', 'skills', 'a', 'SKILL.md'] }, { base });
  const head = git(dir, 'rev-parse', 'HEAD');
  assert.deepEqual([got.commit, got.folder, got.others, got.source], [head, 'skills/a', 2, `https://github.com/acme/one/tree/${head}/skills/a`]);
  assert.deepEqual(got.entries.map((e) => [e.path, e.type, e.exec, e.bytes.toString()]), [['SKILL.md', 'file', false, '---\nname: a\n---\nHi\n'], ['run.sh', 'file', true, 'echo\r\n']]);
  const guard = readEntries(dir).filter((e) => e.path.startsWith('skills/a/')).map((e) => ({ path: e.path.slice('skills/a/'.length), exec: e.exec, content: got.entries.find((g) => `skills/a/${g.path}` === e.path).bytes }));
  assert.equal(folderHash(got.entries.map((e) => ({ path: e.path, exec: e.exec, content: e.bytes }))), folderHash(guard));
  assert.deepEqual(left(), before);
});

test('a branch with a slash, a tag, a commit', async () => {
  const dir = project('two', { 'a/SKILL.md': 'one' });
  const first = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'tag', 'v1'); git(dir, 'checkout', '-qb', 'feat/new/x'); put(dir, { 'a/SKILL.md': 'two' }); git(dir, 'commit', '-qam', 'z'); git(dir, 'checkout', '-q', 'main');
  const text = async (...rest) => (await readFromGitHub({ repo: 'acme/two', rest }, { base })).entries[0].bytes.toString();
  assert.equal(await text('feat', 'new', 'x', 'a'), 'two');
  assert.equal(await text('v1', 'a'), 'one');
  assert.equal(await text(first, 'a'), 'one');
});

test('nothing of the author comes to life: links, submodules, filters, big files', async () => {
  const dir = project('three', { 'SKILL.md': 'x', '.gitattributes': '* filter=evil\n', 'big.md': 'a'.repeat(1024 * 1024 + 10) });
  symlinkSync('/etc/hostname', join(dir, 'link'));
  git(dir, 'add', '-A'); git(dir, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},sub`); git(dir, 'commit', '-qm', 'y');
  const got = await readFromGitHub({ repo: 'acme/three' }, { base });
  const by = Object.fromEntries(got.entries.map((e) => [e.path, [e.type, e.bytes === null]]));
  assert.deepEqual(by, { '.gitattributes': ['file', false], 'SKILL.md': ['file', false], 'big.md': ['file', true], link: ['link', true], sub: ['submodule', true] });
  assert.deepEqual(inspectAddon(got.entries).findings.map((f) => f.kind), ['settings', 'link', 'link', 'unreadable']);
});

test('nothing there: a plain answer, and no temporary folder stays', async () => {
  const before = left();
  project('four', { 'README.md': 'x' });
  project('five', { 'a/SKILL.md': 'x', 'b/SKILL.md': 'x' });
  assert.deepEqual(await Promise.all([
    codeOf(readFromGitHub({ repo: 'acme/none' }, { base })), codeOf(readFromGitHub({ repo: 'acme/four', rest: ['nowhere', 'a'] }, { base })), codeOf(readFromGitHub({ repo: 'acme/four' }, { base })), codeOf(readFromGitHub({ repo: 'acme/five' }, { base })), codeOf(readFromGitHub({ repo: 'acme/four', rest: ['--upload-pack=touch x'] }, { base })),
  ]), ['notFound', 'notFound', 'noSkill', 'choose', 'notFound']);
  assert.deepEqual(left(), before);
});

test('git is started from a clean environment and may go out only by the one way', async () => {
  project('six', { 'SKILL.md': 'x' });
  const before = { ...process.env };
  Object.assign(process.env, { GIT_DIR: join(root, 'nowhere'), GIT_WORK_TREE: root, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'never' });
  try { assert.equal((await readFromGitHub({ repo: 'acme/six' }, { base })).entries.length, 1); } finally { for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; }
  put(root, { 'evil.sh': `touch ${join(root, 'pwned')}\n` });
  assert.equal(await codeOf(readFromGitHub({ repo: 'acme/six' }, { base: `ext::sh ${join(root, 'evil.sh')} ` })), 'notFound');
  assert.ok(!existsSync(join(root, 'pwned')), 'another protocol starts nothing');
  spawnSync('git', ['-c', 'protocol.ext.allow=always', 'ls-remote', `ext::sh ${join(root, 'evil.sh')} /acme/six`], { env: cleanGitEnv(), stdio: 'ignore' });
  assert.ok(existsSync(join(root, 'pwned')), 'the trap works: it is the lock that keeps it shut');
});

test('too many files: said, nothing is read; the folder of the add-on is written into the address safely', async () => {
  const dir = project('seven', Object.fromEntries([['big/SKILL.md', 'x'], ['a b#c/SKILL.md', 'x'], ...Array.from({ length: 5000 }, (_, i) => [`big/f${i}.md`, 'x'])]));
  assert.equal(await codeOf(readFromGitHub({ repo: 'acme/seven', rest: ['main', 'big'] }, { base })), 'tooBig');
  const { commit, source } = await readFromGitHub({ repo: 'acme/seven', rest: ['main', 'a b#c'] }, { base });
  assert.equal(source, `https://github.com/acme/seven/tree/${commit}/a%20b%23c`);
  assert.throws(() => readFolder(join(dir, 'big')), (e) => e.code === 'tooBig');
});

test('interrupted in the middle: git ends first with everything it started, then the temporary folder goes', { skip: process.platform === 'win32', timeout: 20_000 }, async (t) => {
  const before = left(), real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  put(root, { 'bin/git': `#!/bin/sh\ncase "$*" in *fetch*) (i=0; while :; do i=$((i+1)); mkdir -p "$2/objects/w$i" 2>/dev/null; echo x > "$2/objects/w$i/f" 2>/dev/null; done) & echo $! > "${join(root, 'writer')}"; wait;; *) exec ${real} "$@";; esac\n` });
  chmodSync(join(root, 'bin/git'), 0o755);
  const code = `import { readFromGitHub } from ${JSON.stringify(new URL('../source.mjs', import.meta.url).href)};
    readFromGitHub({ repo: 'acme/one', rest: ['main', 'a', 'b'] }).then(() => console.log('answered'), () => console.log('answered'));`;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    rmSync(join(root, 'writer'), { force: true });
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...cleanGitEnv(), PATH: `${join(root, 'bin')}:${process.env.PATH}` } });
    t.after(() => { child.kill('SIGKILL'); spawnSync('pkill', ['-KILL', '-f', join(root, 'bin/git')]); });
    let said = '';
    child.stdout.on('data', (d) => { said += d; });
    while (!existsSync(join(root, 'writer')) || !readFileSync(join(root, 'writer'), 'utf8').trim()) await wait(5);
    await wait(30);
    child.kill(signal);
    const [, by] = await once(child, 'exit');
    await wait(60); // a writer still alive would make the folder again
    assert.deepEqual([by, said, left()], [signal, '', before]);
  }
});

test('interrupted: the program waits until nobody holds the output of git any more', { skip: process.platform !== 'linux', timeout: 20_000 }, async (t) => {
  const bin = join(root, 'slow'), over = join(root, 'over');
  put(bin, { git: `#!/bin/sh\ncase "$*" in *fetch*) setsid sh -c 'echo x > "${join(root, 'started')}"; sleep 0.6; echo x > "${over}"' & wait;; *) exit 0;; esac\n` });
  chmodSync(join(bin, 'git'), 0o755);
  const code = `import { readFromGitHub } from ${JSON.stringify(new URL('../source.mjs', import.meta.url).href)}; readFromGitHub({ repo: 'acme/one' }).catch(() => {});`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore', env: { ...cleanGitEnv(), PATH: `${bin}:${process.env.PATH}` } });
  t.after(() => child.kill('SIGKILL'));
  while (!existsSync(join(root, 'started'))) await wait(5);
  child.kill('SIGTERM');
  await once(child, 'exit');
  assert.ok(existsSync(over));
});

test('a folder on the computer: read as it is, a link never followed', () => {
  const dir = join(root, 'local');
  put(dir, { 'x/SKILL.md': 'Hi', 'x/node_modules/a/i.js': '1', '.git/config': 'x' });
  symlinkSync('/etc', join(dir, 'x/etc'));
  const got = readFolder(dir);
  assert.deepEqual([got.folder, got.entries.map((e) => [e.path, e.type]).sort()], ['x', [['SKILL.md', 'file'], ['etc', 'link'], ['node_modules/a/i.js', 'file']]]);
  assert.equal(inspectAddon(got.entries).verdict, 'no');
  assert.ok(existsSync(join(dir, 'x/etc')));
});
