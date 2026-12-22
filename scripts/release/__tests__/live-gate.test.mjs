// T22b (#442): a version that did not pass the live test (e2e-live.yml, all profiles) is not published. Fake API, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveProfilesOf, liveRelevantFile, notesWithSkip, skipReason, hasUserSection } from '../plan.mjs';
import { liveTestProblems, main } from '../publish-public.mjs';
import { DEV_REPO } from '../repos.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const run = (o = {}) => ({ display_title: 'E2E · Live · profiles=all', status: 'completed', conclusion: 'success', head_sha: SHA, html_url: 'https://x/run', ...o });
/** Fake `gh api`: `runs` answers the list of runs, `compare` answers the diff between the tested and the released commit. */
const fakeApi = ({ runs = [run()], compare = { status: 'identical', files: [] } } = {}) => (path) => {
  if (path.includes('/actions/workflows/e2e-live.yml/runs')) return { workflow_runs: runs };
  if (path.includes('/compare/')) return compare;
  throw new Error(`unexpected GET ${path}`);
};
const check = (api) => liveTestProblems(SHA, { api, repo: 'o/dev' });

test('green run of all profiles for the same commit passes', () => {
  assert.deepEqual(check(fakeApi()), []);
});

test('an older commit passes only when nothing the live test covers changed; a change in templates/, actions/ or teamwain-* workflows fails', () => {
  const runs = [run({ head_sha: OLD })];
  assert.deepEqual(check(fakeApi({ runs, compare: { status: 'ahead', files: [{ filename: 'docs/vydani.md' }, { filename: '.github/workflows/ci.yml' }, { filename: 'core/x.mjs' }] } })), []);
  for (const f of ['templates/workflows/update.yml', 'actions/setup/action.yml', '.github/workflows/teamwain-batch.yml']) {
    const p = check(fakeApi({ runs, compare: { status: 'ahead', files: [{ filename: 'README.md' }, { filename: f }] } }));
    assert.equal(p.length, 1, f);
    assert.match(p[0], /older commit/);
    assert.match(p[0], /gh workflow run e2e-live\.yml --repo o\/dev --ref main -f profiles=all/, 'tells how to run the test');
  }
  assert.equal(check(fakeApi({ runs, compare: { status: 'ahead', files: [{ filename: 'x.md', previous_filename: 'templates/x.md' }] } })).length, 1, 'a rename out of templates/ counts');
});

test('red, cancelled and unfinished runs fail; a newer red run of all profiles is not hidden by an older green one', () => {
  assert.match(check(fakeApi({ runs: [run({ conclusion: 'failure' })] }))[0], /ended failure/);
  assert.match(check(fakeApi({ runs: [run({ conclusion: 'cancelled' })] }))[0], /ended cancelled/);
  assert.match(check(fakeApi({ runs: [run({ status: 'in_progress', conclusion: null })] }))[0], /not finished/);
  assert.equal(check(fakeApi({ runs: [run({ conclusion: 'failure' }), run()] })).length, 1);
});

test('only part of the profiles (or an old run without the profiles in its name) does not count', () => {
  assert.match(check(fakeApi({ runs: [run({ display_title: 'E2E · Live · profiles=expo,flutter' })] }))[0], /no live test of all profiles/);
  assert.equal(check(fakeApi({ runs: [run({ display_title: 'E2E · Live profiles' })] })).length, 1);
  assert.equal(check(fakeApi({ runs: [] })).length, 1);
  assert.deepEqual(check(fakeApi({ runs: [run({ display_title: 'E2E · Live · profiles=expo' }), run()] })), [], 'a partial run in between is ignored');
});

test('fails closed: a commit that is not ahead, a huge diff and an unreadable API are problems, never a pass', () => {
  const runs = [run({ head_sha: OLD })];
  assert.equal(check(fakeApi({ runs, compare: { status: 'diverged', files: [] } })).length, 1);
  assert.equal(check(fakeApi({ runs, compare: { status: 'ahead', files: Array.from({ length: 300 }, (_, i) => ({ filename: `d/${i}` })) } })).length, 1);
  const p = check(() => { throw new Error('gh: HTTP 403'); });
  assert.equal(p.length, 1);
  assert.match(p[0], /could not be looked up/);
});

