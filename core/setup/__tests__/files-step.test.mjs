// The step "files" with a REAL git and a made-up GitHub (review of #1616): what is saved here but not on GitHub is sent or said, and the advice we give really works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filesStep } from '../steps/files.mjs';

const FILE = 'teamwain.config.json', DAY = '2026-12-10', BRANCH = `teamwain/setup-${DAY}`;
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete ENV[k];

function world({ def = 'main' } = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-files-'))), origin = join(top, 'acme', 'demo.git'), root = join(top, 'here'), prs = [], asked = [];
  const raw = (args, cwd = root) => spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8' });
  const git = (...args) => { const r = raw(args); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  mkdirSync(join(top, 'acme')); raw(['init', '--bare', '-q', '-b', def, origin], top); raw(['clone', '-q', origin, root], top);
  git('checkout', '-q', '-B', def); writeFileSync(join(root, 'README.md'), 'x'); git('add', '.'); git('commit', '-qm', 'first'); git('push', '-q', '-u', 'origin', def);
  const w = { root, prs, asked, git, raw, pushFails: false, write: (text, file = FILE) => writeFileSync(join(root, file), text), onGithub: (branch, file = FILE) => raw(['show', `${branch}:${file}`], origin).stdout };
  const exec = (cmd, args, opts = {}) => {
    if (cmd === 'git') return w.pushFails && args[0] === 'push' ? { status: 1, stdout: '', stderr: 'could not resolve host' } : raw(args);
    const [path, query] = args[3].split('?'), q = new URLSearchParams(query); assert.match(path, /\/pulls$/);
    if (args[2] === 'POST') { const b = JSON.parse(opts.input), pr = { html_url: `https://github.com/acme/demo/pull/${prs.length + 1}`, state: 'open', head: { ref: b.head, repo: { full_name: 'acme/demo' } }, base: b.base }; prs.unshift(pr); return { status: 0, stdout: JSON.stringify(pr), stderr: '' }; }
    return { status: 0, stdout: JSON.stringify(prs.filter((p) => (q.get('state') === 'all' || p.state === 'open') && (!q.has('head') || q.get('head') === `acme:${p.head.ref}`))), stderr: '' };
  };
  w.go = ({ date = DAY, yes = true } = {}) => filesStep.apply({ root, repo: 'acme/demo', date, files: [FILE], lang: 'en', config: { project: { defaultBranch: def } }, exec, confirm: async (text) => { asked.push(text); return yes; } });
  w.end = () => rmSync(top, { recursive: true, force: true });
  return w;
}
const within = async (options, work) => { const w = world(options); try { await work(w); } finally { w.end(); } };

for (const def of ['main', 'trunk']) test(`the first push failed, there is no PR yet: the next run sends what is saved, also the next day (${def})`, () => within({ def }, async (w) => {
  w.write('one'); w.pushFails = true;
  const first = await w.go(); assert.equal(first.status, 'failed'); assert.match(first.manual.join(), /saved in the branch teamwain\/setup-2026-12-10, but they are not on GitHub yet/);
  w.pushFails = false;
  assert.equal((await w.go({ date: '2026-12-11', yes: false })).status, 'skipped'); assert.equal(w.prs.length, 0);
  assert.equal((await w.go({ date: '2026-12-11' })).status, 'done');
  assert.deepEqual([w.prs.length, w.prs[0].head.ref, w.prs[0].base, w.onGithub(BRANCH)], [1, BRANCH, def, 'one']);
  assert.equal((await w.go()).status, 'nochange');
}));

test('the push into an open PR failed: the next run sends it, never "already open"; from the main branch it is said', () => within({}, async (w) => {
  w.write('one'); await w.go(); w.write('two'); w.pushFails = true;
  assert.equal((await w.go()).status, 'failed'); assert.equal(w.onGithub(BRANCH), 'one');
  w.git('switch', '-q', 'main'); const there = await w.go(); assert.equal(there.status, 'failed'); assert.match(there.lines.join(), /not in the open PR/);
  w.git('switch', '-q', BRANCH); w.pushFails = false;
  assert.equal((await w.go({ date: '2026-12-12' })).status, 'done', 'a PR of another day is found too');
  assert.deepEqual([w.onGithub(BRANCH), w.prs.length, (await w.go()).status], ['two', 1, 'nochange']);
}));

test('somebody else added to the branch: nothing is forced, and the advice brings both together', () => within({}, async (w) => {
  w.write('one'); await w.go();
  w.write('x', 'other.txt'); w.git('add', '.'); w.git('commit', '-qm', 'theirs'); w.git('push', '-q'); w.git('reset', '-q', '--hard', 'HEAD~1');
  w.write('two'); const r = await w.go(); assert.equal(r.status, 'failed');
  w.git(...'pull -q --rebase origin'.split(' '), BRANCH); assert.ok(r.manual.join().includes(`git pull --rebase origin ${BRANCH}`));
  assert.equal((await w.go()).status, 'done'); assert.deepEqual([w.onGithub(BRANCH), w.onGithub(BRANCH, 'other.txt')], ['two', 'x']);
}));

test('new answers on the main branch, where the files are not known to git: the advice goes through, as written', () => within({}, async (w) => {
  w.write('one'); await w.go(); w.git('switch', '-q', 'main'); w.write('two');
  const r = await w.go({ date: '2026-12-13' }); assert.equal(r.status, 'failed');
  assert.notEqual(w.raw(['switch', BRANCH]).status, 0, 'the older advice alone ends here');
  const steps = [...r.manual.join().matchAll(/`git ([^`]+)`/g)].map((m) => m[1].split(' ')); assert.deepEqual(steps.map((s) => s[0]), ['add', 'stash', 'fetch', 'switch', 'checkout', 'stash']); // round 2: the advice brings the answers along (before, the next run found the old ones)
  for (const s of steps) w.git(...s);
  assert.equal(readFileSync(join(w.root, FILE), 'utf8'), 'two'); assert.equal(w.git('show', 'stash@{0}:teamwain.config.json'), 'two', 'what was here is kept');
  assert.equal((await w.go()).status, 'done'); assert.deepEqual([w.onGithub(BRANCH), w.prs.length], ['two', 1]);
}));

test('commits of a person on the installation branch go along: the question says how many', () => within({}, async (w) => {
  w.write('one'); await w.go(); w.write('mine', 'mine.txt'); w.git('add', '.'); w.git('commit', '-qm', 'mine'); w.write('two'); w.asked.length = 0;
  assert.equal((await w.go({ yes: false })).status, 'skipped'); assert.match(w.asked[0], /also when they are your own: 1\./); assert.equal(w.onGithub(BRANCH, 'mine.txt'), '');
  assert.equal((await w.go()).status, 'done');
  w.write('three'); w.asked.length = 0; await w.go(); assert.match(w.asked[0], /new answers: 1\.[^]*your own: 0\./);
}));

test('a merged PR is never sent again; newer answers get a branch of their own', () => within({}, async (w) => {
  w.write('one'); await w.go(); w.prs[0].state = 'closed';
  w.git('switch', '-q', 'main'); w.git('merge', '-q', '--squash', BRANCH); w.git('commit', '-qm', 'merged'); w.write('later'); w.git('commit', '-qam', 'changed since'); w.git('push', '-q');
  w.git('switch', '-q', BRANCH); assert.equal((await w.go()).status, 'nochange'); assert.equal((await w.go({ date: '2026-12-11' })).status, 'nochange'); assert.equal(w.prs.length, 1);
  w.git('switch', '-q', 'main'); w.write('two'); assert.equal((await w.go({ date: '2026-12-11' })).status, 'done'); assert.deepEqual([w.prs.length, w.prs[0].head.ref], [2, 'teamwain/setup-2026-12-11']);
}));

test('a PR of somebody else (a fork, another branch) is not the installation', () => within({}, async (w) => {
  w.prs.push({ html_url: 'u1', state: 'open', head: { ref: BRANCH, repo: { full_name: 'stranger/demo' } } }, { html_url: 'u2', state: 'open', head: { ref: 'feature/x', repo: { full_name: 'acme/demo' } } });
  w.write('one'); assert.equal((await w.go()).status, 'done'); assert.equal(w.prs.length, 3);
}));
