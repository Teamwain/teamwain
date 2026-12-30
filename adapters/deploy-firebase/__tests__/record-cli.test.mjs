// record / fingerprint CLI (T2e3b) - node --test on a synthetic project in a temporary git repo with a local bare origin.
// The GitHub is the fake of core/fixtures, the approve adapter is injected; no GitHub CLI, no deploy tools and no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import approveNone from '#adapters/approve-none/index.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { main as recordMain } from '../bin/record.mjs';
import { main as fingerprintMain } from '../bin/fingerprint.mjs';
import { RECORDS_APPROVAL_STEP } from '../lib/record-pr.mjs';
import { cfg, gitProject, hashes, loadEndpoints, rec } from './baseline-fixture.mjs';

const TIERS_B = { schemaVersion: 1, A: {}, B: { [RECORDS_APPROVAL_STEP]: 'merge of a record PR' } };
const TIERS_A = { schemaVersion: 1, A: { [RECORDS_APPROVAL_STEP]: 'merge of a record PR' }, B: { 'merge-workflow-pr': 'x' } };
const FP_FILE = 'deploy/fingerprints/default.json';
/** Old fingerprint of the stored record (hex: the content guard of the record PR checks the format, like upstream). */
const OLD = 'deadbeef';

/** Project with a stored record, a bare origin that has `main`, and the config of the approval tiers. */
function project(tiers = TIERS_B) {
  const config = { ...cfg, project: { ...cfg.project, defaultBranch: 'main' }, files: { ...cfg.files, approvalTiers: 'deploy/approval-tiers.json' } };
  const p = gitProject({ 'teamwain.config.json': config, 'deploy/approval-tiers.json': tiers, 'notes.txt': 'unrelated\n' });
  const a = p.commit('code');
  rec(p.root, a, Object.fromEntries(Object.keys(hashes(p.root)).map((n) => [n, OLD])));
  p.commit('record');
  const origin = join(mkdtempSync(join(tmpdir(), 'record-origin-')), 'origin.git');
  p.g('init', '-q', '--bare', '-b', 'main', origin);
  p.g('remote', 'add', 'origin', origin);
  p.g('push', '-q', '-u', 'origin', 'main');
  return { ...p, origin, cfgFile: join(p.root, 'teamwain.config.json') };
}
/** The fake PR head = the branch really pushed to the bare origin, and its record file is served by the contents API (content guard). */
function fakeGh(sc = {}, origin = null) {
  const contents = {};
  const newPull = (body) => {
    if (!origin) return {};
    const sha = execFileSync('git', ['--git-dir', origin, 'rev-parse', body.head], { encoding: 'utf8' }).trim();
    contents[sha] = { [FP_FILE]: execFileSync('git', ['--git-dir', origin, 'show', `${sha}:${FP_FILE}`], { encoding: 'utf8' }) };
    return { head: { ref: body.head, sha, repo: { full_name: 'acme/demo' } } };
  };
  const f = fakeGithub({ repo: 'acme/demo', newPullFiles: [{ filename: FP_FILE, status: 'modified' }], contents, newPull, ...sc });
  return { gh: ghClient({ token: 't', repo: 'acme/demo', fetchImpl: f.fetchImpl, retries: 0 }), ...f };
}
async function record(p, argv, { h = fakeGh({}, p.origin), approve = approveNone } = {}) {
  const out = []; const err = [];
  const code = await recordMain(['--config', p.cfgFile, ...argv], { stdout: (l) => out.push(l), stderr: (l) => err.push(l), loadEndpointsFn: loadEndpoints,
    ghFor: () => h.gh, adaptersFor: async () => ({ approve }), now: () => new Date(Date.UTC(2026, 9, 28, 9, 0, 0)) });
  return { code, out: out.join('\n'), err: err.join('\n'), h };
}
const stored = (p) => JSON.parse(readFileSync(join(p.root, FP_FILE), 'utf8'));
const merges = (h) => h.calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/merge'));