test('helpers: profiles are read from the run name; skip reason needs 10 characters; the notes section stays out of "Pro uživatele"', () => {
  assert.equal(liveProfilesOf('E2E · Live · profiles=all'), 'all');
  assert.equal(liveProfilesOf('E2E · Live profiles'), null);
  assert.ok(liveRelevantFile('templates/a') && !liveRelevantFile('docs/templates/a') && !liveRelevantFile('.github/workflows/ci.yml'));
  assert.equal(skipReason(undefined).ok, false);
  assert.equal(skipReason('   short  ').ok, false);
  assert.deepEqual(skipReason('  GitHub Actions má výpadek  '), { ok: true, reason: 'GitHub Actions má výpadek' });
  const n = notesWithSkip('## Pro uživatele\n- x\n', 'výpadek Actions');
  assert.ok(hasUserSection(n) && n.includes('výpadek Actions'));
  assert.ok(n.indexOf('## Živý test') > n.indexOf('- x'), 'a section of its own after the user section');
});

const arg = (extra) => ['--tag', `v${JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8')).version}`, '--from', 'HEAD', '--dry-run', ...extra];
const HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const quiet = () => {};
const collect = () => { const lines = []; return { lines, log: (l) => lines.push(l) }; };

test('CLI: red live test = exit 1 with the command; green = continues; the gate runs also in --dry-run', () => {
  const d = mkdtempSync(join(tmpdir(), 'live-gate-'));
  try {
    const notes = join(d, 'n.md');
    writeFileSync(notes, '## Pro uživatele\n- x\n');
    const e = collect();
    const red = { liveApi: fakeApi({ runs: [run({ head_sha: HEAD, conclusion: 'failure' })] }), skip: ['coupling'] };
    assert.equal(main(arg(['--notes', notes]), quiet, (l) => e.lines.push(l), red), 1);
    assert.match(e.lines.join('\n'), /gh workflow run e2e-live\.yml/);
    const green = { liveApi: fakeApi({ runs: [run({ head_sha: HEAD })] }), skip: ['coupling'] };
    assert.equal(main(arg(['--notes', notes]), quiet, quiet, green), 0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('CLI: --skip-live-test without a reason (or a short one) fails; with a reason it passes without asking the API and the reason lands in the notes', () => {
  const d = mkdtempSync(join(tmpdir(), 'live-gate-'));
  try {
    const notes = join(d, 'release-notes.md');
    writeFileSync(notes, '## Pro uživatele\n- x\n');
    const noApi = { liveApi: () => { throw new Error('the API must not be asked when the test is skipped'); }, skip: ['coupling'] };
    assert.equal(main(arg(['--notes', notes, '--skip-live-test', '']), quiet, quiet, noApi), 1, 'empty reason');
    assert.equal(main(arg(['--notes', notes, '--skip-live-test', 'krátké']), quiet, quiet, noApi), 1, 'short reason');
  } finally { rmSync(d, { recursive: true, force: true }); }
  const d2 = mkdtempSync(join(tmpdir(), 'live-gate-'));
  try {
    const notes = join(d2, 'release-notes.md');
    writeFileSync(notes, '## Pro uživatele\n- x\n');
    const out = join(d2, 'out');
    const { lines, log } = collect();
    const opts = { liveApi: () => { throw new Error('no API when skipped'); }, skip: ['coupling'] };
    const argv = ['--tag', arg([])[1], '--from', 'HEAD', '--out', out, '--notes', notes, '--skip-live-test', 'výpadek GitHub Actions 15. 12.'];
    assert.equal(main(argv, log, quiet, opts), 0);
    const written = join(d2, 'release-notes.live-skip.md');
    assert.ok(existsSync(written));
    assert.match(readFileSync(written, 'utf8'), /výpadek GitHub Actions 15\. 12\./);
    assert.equal(readFileSync(notes, 'utf8'), '## Pro uživatele\n- x\n', 'the original notes are not touched');
    assert.ok(lines.some((l) => l.includes(`--notes-file ${written}`)), 'the release is created from the notes with the reason');
  } finally { rmSync(d2, { recursive: true, force: true }); }
});

test('T28f (#470): without an explicit repo the live test is read from the DEVELOPMENT repo (teamwain.config.json), never from the origin remote', () => {
  const seen = [];
  const api = (path) => { seen.push(path); return fakeApi()(path); };
  assert.deepEqual(liveTestProblems(SHA, { api }), []);
  assert.ok(seen.length > 0 && seen.every((p) => p.startsWith(`repos/${DEV_REPO}/`)), seen.join(', '));
});
