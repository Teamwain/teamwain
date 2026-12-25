// T24a (#565, audit K1/K2): the public snapshot pins every self reference to the released full tag; verify-pin.mjs proves it (folder or published tags).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isMovingRef, pinText, pinTree, selfTexts, unpinText, unpinnedRefs } from '../pin.mjs';
import { verifyDir, verifyOnline, main } from '../verify-pin.mjs';
import { commandBlock, pushCommands, runChecks } from '../publish-public.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const tmp = () => mkdtempSync(join(tmpdir(), 'pin-test-'));
const put = (dir, rel, text) => { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const WF = [
  'jobs:',
  '  a:',
  '    uses: acme/teamwain/.github/workflows/teamwain-ship-one.yml@v0',
  '  b:',
  '    steps:',
  '      - uses: acme/teamwain/actions/setup@v0 # inner step with secrets',
  '      # - uses: acme/teamwain/actions/old@v0',
  '      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd',
  '      - uses: acme/teamwain/actions/x@v1',
  '',
].join('\n');
const quiet = [() => {}, () => {}];

test('pinText: only the moving major of the release becomes the full tag; comments, other majors and other repos stay', () => {
  const { text, count } = pinText(WF, 'v0.3.2');
  assert.equal(count, 2);
  assert.match(text, /teamwain-ship-one\.yml@v0\.3\.2\n/);
  assert.match(text, /actions\/setup@v0\.3\.2 # inner step with secrets/);
  assert.match(text, /# - uses: acme\/teamwain\/actions\/old@v0\n/);
  assert.match(text, /actions\/x@v1\n/, 'a foreign major is reported by unpinnedRefs, never silently rewritten');
  assert.match(text, /checkout@93cb6efe/);
  assert.throws(() => pinText(WF, 'v0'), /not a full tag/);
  assert.equal(unpinText(text, '0.3.2'), WF, 'unpinText reverses it (the workflow tests read the snapshot like the development tree)');
});

test('unpinnedRefs lists places of every non-pinned self reference (no values to hide, refs only); isMovingRef', () => {
  const pinned = pinText(WF, 'v0.3.2').text;
  assert.deepEqual(unpinnedRefs({ 'a.yml': pinned }, 'v0.3.2'), ['a.yml:9 @v1']);
  assert.deepEqual(unpinnedRefs({ 'a.yml': WF }, 'v0.3.2'), ['a.yml:3 @v0', 'a.yml:6 @v0', 'a.yml:9 @v1']);
  assert.deepEqual(['v0', 'main', 'v0.3', 'v0.3.2', 'a'.repeat(40)].map(isMovingRef), [true, true, true, false, false]);
});

test('the REAL tree: pinned to the version of package.json, the snapshot has no @v0 left in workflows and actions', () => {
  const d = tmp();
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  try {
    // copied as the development tree has them (in the public snapshot this test runs on already pinned files: unpinText makes it the same test)
    for (const dir of ['.github/workflows', 'actions']) {
      const walk = (rel) => { for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) { const r = `${rel}/${e.name}`; if (e.isDirectory()) walk(r); else put(d, r, unpinText(readFileSync(join(ROOT, r), 'utf8'), version)); } };
      walk(dir);
    }
    const before = Object.values(selfTexts(d)).join('\n');
    const r = pinTree(d, `v${version}`);
    assert.ok(r.files > 10 && r.refs > 100, JSON.stringify(r));
    assert.deepEqual(unpinnedRefs(selfTexts(d), `v${version}`), []);
    const after = Object.values(selfTexts(d)).join('\n');
    assert.ok(!/uses:\s*[^\s/]+\/teamwain\/[^\s@]+@v\d+\s/.test(after.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n') + '\n'), 'no moving self reference');
    assert.equal(unpinText(after, version), before, 'only the refs changed');
    assert.deepEqual(runChecks(d, { skip: ['secrets', 'coupling'], tag: `v${version}` }).filter((p) => /not pinned/.test(p)), []);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('runChecks with a tag: a moving self reference left in the snapshot blocks the release (places only)', () => {
  const d = tmp();
  try {
    put(d, '.github/workflows/a.yml', WF);
    const p = runChecks(d, { skip: ['secrets', 'coupling'], tag: 'v0.3.2' }).find((x) => /not pinned/.test(x));
    assert.match(p, /3 self references not pinned to v0\.3\.2/);
    assert.match(p, /a\.yml:3 @v0/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('verify-pin --dir: pinned folder + annotated tag = 0; lightweight tag, a moving major tag or a moving ref = 1', () => {
  const d = tmp();
  try {
    put(d, '.github/workflows/a.yml', pinText(WF, 'v0.3.2').text.replace('@v1', '@v0.3.2'));
    assert.deepEqual(verifyDir(d, 'v0.3.2'), [], 'before the tags exist only the refs are checked');
    git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 's');
    git(d, 'tag', '-a', 'v0.3.2', '-m', 'x');
    assert.equal(main(['--tag', 'v0.3.2', '--dir', d], ...quiet), 0);
    git(d, 'tag', '-a', 'v0', '-m', 'x');
    assert.deepEqual(verifyDir(d, 'v0.3.2'), ['the folder has the tag v0: a release never moves it, delete it here (git tag -d v0)'], 'T88a: even on the same commit');
    git(d, 'tag', '-d', 'v0'); git(d, 'tag', '-f', 'v0.3.2'); // lightweight, the defect the audit found on the public repo
    assert.deepEqual(verifyDir(d, 'v0.3.2'), ['tag v0.3.2 is commit, not annotated (make it with git tag -a)']);
    git(d, 'tag', '-f', '-a', 'v0.3.2', '-m', 'x');
    put(d, 'actions/s/action.yml', 'runs:\n  steps:\n    - uses: acme/teamwain/actions/t@main\n');
    assert.match(verifyDir(d, 'v0.3.2')[0], /1 self references are not pinned to v0\.3\.2:\n {2}actions\/s\/action\.yml:3 @main/);
    assert.equal(main(['--tag', 'v0.3.2', '--dir', d], ...quiet), 1);
    assert.equal(main(['--tag', 'v0', '--dir', d], ...quiet), 2);
    assert.equal(main(['--tag', 'v0.3.2', '--dir', join(d, 'nope')], ...quiet), 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('verify-pin online: annotated tag, pinned tree = [], v0 is not asked for (T88a); lightweight / unpinned / unreadable = problems (fails closed)', () => {
  const C = 'c'.repeat(40);
  const blob = (t) => ({ content: Buffer.from(t).toString('base64') });
  const good = { 'git/ref/tags/v0.3.2': { object: { type: 'tag', sha: 't1' } }, 'git/tags/t1': { object: { sha: C } },
    [`git/trees/${C}?recursive=1`]: { tree: [{ type: 'blob', path: '.github/workflows/a.yml', sha: 'b1' }, { type: 'blob', path: 'docs/x.md', sha: 'b2' }] }, 'git/blobs/b1': blob(pinText(WF, 'v0.3.2').text.replace('@v1', '@v0.3.2')) };
  const api = (map) => (path) => { const k = Object.keys(map).find((x) => path === `repos/o/r/${x}`); if (!k) throw new Error(`HTTP 404 ${path}`); return map[k]; };
  assert.deepEqual(verifyOnline('o/r', 'v0.3.2', { api: api(good) }), []);
  assert.match(verifyOnline('o/r', 'v0.3.2', { api: api({ ...good, 'git/ref/tags/v0.3.2': { object: { type: 'commit', sha: C } } }) })[0], /tag v0\.3\.2 in o\/r is commit, not annotated/);
  const { 'git/tags/t1': _object, ...noObject } = good;
  assert.match(verifyOnline('o/r', 'v0.3.2', { api: api(noObject) })[0], /the commit of v0\.3\.2 cannot be read/);
  assert.match(verifyOnline('o/r', 'v0.3.2', { api: api({ ...good, 'git/blobs/b1': blob(WF) }) })[0], /3 self references in v0\.3\.2 are not pinned/);
  const { 'git/ref/tags/v0.3.2': _gone, ...noTag } = good;
  assert.match(verifyOnline('o/r', 'v0.3.2', { api: api(noTag) })[0], /tag v0\.3\.2 cannot be read/);
  assert.equal(main(['--tag', 'v0.3.2', '--repo', 'o/r'], ...quiet, { api: api(good) }), 0);
});

test('pushCommands: verify-pin runs after the tag is pushed and BEFORE the GitHub Release is created', () => {
  const c = pushCommands({ out: '/o', tag: 'v0.3.2', repo: 'o/r', notes: '/n.md', sbom: '/s.json' });
  const v = c.findIndex((x) => /verify-pin\.mjs --tag v0\.3\.2 --repo o\/r$/.test(x));
  assert.ok(v > c.indexOf('git push origin v0.3.2') && v < c.findIndex((x) => x.startsWith('gh release create')), c.join('\n'));
  assert.ok(c.find((x) => x.startsWith('gh release create')).includes('--verify-tag'), 'gh never makes a lightweight tag of its own');
});

const step = (body) => `jobs:\n  a:\n    steps:\n${body}\n`;
const found = (text, file = 'a.yml') => unpinnedRefs({ [file]: text }, 'v0.3.2');

test('unpinnedRefs reads the parsed YAML: quotes, case, no sub-path, folding, aliases and flow style hide nothing', () => {
  for (const uses of ['"teamwain/teamwain/actions/run-task@v0"', "'teamwain/teamwain/actions/run-task@v0'", 'TeamWain/TeamWain/actions/run-task@v0', 'teamwain/teamwain@v0', '>-\n          teamwain/teamwain/actions/run-task@v0', 'teamwain/teamwain/actions/run-task']) {
    assert.equal(found(step(`      - uses: ${uses}`)).length, 1, uses);
  }
  assert.equal(found(step('      - { name: x, "uses": "teamwain/teamwain@main" }')).length, 1);
  assert.deepEqual(found('x: &ref teamwain/teamwain@v0\njobs:\n  a:\n    uses: *ref\n'), ['a.yml:4 @v0']);
  assert.deepEqual(found(step('      - uses: "teamwain/teamwain/actions/setup@v0.3.2"\n      - uses: ./actions/x\n      - uses: acme/other@v0')), []);
  assert.match(found('a: [\n')[0], /cannot be parsed/);
});

test('unpinnedRefs: a checkout of teamwain must name the released tag; only the render job of the update workflow is excepted', () => {
  const co = (repo, ref, job = 'a') => `jobs:\n  ${job}:\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd\n        with:\n          Repository: ${repo}\n${ref === null ? '' : `          ref: ${ref}\n`}`;
  for (const [repo, ref] of [['teamwain/teamwain', 'v0'], ['"TeamWain/TeamWain"', 'main'], ['teamwain/teamwain', null], ['${{ github.repository_owner }}/teamwain', 'v0'], ['teamwain/teamwain', '${{ inputs.ref }}']]) {
    assert.equal(found(co(repo, ref)).length, 1, `${repo} ${ref}`);
  }
  assert.deepEqual(found(co('teamwain/teamwain', 'v0.3.2')), []);
  assert.deepEqual(found(co('acme/demo', 'main')), []);
  const file = '.github/workflows/teamwain-lib-update.yml';
  const target = '${{ needs.prepare.outputs.target }}';
  assert.deepEqual(found(co('teamwain/teamwain', target, 'render'), file), []);
  for (const [job, ref, f] of [['update', target, file], ['render', 'v0', file], ['render', target, 'actions/x/action.yml']]) assert.equal(found(co('teamwain/teamwain', ref, job), f).length, 1, `${job} ${ref} ${f}`);
  // exactly ONE occurrence: a second step, a second document or an anchored step (an alias could repeat it) is a finding
  const one = co('teamwain/teamwain', target, 'render');
  const stepOnly = one.slice(one.indexOf('      - uses'));
  assert.equal(found(one + stepOnly, file).length, 1);
  assert.equal(found(`${one}---\n${one}`, file).length, 1);
  assert.equal(found(`${one.replace('- uses:', '- &co\n        uses:')}      - *co\n`, file).length, 1);
});

test('the printed commands: the folder is verified before the first push, and one failed step stops the rest', () => {
  const c = pushCommands({ out: '/o', tag: 'v0.3.2', repo: 'o/r', notes: '/n.md', sbom: '/s.json' });
  assert.match(c[0], /verify-pin\.mjs --tag v0\.3\.2 --dir \/o$/);
  assert.ok(c.findIndex((x) => x.startsWith('git push')) > 0);
  const block = commandBlock(['false', 'echo pushed', 'echo released']).join('\n');
  const r = spawnSync('bash', ['-c', block], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, '');
});