test('record bez --only i --all: chyba, nic se nezapíše', async () => {
  const p = project();
  const before = readFileSync(join(p.root, FP_FILE), 'utf8');
  const r = await record(p, ['--codebase=default']);
  assert.equal(r.code, 1);
  assert.equal(readFileSync(join(p.root, FP_FILE), 'utf8'), before);
});

test('record --only --dry-run: nic nezapíše; --only zapíše jen jmenovanou funkci a vypíše další krok', async () => {
  const p = project();
  const before = readFileSync(join(p.root, FP_FILE), 'utf8');
  const dry = await record(p, ['--only', 'fnCallable', '--dry-run']);
  assert.equal(dry.code, 0);
  assert.match(dry.out, /dry-run, nothing written/);
  assert.equal(readFileSync(join(p.root, FP_FILE), 'utf8'), before);
  const r = await record(p, ['--only', 'fnCallable']);
  assert.equal(r.code, 0, r.err);
  const s = stored(p);
  assert.equal(s.functions.fnCallable, hashes(p.root).fnCallable);
  assert.equal(s.functions.fnPublic, OLD, 'the other functions keep their old fingerprint');
  assert.equal(s.commit, p.g('rev-parse', 'HEAD'));
  assert.match(r.out, /Next step[\s\S]*git tag deploy\/default\/2026-10-28-/);
  assert.equal(r.h.calls.length, 0, 'no GitHub call without --pr');
});

test('record: vstupy otisku se liší od HEAD → odmítne zapsat', async () => {
  const p = project();
  writeFileSync(join(p.root, 'backend/src/util.ts'), 'export const u = 2;\n');
  const r = await record(p, ['--only', 'fnCallable']);
  assert.equal(r.code, 1);
  assert.match(r.err, /fingerprint inputs differ from HEAD/);
  assert.equal(stored(p).functions.fnCallable, OLD);
});

test('record: neznámá funkce a neznámý codebase = chyba', async () => {
  const p = project();
  assert.equal((await record(p, ['--only', 'nope'])).code, 2);
  assert.equal((await record(p, ['--codebase=zzz', '--only', 'fnCallable'])).code, 2);
});

