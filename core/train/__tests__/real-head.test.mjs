// Ported from <upstream> scripts/ops/__tests__/head-facts.test.mjs (PR-STAV-1A, #1004) - only the `resolveRealHead` part. No network: GitHub is an injected dictionary.
// POUCENI(#1004): unclear / API error = strict [H] - the tests below guard that the heuristic never "derives" more than it should.
// Port change: the default branch is a REQUIRED option (`defaultBranch`, here `main`); a missing one throws.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRealHead, MAX_MERGE_STEPS } from '#core/train/real-head.mjs';

const sha = (c) => c.repeat(40);
const H = sha('1'); const X = sha('2'); const M = sha('3'); const Y = sha('4'); const F = sha('5');
const commit = (s, date, parents) => ({ sha: s, commit: { committer: { date } }, parents: parents.map((p) => ({ sha: p })) });
const DB = { defaultBranch: 'main' };

/** Fake client: commits = { sha: commit }, onMaster = Set of SHAs that are ancestors of the default branch; fail = SHAs whose query throws. */
function fakeGh({ commits, onMaster = new Set(), fail = new Set(), status = null, files = null }) {
  const calls = [];
  return {
    calls,
    call: async (method, path) => {
      calls.push(path);
      let m;
      if ((m = path.match(/^\/commits\/([0-9a-f]{40})$/))) { if (fail.has(m[1]) || !commits[m[1]]) throw Object.assign(new Error('HTTP 404'), { status: 404 }); return commits[m[1]]; }
      if ((m = path.match(/^\/compare\/([0-9a-f]{40})\.\.\.main$/))) {
        if (fail.has(`cmp:${m[1]}`)) throw Object.assign(new Error('HTTP 502'), { status: 502 });
        return onMaster.has(m[1]) ? { status: status ?? 'ahead', behind_by: 0 } : { status: 'diverged', behind_by: 2 };
      }
      // #1583: merge-base compare of both sides (`<P2>...<P1>` = branch side, `<P1>...<P2>` = default-branch side); default = disjoint files (clean merge).
      if ((m = path.match(/^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/))) {
        if (files) return files(m[1], m[2]);
        return { files: [{ filename: `side-${m[2].slice(0, 4)}.txt` }] };
      }
      throw new Error(`unexpected call ${path}`);
    },
  };
}
const pr = { head: { sha: H } };

