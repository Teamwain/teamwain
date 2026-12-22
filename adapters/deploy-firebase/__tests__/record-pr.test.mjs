// AUTO-1, path B: record --pr - node --test, no real git, no network, no GitHub (injected git and the fake GitHub of core/fixtures).
// Ported from <upstream> scripts/deploy/__tests__/record-pr.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md); test names are kept (docs/testy-parita.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { RECORDS_APPROVAL_STEP, gitPath, openAndMergeRecordPr, recordBranchName, recordCommitMessage, recordFileErrors } from '../lib/record-pr.mjs';
import { parseRecordArgs } from '../lib/record-args.mjs';
import { makeRecordGit } from '../git/record-git.mjs';

const REPO = 'o/r';
const SHA = 'c'.repeat(40);
const FP = 'deploy/fingerprints/mail.json';
const DIR = 'deploy/fingerprints';
const log = () => {};
const DATE = new Date(Date.UTC(2026, 9, 11, 8, 5, 9));
const BRANCH = 'deploy-records/local-mail-20261011-080509';
/** A valid record file at the PR head (the content guard of records-guard reads it through the contents API). */
const RECORD = JSON.stringify({ commit: 'a'.repeat(40), recordedAt: '2026-10-11T08:05:09.000Z', codebase: 'mail', format: 3, functions: { fnA: 'ab12cd34' } });

/** Fake git: records the calls; `over` maps a method name to an Error to throw. */
function fakeGit(over = {}) {
  const calls = [];
  const rec = (name) => (...a) => { calls.push([name, ...a]); if (over[name]) throw over[name]; return { currentRef: 'main', headSha: SHA }[name]; };
  return { calls, git: { currentRef: rec('currentRef'), headSha: rec('headSha'), createBranch: rec('createBranch'), commitFiles: rec('commitFiles'), push: rec('push'), switchTo: rec('switchTo') } };
}
/** Fake GitHub behind the real REST client of core/github (fetchImpl injected, no retries). */
function fakeGh(sc = {}) {
  const f = fakeGithub({ newPullFiles: [{ filename: FP, status: 'modified' }], contents: { [SHA]: { [FP]: RECORD } }, ...sc });
  return { gh: ghClient({ token: 't', repo: REPO, fetchImpl: f.fetchImpl, retries: 0 }), ...f };
}
/** Approval double: records (step, target, sha) and answers `verdict`. */
const approval = (verdict = { ok: true, code: 0, message: '' }) => { const calls = []; return { calls, requireApproval: async (step, target, o) => { calls.push([step, target, o?.sha]); return verdict; } }; };
const run = ({ g = fakeGit(), h = fakeGh(), a = approval(), files = ['deploy\\fingerprints\\mail.json'], ...over } = {}) =>
  openAndMergeRecordPr({ git: g.git, gh: h.gh, requireApproval: a.requireApproval, files, fingerprintsDir: DIR, codebase: 'mail', base: 'main', date: DATE, log, sleep: async () => {}, ...over });
const names = (h) => h.calls.map((c) => `${c.method} ${c.path}`);
const merges = (h) => h.calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/merge'));

test('větev: prefix deploy-records/ (okno i deploy ji počítají jako neslitý PR), čas UTC, bezpečné znaky', () => {
  assert.equal(recordBranchName('mail', DATE), BRANCH);
  assert.match(recordBranchName('a b;c', DATE), /^deploy-records\/local-a-b-c-\d{8}-\d{6}$/);
  assert.match(recordCommitMessage('mail'), /^deploy\(mail\): fingerprints after deploy/);
});

test('Windows: cesty do gitu vždy s lomítkem', () => {
  assert.equal(gitPath('deploy\\fingerprints\\mail.json'), 'deploy/fingerprints/mail.json');
  assert.equal(gitPath('deploy/fingerprints/mail.json'), 'deploy/fingerprints/mail.json');
});