test('sloučení bez schválení (approve-none): PR zůstane otevřený, nic se nesloučí, exit 3', async () => {
  const p = project(TIERS_B);
  const r = await record(p, ['--only', 'fnCallable', '--pr']);
  assert.equal(r.code, 3, r.out + r.err);
  assert.match(r.err, /open and NOT merged/);
  assert.match(r.out, /no approval/);
  assert.equal(merges(r.h).length, 0);
  assert.equal(r.h.calls.some((c) => c.path.startsWith('/statuses/')), false);
  assert.equal(r.h.unexpected.length, 0);
  assert.equal(p.g('rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'back on the original branch');
});

test('sloučení se schválením (krok v A): PR se sloučí zamčený na hlavu; větev a základ jsou z configu; commit nese jen jmenovaný soubor', async () => {
  const p = project(TIERS_A);
  writeFileSync(join(p.root, 'notes.txt'), 'edited, not part of the record\n');
  p.g('add', 'notes.txt');
  const r = await record(p, ['--only', 'fnCallable', '--pr']);
  assert.equal(r.code, 0, r.out + r.err);
  const create = r.h.calls.find((c) => c.method === 'POST' && c.path === '/pulls');
  assert.equal(create.body.base, 'main', 'the base is config.project.defaultBranch');
  assert.match(create.body.head, /^deploy-records\/local-default-\d{8}-/);
  assert.deepEqual(merges(r.h).map((c) => c.body.sha), [p.g('--git-dir', p.origin, 'rev-parse', create.body.head)], 'locked to the head this run pushed');
  assert.deepEqual(p.g('--git-dir', p.origin, 'show', '--name-only', '--format=', create.body.head).split('\n'), [FP_FILE], 'the commit has only the named file');
  assert.equal(p.g('status', '--porcelain').includes('notes.txt'), true, 'the unrelated staged change stays in the tree');
});

test('--pr: HEAD mimo origin/main = chyba PŘED zápisem', async () => {
  const p = project();
  writeFileSync(join(p.root, 'later.txt'), 'x'); p.commit('local only');
  const r = await record(p, ['--only', 'fnCallable', '--pr']);
  assert.equal(r.code, 1);
  assert.match(r.err, /HEAD is not part of origin\/main/);
  assert.equal(stored(p).functions.fnCallable, OLD, 'nothing written');
  assert.equal(r.h.calls.length, 0);
});

test('žádné volání gh ani nasazovacích nástrojů ani sítě: podstrčené programy v PATH se nespustí, zdroj je nevolá', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'stubs-'));
  const marker = join(bin, 'called');
  for (const cmd of ['gh', 'firebase', 'gcloud', 'curl']) { writeFileSync(join(bin, cmd), `#!/bin/sh\necho ${cmd} >> "${marker}"\nexit 1\n`); chmodSync(join(bin, cmd), 0o755); }
  const saved = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${saved}`;
  try {
    const p = project(TIERS_A);
    assert.equal((await record(p, ['--only', 'fnCallable', '--pr'])).code, 0);
    assert.equal((await fingerprintMain(['--config', p.cfgFile, '--json'], { stdout: () => {}, stderr: () => {}, loadEndpointsFn: loadEndpoints })), 0);
  } finally { process.env.PATH = saved; }
  assert.equal(existsSync(marker), false, `a forbidden program was started: ${existsSync(marker) ? readFileSync(marker, 'utf8') : ''}`);
  const files = [...['record-args', 'record-pr', 'verify-records', 'deploy-state', 'preflight', 'live'].map((f) => `lib/${f}.mjs`), 'bin/record.mjs', 'bin/fingerprint.mjs', 'git/record-git.mjs'];
  const code = (src) => src.replace(/^\s*\/\/.*$/gm, '');
  for (const f of files) assert.doesNotMatch(code(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')), /['"`](gh|gcloud|firebase|curl)['"`]|\bfetch\(|\bhttps?:\/\/(?!github\.com\/\{)/, f);
});

test('fingerprint: --json vypíše hashe, --parts nezná funkci = exit 2 (jen čte)', async () => {
  const p = project();
  const out = []; const err = [];
  const io = { stdout: (l) => out.push(l), stderr: (l) => err.push(l), loadEndpointsFn: loadEndpoints };
  assert.equal(await fingerprintMain(['--config', p.cfgFile, '--json'], io), 0);
  assert.deepEqual(JSON.parse(out[0]), hashes(p.root));
  assert.equal(await fingerprintMain(['--config', p.cfgFile, '--parts', 'constructor'], io), 2);
  assert.equal(await fingerprintMain(['--config', p.cfgFile, '--parts', 'fnCallable'], io), 0);
  assert.equal(p.g('status', '--porcelain'), '');
  mkdirSync(join(p.root, 'x'), { recursive: true });
});

// Review of PR #56: never write the record through a symlink, not even one inside the project.
test('record: soubor záznamu jako symlink uvnitř projektu = odmítnuto, cíl symlinku se nepřepíše', async () => {
  const { rmSync, symlinkSync } = await import('node:fs');
  const p = project();
  rmSync(join(p.root, FP_FILE));
  symlinkSync('../../notes.txt', join(p.root, FP_FILE));
  p.g('add', '-A'); p.g('commit', '-q', '-m', 'symlink'); p.g('push', '-q', 'origin', 'main');
  const r = await record(p, ['--only', 'fnCallable']);
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.err, /is a symlink - refused/);
  assert.equal(readFileSync(join(p.root, 'notes.txt'), 'utf8'), 'unrelated\n');
});
