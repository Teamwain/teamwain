// Review of PR #56: the content guard of upstream `inspectRecordsPr` (lib/records-guard.mjs) runs before the stamp and the merge of a
// record PR; `mergeable` must be true (null = wait, then not merged); the PR head must be the commit this run pushed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { openAndMergeRecordPr } from '../lib/record-pr.mjs';
import { fingerprintProblems, mergeableProblems } from '../lib/records-guard.mjs';

const SHA = 'c'.repeat(40);
const FP = 'deploy/fingerprints/mail.json';
const DIR = 'deploy/fingerprints';
const GOOD = { commit: 'a'.repeat(40), recordedAt: '2026-10-11T08:05:09.000Z', codebase: 'mail', format: 3, functions: { fnA: 'ab12cd34' } };
const git = (head = SHA) => ({ currentRef: () => 'main', headSha: () => head, createBranch() {}, commitFiles() {}, push() {}, switchTo() {} });
const run = ({ content = JSON.stringify(GOOD), newPull, head } = {}) => {
  const f = fakeGithub({ newPullFiles: [{ filename: FP, status: 'modified' }], contents: { [SHA]: { [FP]: content } }, ...(newPull ? { newPull } : {}) });
  const gh = ghClient({ token: 't', repo: 'o/r', fetchImpl: f.fetchImpl, retries: 0 });
  const approve = async () => ({ ok: true, code: 0, message: '' });
  return openAndMergeRecordPr({ git: git(head), gh, requireApproval: approve, files: [FP], fingerprintsDir: DIR, codebase: 'mail', base: 'main', log: () => {}, sleep: async () => {}, waitMs: [1, 1] })
    .then((r) => ({ r, merges: f.calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/merge')), stamps: f.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/statuses')) }));
};

test('obsah souboru záznamu se kontroluje před razítkem i sloučením (libovolný obsah jmenovaného souboru neprojde)', async () => {
  for (const bad of ['not json', JSON.stringify({ ...GOOD, codebase: 'other' }), JSON.stringify({ ...GOOD, functions: { fnA: 'x;rm' } }), JSON.stringify({ ...GOOD, format: 2 }), '']) {
    const { r, merges, stamps } = await run({ content: bad });
    assert.equal(r.status, 'waiting', bad);
    assert.equal(merges.length + stamps.length, 0, bad);
  }
  assert.equal((await run()).r.status, 'merged');
});

test('mergeable null = čeká a znovu čte; zůstane-li neznámé, nesloučí se (upstream mergeable !== true)', async () => {
  const { r, merges } = await run({ newPull: () => ({ mergeable: null }) });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /has not decided yet/);
  assert.equal(merges.length, 0);
  assert.deepEqual(mergeableProblems(true), []);
});

test('hlava PR jiná než commit pushnutý tímto během = nesloučí se', async () => {
  const { r, merges } = await run({ head: 'e'.repeat(40) });
  assert.equal(r.status, 'waiting');
  assert.match(r.reasons.join(), /not the commit pushed by this run/);
  assert.equal(merges.length, 0);
});

test('fingerprintProblems: jméno souboru = codebase, hex otisky, ISO čas, 40znakový commit', () => {
  assert.deepEqual(fingerprintProblems(FP, JSON.stringify(GOOD), DIR), []);
  assert.equal(fingerprintProblems(FP, JSON.stringify({ ...GOOD, commit: 'HEAD', recordedAt: 'včera' }), DIR).length, 2);
});
