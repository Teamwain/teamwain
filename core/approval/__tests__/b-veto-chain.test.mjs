// Ported from <upstream> scripts/release/__tests__/b-veto-chain.test.mjs @ 8e2a265 (UPSTREAM.md); default branch `main`. The wiring self-test of captain scripts is not part of the core.
// VETO-B2-1 (#1013, recenze Chatu body 1–2): veto (`release-train/b-reject` nebo `failure` = Zamítnout) na KTERÉMKOLI prvku řetězu approvedChain
// včetně hlavy = neschváleno ve `verify` i v `tapStillValid`; PR s vetem nedostane žádost o klepnutí. Git skutečný (dočasné repo), GitHub falešný.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { tapStillValid, chainVeto, filterNeedsRequest } from '#core/approval/b-approval-pending.mjs';
import { bApprovalChainOk, B_CONTEXT, B_CREATOR, B_REJECT_CONTEXT } from '#core/approval/b-approval.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { cfg, BASE, REVIEW_KEY, status, reviewGh, repoWithPr, pullOf, KEY, SHA, OTHER, NOW, REPO, successFor } from './helpers.mjs';

const HOUR = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const veto = (ms = Date.now() - 2 * HOUR) => ({ context: B_REJECT_CONTEXT, state: 'failure', description: 'veto', created_at: iso(ms), creator: { login: 'pm-dispecer[bot]' } });
const rejected = (ms = Date.now() - 2 * HOUR) => ({ context: B_CONTEXT, state: 'failure', description: 'Zamítnuto klepnutím', created_at: iso(ms), creator: { login: B_CREATOR } });
/** Platné klepnutí pro `sha` před hodinou (tapStillValid počítá s Date.now()). */
const tapFor = (sha, n = 7) => successFor({ n, sha, at: Math.floor((Date.now() - HOUR) / 1000) });
/** Falešný GitHub: statusy po hlavách (`paginate` strict = jedna stránka); `seen` = přečtené hlavy. */
const statusGh = (byHead) => {
  const seen = [];
  return { repo: REPO, seen, async paginate(path, opts) {
    assert.equal(opts?.strict, true, 'statusy strict');
    const sha = /^\/commits\/([0-9a-f]{40})\/statuses$/.exec(path)?.[1];
    assert.ok(sha, path);
    seen.push(sha);
    return byHead[sha] ?? [];
  } };
};

test('bApprovalChainOk: schválení na rodiči + veto (b-reject / failure) na hlavě → ne; veto i na předku za schválením → ne (odolné vůči pořadí)', async () => {
  const run = (byHead, chain = [SHA, OTHER]) => bApprovalChainOk(statusGh(byHead), { key: KEY, n: 7, chain, now: NOW });
  assert.equal(await run({ [OTHER]: [successFor({ sha: OTHER })] }), true, 'bez veta: schválení předka platí pro odvozenou hlavu');
  assert.equal(await run({ [OTHER]: [successFor({ sha: OTHER })], [SHA]: [veto(NOW - HOUR)] }), false, 'b-reject na hlavě');
  assert.equal(await run({ [OTHER]: [successFor({ sha: OTHER })], [SHA]: [rejected(NOW - HOUR)] }), false, 'failure (Zamítnout) na hlavě');
  assert.equal(await run({ [SHA]: [successFor({ sha: SHA })], [OTHER]: [veto(NOW - 30 * HOUR)] }), false, 'veto na předku, schválení na hlavě');
  assert.equal(await run({ [SHA]: [successFor({ sha: SHA })], [OTHER]: [rejected(NOW - 30 * HOUR)] }), false, 'failure na předku');
  const gh = statusGh({ [SHA]: [successFor({ sha: SHA })] });
  assert.equal(await bApprovalChainOk(gh, { key: KEY, n: 7, chain: [SHA, OTHER], now: NOW }), true);
  assert.deepEqual(gh.seen, [SHA, OTHER], 'veto se hledá na VŠECH prvcích, i když hlava sama schválená je');
  assert.equal(await run({ [SHA]: [successFor({ sha: SHA })] }, []), false, 'prázdný řetěz');
  assert.equal(await bApprovalChainOk(gh, { key: '', n: 7, chain: [SHA], now: NOW }), false, 'bez klíče');
  await assert.rejects(() => bApprovalChainOk({ repo: REPO, paginate: async () => { throw new Error('HTTP 502'); } }, { key: KEY, n: 7, chain: [SHA], now: NOW }), /HTTP 502/);
});