test('--pr je volitelný přepínač; bez něj parseRecordArgs vrací pr:false a nic jiného se nemění', () => {
  assert.equal(parseRecordArgs(['--codebase=mail', '--only', 'a']).pr, false);
  const r = parseRecordArgs(['--codebase=mail', '--only', 'a', '--pr']);
  assert.deepEqual(r.errors, []);
  assert.equal(r.pr, true);
  assert.ok(parseRecordArgs(['--pr=1', '--only', 'a']).errors.length, '--pr nebere hodnotu');
});

/** A temporary clone with a bare origin: HEAD at the tip of `main`, optionally one more local commit. */
function cloneWithOrigin() {
  const tmp = mkdtempSync(join(tmpdir(), 'record-git-'));
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: cleanGitEnv() }).trim();
  g(tmp, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  g(tmp, 'clone', '-q', 'origin.git', 'work');
  const work = join(tmp, 'work');
  g(work, 'config', 'user.email', 't@t.t'); g(work, 'config', 'user.name', 't'); g(work, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(work, 'a.txt'), '1'); g(work, 'add', '-A'); g(work, 'commit', '-q', '-m', 'one'); g(work, 'push', '-q', 'origin', 'HEAD:main');
  return { work, g: (...a) => g(work, ...a) };
}

test('preflight: HEAD mimo origin/master nebo nepřihlášené gh = chyba PŘED zápisem', () => {
  const { work, g } = cloneWithOrigin();
  assert.deepEqual(makeRecordGit(work).preflight('main'), []);
  writeFileSync(join(work, 'b.txt'), '2'); g('add', '-A'); g('commit', '-q', '-m', 'local only');
  assert.match(makeRecordGit(work).preflight('main').join(), /HEAD is not part of origin\/main/);
  assert.match(makeRecordGit(work).preflight('nonexistent').join(), /git fetch origin nonexistent failed/);
  assert.throws(() => makeRecordGit(work).preflight('--upload-pack=x'), /not a safe git ref/);
});

test('B: úspěch — větev, commit jen vyjmenovaných souborů, push, PR do masteru, --auto --squash s ověřenou hlavou, návrat na původní větev', async () => {
  const g = fakeGit(); const h = fakeGh(); const a = approval();
  const r = await run({ g, h, a });
  assert.equal(r.status, 'merged');
  assert.equal(r.url, `https://github.com/${REPO}/pull/501`);
  assert.deepEqual(g.calls.map((c) => c[0]), ['currentRef', 'createBranch', 'commitFiles', 'headSha', 'push', 'switchTo']);
  assert.deepEqual(g.calls[1], ['createBranch', BRANCH]);
  assert.deepEqual(g.calls[2], ['commitFiles', [FP], recordCommitMessage('mail')], 'only the named files, with "/" paths');
  assert.deepEqual(g.calls[4], ['push', BRANCH]);
  const create = h.calls.find((c) => c.method === 'POST' && c.path === '/pulls');
  assert.deepEqual([create.body.base, create.body.head], ['main', BRANCH]);
  assert.deepEqual(a.calls, [[RECORDS_APPROVAL_STEP, 501, SHA]], 'the approval is asked for the PR and its head');
  assert.deepEqual(merges(h).map((c) => c.body), [{ merge_method: 'squash', sha: SHA }], 'locked to the verified head');
  assert.deepEqual(g.calls.at(-1), ['switchTo', 'main'], 'back to the original branch');
});

test('B: repo nepovoluje auto-merge (bez branch protection) → přímé --squash se stejnou ověřenou hlavou', async () => {
  // No auto-merge in the port: the merge is always direct, after approval, locked to the head. A refusal leaves the PR open.
  const h = fakeGh({ mergeStatus: 405 });
  const r = await run({ h });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /merge refused \(HTTP 405\)/);
  assert.equal(merges(h).length, 1);
  assert.equal(merges(h)[0].body.sha, SHA);
});