describe('resolveRealHead', () => {
  // parity: merge masteru → acceptShas [H, X], datum X; headCommit ušetří první GET
  test('merge of the default branch -> [H, X], date of X; headCommit saves the first GET', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, M]), [X]: commit(X, '2026-11-06T09:09:53Z', [Y]) };
    const gh = fakeGh({ commits, onMaster: new Set([M]) });
    const r = await resolveRealHead(gh, pr, { ...DB, headCommit: commits[H] });
    assert.deepEqual(r, { shas: [H, X], date: '2026-11-06T09:09:53Z', derived: true });
    assert.equal(gh.calls.filter((p) => p === `/commits/${H}`).length, 0);
    assert.equal(gh.calls.length, 4, '<= 4 calls for a PR with one merge of the default branch (onMaster + 2x compare of the sides, #1583)');
  });
  // parity: compare `identical` (master se od merge nehnul) taky platí
  test('compare `identical` (the default branch did not move since the merge) counts too', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, M]), [X]: commit(X, '2026-11-06T09:00:00Z', [Y]) };
    const r = await resolveRealHead(fakeGh({ commits, onMaster: new Set([M]), status: 'identical' }), pr, DB);
    assert.deepEqual(r.shas, [H, X]);
  });
  // parity: compare `behind` (2. rodič NENÍ předkem masteru) → strikt
  test('compare `behind` (the 2nd parent is NOT an ancestor of the default branch) -> strict', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, M]), [X]: commit(X, '2026-11-06T09:00:00Z', [Y]) };
    const gh = { call: async (m, p) => (p.startsWith('/compare/') ? { status: 'behind', behind_by: 3 } : commits[p.split('/')[2]]) };
    assert.deepEqual((await resolveRealHead(gh, pr, DB)).shas, [H]);
  });
  // parity: 2. rodič mimo master → jen [H] s datem H
  test('2nd parent outside the default branch -> only [H] with the date of H', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, F]), [X]: commit(X, '2026-11-06T09:00:00Z', [Y]) };
    assert.deepEqual(await resolveRealHead(fakeGh({ commits, onMaster: new Set([M]) }), pr, DB), { shas: [H], date: '2026-11-06T10:50:00Z', derived: false });
  });
  // parity: 1 rodič (běžný commit) → jen [H]
  test('1 parent (an ordinary commit) -> only [H]', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X]) };
    assert.deepEqual((await resolveRealHead(fakeGh({ commits }), pr, DB)).shas, [H]);
  });
  // parity: > 5 merge masteru za sebou → strikt; přesně 5 → odvozeno
  test('> 5 merges of the default branch in a row -> strict; exactly 5 -> derived', async () => {
    // n merges in a row (H = the first), then an ordinary commit X.
    const chain = (n) => {
      const s = Array.from({ length: n + 1 }, (_, i) => (i === 0 ? H : i.toString(16).padStart(40, 'a')));
      const commits = {};
      for (let i = 0; i < n; i += 1) commits[s[i]] = commit(s[i], `2026-11-06T10:${String(50 - i).padStart(2, '0')}:00Z`, [s[i + 1], M]);
      commits[s[n]] = commit(s[n], '2026-11-06T09:00:00Z', [Y]);
      return { commits, s };
    };
    const five = chain(MAX_MERGE_STEPS);
    const ok = await resolveRealHead(fakeGh({ commits: five.commits, onMaster: new Set([M]) }), pr, DB);
    assert.equal(ok.derived, true);
    assert.equal(ok.shas.length, MAX_MERGE_STEPS + 1);
    const six = chain(MAX_MERGE_STEPS + 1);
    assert.deepEqual((await resolveRealHead(fakeGh({ commits: six.commits, onMaster: new Set([M]) }), pr, DB)).shas, [H]);
  });
  // parity: chyba API (commit X, compare) → strikt; headCommit bez dat a chyba → [H]
  test('API error (commit X, compare) -> strict; headCommit without dates and an error -> [H]', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, M]), [X]: commit(X, '2026-11-06T09:00:00Z', [Y]) };
    assert.deepEqual((await resolveRealHead(fakeGh({ commits, onMaster: new Set([M]), fail: new Set([X]) }), pr, DB)).shas, [H]);
    assert.deepEqual((await resolveRealHead(fakeGh({ commits, onMaster: new Set([M]), fail: new Set([`cmp:${M}`]) }), pr, DB)).shas, [H]);
    const r = await resolveRealHead(fakeGh({ commits: {}, fail: new Set([H]) }), pr, DB);
    assert.deepEqual(r, { shas: [H], date: null, derived: false });
  });
  // parity: neplatná SHA hlavy → prázdné acceptShas (nic se nespustí)
  test('invalid head SHA -> empty list (nothing runs)', async () => {
    assert.deepEqual((await resolveRealHead(fakeGh({ commits: {} }), { head: { sha: 'abc' } }, DB)).shas, []);
  });
  test('the merge is not clean (both sides touch the same file) -> strict (#1583)', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, M]), [X]: commit(X, '2026-11-06T09:00:00Z', [Y]) };
    const r = await resolveRealHead(fakeGh({ commits, onMaster: new Set([M]), files: () => ({ files: [{ filename: 'same.txt' }] }) }), pr, DB);
    assert.deepEqual(r.shas, [H]);
    assert.equal(r.derived, false);
  });
  // Port change: no `master` default - a missing / invalid default branch is an error, never a guess.
  test('missing or invalid defaultBranch -> error (no default of "master")', async () => {
    const gh = fakeGh({ commits: {} });
    for (const opts of [undefined, {}, { defaultBranch: '' }, { defaultBranch: '--x' }, { defaultBranch: 'a..b' }, { defaultBranch: 42 }]) {
      await assert.rejects(() => resolveRealHead(gh, pr, opts), /defaultBranch is required/);
    }
    assert.equal(gh.calls.length, 0);
  });
  test('the default branch name goes into the compare path (and is URL-encoded)', async () => {
    const commits = { [H]: commit(H, '2026-11-06T10:50:00Z', [X, M]), [X]: commit(X, '2026-11-06T09:00:00Z', [Y]) };
    const gh = fakeGh({ commits, onMaster: new Set([M]) });
    await resolveRealHead(gh, pr, { defaultBranch: 'release/1' });
    assert.ok(gh.calls.some((p) => p === `/compare/${M}...release%2F1`), JSON.stringify(gh.calls));
  });
});