/** feat: P (odklepnuté) → čistý merge masteru = hlava. Vrací { git, parent, head }. */
function scenario() {
  const dir = mkdtempSync(join(tmpdir(), 'b-veto-chain-'));
  const git = makeGit(dir, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });
  const commit = (f, m) => { writeFileSync(join(dir, f), `${m}\n`); git(['add', '-A']); git(['commit', '-q', '-m', m]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', BASE]);
  commit('a.txt', 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const parent = commit('feature.txt', 'pr');
  git(['checkout', '-q', BASE]);
  commit('other.txt', 'master');
  git(['checkout', '-q', 'feat']);
  git(['merge', '-q', '--no-edit', BASE]);
  return { git, parent, head: git(['rev-parse', 'HEAD']).stdout.trim(), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('tapStillValid + chainVeto (b_request): schválení na rodiči + b-reject / failure na hlavě → klepnutí neplatí a žádost se neposílá', async () => {
  const sc = scenario();
  try {
    const args = (byHead) => ({ gh: statusGh(byHead), git: sc.git, key: KEY, n: 7, sha: sc.head, base: `refs/heads/${BASE}` });
    const ok = { [sc.parent]: [tapFor(sc.parent)] };
    assert.equal(await tapStillValid(args(ok)), true, 'bez veta platí odvozeně');
    assert.equal(await chainVeto(args(ok)), '', 'bez veta žádný důvod');
    for (const [name, v] of [['b-reject', veto()], ['failure', rejected()]]) {
      const byHead = { ...ok, [sc.head]: [v] };
      assert.equal(await tapStillValid(args(byHead)), false, `${name} na hlavě`);
      assert.match(await chainVeto(args(byHead)), name === 'b-reject' ? /veto \(release-train\/b-reject\)/ : /zamítnuto \(failure/, `${name}: důvod pro souhrn`);
      assert.notEqual(await chainVeto(args({ [sc.parent]: [tapFor(sc.parent), v] })), '', `${name} na rodiči (v řetězu)`);
    }
  } finally { sc.cleanup(); }
});

test('verify (reviewPr + bApprovalChainOk jako v captain-review.mjs): schválení na rodiči + b-reject / failure na odvozené hlavě → odloženo', async () => {
  const r = repoWithPr();
  try {
    r.git(['checkout', '-q', BASE]);
    r.commit({ 'other.md': 'm\n' }, 'master 1');
    r.git(['checkout', '-q', 'feat']);
    r.git(['merge', '-q', '--no-edit', BASE]);
    const derived = r.git(['rev-parse', 'HEAD']).stdout.trim();
    r.git(['update-ref', `refs/remotes/origin/${BASE}`, BASE]);
    const BAD = { level: 'B', reasons: ['scripts/ops/x.mjs patří mezi citlivé cesty (scripts/ops/**)'] };
    const ctx = (byHead) => {
      const sgh = statusGh(byHead);
      return { gh: reviewGh({ commits: [r.x, derived], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(derived) }), git: r.git, cfg: { ...cfg, riskB: { requireTap: true } },
        defaultBranch: BASE, key: REVIEW_KEY, planRisk: { 7: 'B' }, riskConfig: {}, computeRisk: async () => BAD, tapOk: (num, chain) => bApprovalChainOk(sgh, { key: KEY, n: num, chain }) };
    };
    const ok = { [r.x]: [tapFor(r.x)] };
    assert.deepEqual(Object.values((({ kind, tapped }) => ({ kind, tapped }))(await reviewPr(ctx(ok), 7))), ['accept', true], 'bez veta odvozeně projde');
    for (const v of [veto(), rejected()]) {
      const d = await reviewPr(ctx({ ...ok, [derived]: [v] }), 7);
      assert.equal(d.kind, 'defer', v.context);
      assert.match(d.reason, /čeká na schválení B/);
    }
  } finally { r.cleanup(); }
});

test('filterNeedsRequest (plán → b_request): hlava s b-reject nebo failure žádost nedostane; bez veta ano; ruční běh beze změny', async () => {
  const prs = [{ number: 1, head: SHA }, { number: 2, head: OTHER }];
  const statusesOf = (byHead) => async (sha) => byHead[sha] ?? [];
  assert.deepEqual((await filterNeedsRequest(prs, { statusesOf: statusesOf({ [SHA]: [veto(NOW - HOUR)] }), now: NOW })).map((p) => p.number), [2]);
  assert.deepEqual((await filterNeedsRequest(prs, { statusesOf: statusesOf({ [OTHER]: [rejected(NOW - HOUR)] }), now: NOW })).map((p) => p.number), [1]);
  assert.deepEqual((await filterNeedsRequest(prs, { statusesOf: statusesOf({}), now: NOW })).map((p) => p.number), [1, 2]);
});