test('B: v PR je cizí soubor → NIC se nesloučí (ani --auto), PR čeká a vrátí se původní větev', async () => {
  const g = fakeGit(); const a = approval();
  const h = fakeGh({ newPullFiles: [{ filename: FP, status: 'modified' }, { filename: 'other/index.ts', status: 'modified' }] });
  const r = await run({ g, h, a });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /file outside the allowed list/);
  assert.equal(merges(h).length, 0);
  assert.equal(a.calls.length, 0, 'no approval is consumed for a PR that failed the check');
  assert.deepEqual(g.calls.at(-1), ['switchTo', 'main']);
});

test('B: konflikt s masterem → čeká, nic se nesloučí', async () => {
  const h = fakeGh({ newPull: () => ({ mergeable: false }) });
  const r = await run({ h });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /conflict/);
  assert.equal(merges(h).length, 0);
});

test('16: push selže 2× a pak projde → PR pokračuje, 3 volání git push; selže 4× → failed, 4 volání, žádné 5.', async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  let n = 0;
  const g = fakeGit();
  const push = g.git.push;
  g.git.push = (...a) => { push(...a); n += 1; if (n <= 2) throw new Error('rejected'); };
  const ok = await run({ g, sleep });
  assert.notEqual(ok.status, 'failed');
  assert.equal(g.calls.filter((c) => c[0] === 'push').length, 3);
  assert.deepEqual(waits, [5000, 10000]);
  const g2 = fakeGit({ push: new Error('rejected') });
  const w2 = [];
  const bad = await run({ g: g2, sleep: async (ms) => { w2.push(ms); } });
  assert.equal(bad.status, 'failed');
  assert.equal(g2.calls.filter((c) => c[0] === 'push').length, 4);
  assert.deepEqual(w2, [5000, 10000, 20000]);
});

test('B: selže push → failed (PR neexistuje), původní větev se obnoví; selže sloučení obou způsobů → waiting s odkazem', async () => {
  const g1 = fakeGit({ push: new Error('rejected') });
  const h1 = fakeGh();
  const r1 = await run({ g: g1, h: h1 });
  assert.equal(r1.status, 'failed');
  assert.deepEqual(g1.calls.at(-1), ['switchTo', 'main']);
  assert.equal(names(h1).includes('POST /pulls'), false, 'no PR for an unpushed branch');
  const h2 = fakeGh({ mergeStatus: 403 });
  const r2 = await run({ h: h2 });
  assert.equal(r2.status, 'waiting');
  assert.equal(r2.url, `https://github.com/${REPO}/pull/501`);
});

test('BĚH Y: cesta B zapíše razítko brana/check-full (druh records) po pojistce a PŘED gh pr merge; Docs Verify nechá běhu v PR', async () => {
  const h = fakeGh();
  const r = await run({ h });
  assert.equal(r.status, 'merged');
  const iStatus = h.calls.findIndex((c) => c.method === 'POST' && c.path === `/statuses/${SHA}`);
  const iMerge = h.calls.findIndex((c) => c.method === 'PUT' && c.path.endsWith('/merge'));
  assert.ok(iStatus >= 0 && iStatus < iMerge, 'stamp before the merge');
  assert.equal(h.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/statuses/')).length, 1, 'Docs Verify is not written');
  assert.match(h.calls[iStatus].body.description, /jen otisky/);
});

test('BĚH Y protitest: razítko selže → nesloučí se (waiting); pojistka odmítne → razítko se nezapíše', async () => {
  const h1 = fakeGh({ statusStatus: 403 });
  const r = await run({ h: h1 });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /gate stamp not written/);
  assert.equal(merges(h1).length, 0);
  const h2 = fakeGh({ newPullFiles: [{ filename: FP, status: 'modified' }, { filename: 'other/index.ts', status: 'modified' }] });
  await run({ h: h2 });
  assert.equal(h2.calls.some((c) => c.method === 'POST' && c.path.startsWith('/statuses/')), false);
});

