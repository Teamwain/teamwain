// T11a (issue #262): the public snapshot has no history, forbidden text / keys / import/ = exit 1, tags, dry-run, the "Pro uživatele" section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fakeKeys } from '#core/security/secret-scan.mjs';
import { applyExcludes, couplingCommands, dropGoneJobs, excludePatterns, exportTree, forbiddenTextFindings, makeSnapshotRepo, pushCommands, runChecks, verifySnapshot, ALLOWED_ORIGIN_FILES, EXCLUDE_FILE } from '../publish-public.mjs';
import { hasUserSection, releasePlan } from '../plan.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'pub-test-'));
const put = (dir, rel, text) => { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } }).trim();
const SKIP = { skip: ['coupling'] };
// T22b: no network in tests. The fake API answers: the live test of all profiles is green for the commit that is asked about.
export const greenLive = (sha) => (path) => (path.includes('/runs') ? { workflow_runs: [{ display_title: 'E2E · Live · profiles=all', status: 'completed', conclusion: 'success', head_sha: sha }] } : { status: 'identical', files: [] });
const PM = ['partner', 'mood', 'web'].join('-'); // composed: this test file itself must stay clean of the literal

test('forbiddenTextFindings: the origin name is a finding outside the allowed files, with places only', () => {
  const d = tmp();
  try {
    put(d, 'README.md', `from ${PM}\n`);
    put(d, 'docs/dorovnani.md', `${PM}\n`); // not allowed either: it is left out of the snapshot instead
    put(d, 'src/a.mjs', `ok\n// ${PM.toUpperCase()}\n`);
    put(d, `docs/${PM}.md`, 'clean text\n');
    assert.deepEqual(forbiddenTextFindings(d), [`docs/${PM}.md`, 'README.md:1', 'docs/dorovnani.md:1', 'src/a.mjs:2'].sort());
    assert.deepEqual(ALLOWED_ORIGIN_FILES, [], 'no file of the snapshot may name the origin');
    assert.ok(!forbiddenTextFindings(d).join('\n').includes('PARTNER'), 'values are never printed');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('runChecks: clean tree passes; forbidden text, a key and import/ each fail', () => {
  const d = tmp();
  try {
    put(d, 'README.md', 'teamwain\n');
    put(d, 'package.json', '{"version":"0.1.0"}\n');
    assert.deepEqual(runChecks(d, SKIP), []);
    put(d, 'x.md', `see ${PM}\n`);
    assert.match(runChecks(d, SKIP).join('\n'), /forbidden text/);
    rmSync(join(d, 'x.md'));
    put(d, 'k.txt', `key ${fakeKeys().anthropic}\n`);
    const out = runChecks(d, SKIP).join('\n');
    assert.match(out, /secret scan/);
    assert.ok(!out.includes(fakeKeys().anthropic.slice(0, 20)), 'no key value in the output');
    rmSync(join(d, 'k.txt'));
    put(d, 'import/a.txt', 'x\n');
    assert.match(runChecks(d, SKIP).join('\n'), /import\//);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('runChecks: without a coupling-check command in ci.yml the gate fails closed', () => {
  const d = tmp();
  try { put(d, 'a.md', 'x\n'); assert.match(runChecks(d).join('\n'), /no coupling-check command/); } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the list of jobs on a GitHub-hosted runner names only what is in the snapshot, so the CI of the public repository is not red', () => {
  const d = tmp(), LIST = 'core/gate/runner-allow.json', job = 'jobs:\n  deploy:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: ./x\n        env:\n          A: ${{ secrets.A }}\n', at = (n) => `.github/workflows/${n}.yml`;
  try {
    const kept = { job: `${at('kept')}#deploy`, reason: 'by hand' };
    put(d, LIST, JSON.stringify([kept, { job: `${at('ours')}#deploy`, reason: 'left out' }])); put(d, at('kept'), job);
    assert.match(runChecks(d, SKIP).join('\n'), /ours\.yml#deploy: stale entry/, 'the check of the release sees it');
    assert.equal(dropGoneJobs(d), 1); assert.deepEqual(JSON.parse(readFileSync(join(d, LIST), 'utf8')), [kept]); assert.deepEqual(runChecks(d, SKIP), []);
    assert.equal(dropGoneJobs(d), 0); put(d, at('new'), job); assert.match(runChecks(d, SKIP).join('\n'), /new\.yml#deploy: job uses secrets/, 'a job nobody wrote down stays a finding');
    rmSync(join(d, LIST)); assert.equal(dropGoneJobs(d), 0); assert.match(runChecks(d, SKIP).join('\n'), /kept\.yml#deploy: job uses secrets[^]*new\.yml#deploy: job uses secrets/, 'T148: no list = nothing is allowed, never no check');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('couplingCommands reads the CI of the real repo (one source of truth)', () => {
  assert.ok(couplingCommands(join(import.meta.dirname, '..', '..', '..')).length > 10);
});

test('snapshot: no history, one commit "teamwain vX.Y.Z", only the annotated tag vX.Y.Z on it; exportTree has no .git', () => {
  const src = tmp();
  const out = tmp();
  try {
    git(src, 'init', '-q', '-b', 'main');
    put(src, 'a.txt', 'one\n');
    for (const m of ['first', 'second']) { git(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A'); git(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', m); }
    const archive = execFileSync('git', ['archive', '--format=tar', 'HEAD'], { cwd: src });
    execFileSync('tar', ['-x', '-C', out], { input: archive });
    assert.ok(!existsSync(join(out, '.git')));
    const sha = makeSnapshotRepo(out, '1.2.3', '2026-12-13T12:00:00+00:00');
    assert.equal(git(out, 'rev-list', '--count', 'HEAD'), '1');
    assert.equal(git(out, 'log', '-1', '--format=%s'), 'teamwain v1.2.3');
    assert.equal(git(out, 'rev-parse', 'v1.2.3^{commit}'), sha);
    assert.equal(git(out, 'cat-file', '-t', 'v1.2.3'), 'tag');
    assert.equal(git(out, 'tag', '--list'), 'v1.2.3', 'T88a: no moving major tag');
    assert.equal(readFileSync(join(out, 'a.txt'), 'utf8'), 'one\n');
  } finally { rmSync(src, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

test('exportTree refuses a non-empty --out', () => {
  const d = tmp();
  try { put(d, 'x', '1'); assert.throws(() => exportTree('HEAD', d), /not empty/); } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pushCommands: push the tag first, then create the GitHub Release (not just a tag), then check the wizard (T42); nothing is run', () => {
  const c = pushCommands({ out: '/o', tag: 'v0.1.0', repo: 'o/r', notes: '/n.md', sbom: '/s.json' });
  assert.ok(c.at(-3).startsWith('gh release create v0.1.0 --repo o/r'));
  assert.match(c.at(-1), /check-pages\.mjs --tag v0\.1\.0/);
  assert.ok(c.indexOf('git push origin v0.1.0') < c.length - 3);
});

test('CLI: notes / tag errors exit 1; a failing --verify step blocks the snapshot; passing steps = exit 0', async () => {
  const { main } = await import('../publish-public.mjs');
  const d = tmp();
  const notes = join(d, 'n.md');
  const quiet = [() => {}, () => {}];
  try {
    assert.equal(main(['--tag', 'v0.1.0', '--dry-run'], ...quiet), 1, 'no notes');
    writeFileSync(notes, '## Technicky\nx\n');
    assert.equal(main(['--tag', 'v0.1.0', '--dry-run', '--notes', notes], ...quiet), 1, 'no user section');
    writeFileSync(notes, '## Pro uživatele\n- x\n');
    assert.equal(main(['--tag', 'x', '--dry-run', '--notes', notes], ...quiet), 1, 'bad tag');
    const v = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8')).version;
    const live = { liveApi: greenLive(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()) };
    const ok = ['--tag', `v${v}`, '--from', 'HEAD', '--dry-run', '--notes', notes, '--verify'];
    const fail = [['node', ['-e', 'process.exit(3)']]];
    assert.equal(main(ok, ...quiet, { ...SKIP, ...live, verifySteps: fail }), 1, 'verify step fails');
    const out = join(d, 'out');
    const real = ok.filter((a) => a !== '--dry-run');
    assert.equal(main([...real, '--out', out], ...quiet, { ...SKIP, ...live, verifySteps: fail }), 1);
    assert.equal(existsSync(out), false, 'a stopped release leaves no copy of the tree behind');
    put(d, 'mine/x', '1');
    assert.equal(main([...real, '--out', join(d, 'mine')], ...quiet, { ...SKIP, ...live }), 1);
    assert.ok(existsSync(join(d, 'mine/x')), 'a folder that was not empty is not touched');
    const said = []; assert.equal(main(ok, (l) => said.push(l), quiet[1], { ...SKIP, ...live, verifySteps: [['node', ['-e', '0']]] }), 0, 'the real tree (committed HEAD) is clean after the exclusions');
    const show = (path) => { try { return git(process.cwd(), 'show', `HEAD:./${path}`); } catch { return ''; } }, left = excludePatterns(show(EXCLUDE_FILE)), gone = JSON.parse(show('core/gate/runner-allow.json')).filter((e) => left.some((re) => re.test(e.job.split('#')[0]))).length;
    assert.ok(said.includes(`✓ ${gone} jobs of workflows that were left out are off the list of allowed runners (core/gate/runner-allow.json)`), said.join('\n'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('excludePatterns / applyExcludes: dir, *, ** and exact paths; other files and the list itself stay; empty dirs are pruned', () => {
  const d = tmp();
  try {
    for (const f of ['docs/a/x.md', 'docs/plan.md', 'docs/plans.md', 'docs/parity-1.json', 'docs/parity-2.md', 'scripts/s/deep/t.mjs', 'scripts/s2/t.mjs', 'KEEP.md', 'docs/keep.md']) put(d, f, 'x\n');
    const removed = applyExcludes(d, '# c\n\ndocs/a/\ndocs/plan.md\ndocs/parity*\nscripts/s/**\n');
    assert.deepEqual(removed, ['docs/a/x.md', 'docs/parity-1.json', 'docs/parity-2.md', 'docs/plan.md', 'scripts/s/deep/t.mjs']);
    assert.ok(!existsSync(join(d, 'docs/a')) && !existsSync(join(d, 'scripts/s')), 'empty directories are pruned');
    assert.ok(existsSync(join(d, 'docs/plans.md')) && existsSync(join(d, 'scripts/s2/t.mjs')) && existsSync(join(d, 'KEEP.md')));
    assert.equal(excludePatterns('docs/a.b\n')[0].test('docs/aXb'), false, 'dots are literal');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the real exclude list covers the development material of #312 and keeps what users need', () => {
  const pats = excludePatterns(readFileSync(join(import.meta.dirname, '..', 'publish-exclude.txt'), 'utf8'));
  const out = (f) => pats.some((re) => re.test(f));
  for (const f of ['docs/rozhodnuti/x.md', 'docs/plan.md', 'docs/testy-parita.md', 'docs/testy-parita-aliasy.json', 'docs/inventura-vazeb.md', 'docs/pokryti-importu.md', 'UPSTREAM.md', 'docs/dorovnani.md', 'CLAUDE.md', '.claude/routines/implementator.md', 'scripts/sync/import.mjs', 'scripts/parity/parity.mjs', '.github/workflows/teamwain-upstream-sync.yml', 'scripts/coupling/github-host.mjs', 'scripts/coupling/github-host.json', 'scripts/coupling/__tests__/github-host.test.mjs']) assert.ok(out(f), `${f} is excluded`);
  for (const f of ['README.md', 'LICENSE', 'docs/vydani.md', 'docs/adaptery.md', 'templates/routines/x.md', 'core/x.mjs', 'scripts/release/publish-public.mjs', 'scripts/coupling/coupling-check.mjs', EXCLUDE_FILE, '.github/workflows/ci.yml']) assert.ok(!out(f), `${f} stays`);
});

test('verifySnapshot: passing steps = no problem; a failing step is reported with its command, never silently', () => {
  assert.deepEqual(verifySnapshot(tmp(), [['node', ['-e', '0']]]), []);
  const p = verifySnapshot(tmp(), [['node', ['-e', 'process.exit(2)']]]);
  assert.equal(p.length, 1);
  assert.match(p[0], /verify: `node -e process\.exit\(2\)` failed in the snapshot \(exit 2\)/);
  const d = tmp();
  put(d, 'a.txt', 'x\n');
  assert.deepEqual(verifySnapshot(d, [['git', ['ls-files']]]), [], 'a git work tree while the tests run');
  assert.ok(!existsSync(join(d, '.git')) && !existsSync(join(d, 'node_modules')), 'no .git and no node_modules left behind');
  rmSync(d, { recursive: true, force: true });
});

test('tag.mjs side: releasePlan refuses notes without the user section, accepts cs and en headings', () => {
  const base = { changelog: '## 0.1.0', version: '0.1.0', sha: 'a'.repeat(40), files: { 'x.yml': '      - uses: acme/teamwain/actions/setup@v0\n' }, packageVersion: '0.1.0', main: { state: 'green' } };
  assert.equal(releasePlan({ ...base }).ok, false, 'notes missing');
  assert.equal(releasePlan({ ...base, notes: '## Technicky\nx' }).ok, false);
  assert.equal(releasePlan({ ...base, notes: '## Pro uživatele\n- x' }).ok, true);
  assert.equal(releasePlan({ ...base, notes: 'a\n## For users\n- x' }).ok, true);
  assert.equal(hasUserSection('### Pro uživatele'), false);
});
