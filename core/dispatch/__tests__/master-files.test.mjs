// New in the port (T2l1b): master-files.mjs (upstream tests it indirectly in opravar-k-chatu / dispatcher tests of other slices). Stub GitHub client, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { fileExistsOf, loadMasterFiles, loadOpenIssues, loadSnapshotTail, localExists } from '../master-files.mjs';
import { FIXTURE_PROJECT } from './dispatch-helpers.mjs';

const wq = loadWorkQueue(FIXTURE_PROJECT);

test('loadMasterFiles: tree → Set; the ref goes to the loader; error / empty tree = null + a note (never throws)', async () => {
  const seen = [];
  const ok = await loadMasterFiles({}, { ref: 'main', loadTree: async (gh, ref) => { seen.push(ref); return ['a.txt', 'dir/b.txt']; } });
  assert.deepEqual([...ok.masterFiles], ['a.txt', 'dir/b.txt']);
  assert.equal(ok.masterFilesError, null);
  assert.deepEqual(seen, ['main']);
  for (const loadTree of [async () => [], async () => { throw new Error('strom masteru je zkrácený'); }, async () => null]) {
    const r = await loadMasterFiles({}, { loadTree });
    assert.equal(r.masterFiles, null);
    assert.match(r.masterFilesError, /strom masteru nejde použít/);
  }
});

test('fileExistsOf: master tree when present, otherwise the local fallback', () => {
  assert.equal(fileExistsOf({ masterFiles: new Set(['a']) })('a'), true);
  assert.equal(fileExistsOf({ masterFiles: new Set(['a']) })('b'), false);
  assert.equal(fileExistsOf({ masterFiles: null }, () => 'fallback')('x'), 'fallback');
  assert.equal(localExists('teamwain.config.json', FIXTURE_PROJECT), true);
  assert.equal(localExists('nope.json', FIXTURE_PROJECT), false);
});

test('loadSnapshotTail: recent PRs, captain facts (read error = captain.error) and master files', async () => {
  const calls = [];
  const gh = { call: async (method, path) => {
    calls.push(path);
    if (path.startsWith('/pulls')) return [{ number: 5, body: null, created_at: 'c', merged_at: null, labels: [{ name: 'x' }], head: { sha: 'a'.repeat(40) } }];
    const e = new Error('nope'); e.status = 403; throw e;
  } };
  const cfg = { captain: { workflow: 'captain.yml' } };
  const tail = await loadSnapshotTail(gh, { cfg, train: { labels: { ready: 'ready' } }, prs: [{ labels: ['ready'] }, { labels: [] }], ref: 'main', loadTree: async () => ['f'] });
  assert.deepEqual(tail.recentPrs[0], { number: 5, body: '', created_at: 'c', merged_at: null, labels: ['x'], head: { sha: 'a'.repeat(40) }, comments: [] });
  assert.equal(tail.captain.readyCount, 1);
  assert.equal(tail.captain.lastRunAt, null);
  assert.match(tail.captain.error, /HTTP 403/);
  assert.deepEqual([...tail.masterFiles], ['f']);
  assert.ok(calls.some((c) => c.includes('captain.yml')));
});

test('loadOpenIssues: comments only for active states; PRs are filtered out', async () => {
  const lab = (n) => ({ number: n, labels: [{ name: n === 1 ? wq.labels.state.pripraveno : 'other' }], body: '' });
  const paged = [];
  const gh = {
    paginate: async (path) => { paged.push(path); return path.includes('/comments') ? [{ body: 'c' }] : [lab(1), lab(2), { ...lab(3), pull_request: {} }]; },
    call: async () => { throw new Error('unused'); },
  };
  const { issues, closedOrMerged } = await loadOpenIssues(gh, wq);
  assert.deepEqual(issues.map((i) => i.number), [1, 2]);
  assert.equal(issues[0].comments.length, 1);
  assert.deepEqual(issues[1].comments, []);
  assert.equal(closedOrMerged.size, 0);
  assert.ok(paged[0].includes(encodeURIComponent(wq.labels.prompt)));
});