// New in the port (T2e3b).
test('sloučení bez schválení: PR zůstane otevřený, nic se nesloučí a razítko se nezapíše', async () => {
  const h = fakeGh(); const a = approval({ ok: false, code: 1, message: 'denied (code 1) level B' });
  const r = await run({ h, a });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /no approval: denied/);
  assert.equal(merges(h).length, 0);
  assert.equal(h.calls.some((c) => c.path.startsWith('/statuses/')), false);
  assert.equal(h.unexpected.length, 0);
});

test('data z PR: sha hlavy, větev a základ se ověřují; cizí hlava nebo jiná základní větev = čeká', async () => {
  for (const newPull of [() => ({ head: { ref: BRANCH, sha: 'not-a-sha', repo: { full_name: REPO } } }), () => ({ head: { ref: 'other', sha: SHA, repo: { full_name: REPO } } }),
    () => ({ head: { ref: BRANCH, sha: SHA, repo: { full_name: 'evil/fork' } } }), () => ({ base: { ref: 'release', repo: { full_name: REPO } } }), () => ({ draft: true }), () => ({ state: 'closed' })]) {
    const h = fakeGh({ newPull }); const a = approval();
    const r = await run({ h, a });
    assert.equal(r.status, 'waiting', JSON.stringify(newPull()));
    assert.equal(merges(h).length, 0);
    assert.equal(a.calls.length, 0);
  }
});

test('data z CLI: soubor mimo adresář otisků, špatné jméno codebase a prázdný seznam = chyba před jakýmkoli gitem', async () => {
  for (const [files, codebase] of [[['other/index.ts'], 'mail'], [['deploy/fingerprints/../x.json'], 'mail'], [['deploy/fingerprints/Mail.json'], 'mail'], [[FP], 'a b;c'], [[], 'mail'], [['-rf'], 'mail']]) {
    const g = fakeGit(); const h = fakeGh();
    const r = await run({ g, h, files, codebase });
    assert.equal(r.status, 'failed', JSON.stringify([files, codebase]));
    assert.equal(g.calls.length, 0);
    assert.equal(h.calls.length, 0);
  }
  assert.deepEqual(recordFileErrors([FP], DIR, 'mail'), []);
});

test('PR obsahuje jen přidání/úpravu: smazaný nebo přejmenovaný soubor se nesloučí', async () => {
  for (const f of [{ filename: FP, status: 'removed' }, { filename: FP, status: 'renamed', previous_filename: 'x.json' }]) {
    const h = fakeGh({ newPullFiles: [f] });
    const r = await run({ h });
    assert.equal(r.status, 'waiting');
    assert.equal(merges(h).length, 0);
  }
});

test('git/record-git: commit obsahuje JEN jmenované soubory (rozdělaná změna jiného souboru zůstane mimo), větev a push', () => {
  const { work, g } = cloneWithOrigin();
  const rg = makeRecordGit(work);
  writeFileSync(join(work, 'rec.json'), '{}'); writeFileSync(join(work, 'other.txt'), 'staged elsewhere'); g('add', 'other.txt');
  const before = rg.currentRef();
  rg.createBranch('deploy-records/local-x-1');
  rg.commitFiles(['rec.json'], 'record');
  rg.push('deploy-records/local-x-1');
  assert.deepEqual(g('show', '--name-only', '--format=', 'HEAD').split('\n'), ['rec.json']);
  assert.equal(g('rev-parse', 'origin/deploy-records/local-x-1'), g('rev-parse', 'HEAD'));
  rg.switchTo(before);
  assert.equal(rg.currentRef(), before);
  assert.throws(() => rg.createBranch('--force'), /not a safe git ref/);
  assert.throws(() => rg.commitFiles(['-A'], 'x'), /not a safe git path/);
  assert.throws(() => rg.push('a..b'), /not a safe git ref/);
});
