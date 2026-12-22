// T2c2b2 (port wiring, checklist item 1): the project's conflict `allowlist` and `stavPaths` reach every place that derives a head from the reviewed SHA —
// verifyReview / reviewPr, approvedChain, tapStillValid, chainVeto. Without them a hand-resolved (same-patch) head never passes (fix T2r2) — wired, not weakened.
// Real temp git repo (default branch `main`, feature branch), fake GitHub, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { approvedChain, B_CONTEXT } from '#core/approval/b-approval.mjs';
import { tapStillValid, chainVeto } from '#core/approval/b-approval-pending.mjs';
import { cfg, REVIEW_KEY, KEY, status, reviewGh, pullOf, BASE } from './helpers.mjs';

const BASE_REF = `refs/remotes/origin/${BASE}`;
const LIST = 'src/list.txt';
const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const ALLOW = [{ pattern: 'deploy/fingerprints/**', strategy: 'master' }];
const lines = (...l) => `${l.join('\n')}\n`;

/** main + feat (X changes l3), main then changes l2 (adjacent line → conflict); `h` = the merge of main into feat resolved BY HAND keeping both sides (same patch). */
function scenario() {
  const dir = mkdtempSync(join(tmpdir(), 'allowlist-wiring-'));
  const git = makeGit(dir, ID);
  const write = (files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); } };
  const commit = (files, msg) => { write(files); git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', BASE]);
  git(['config', 'core.autocrlf', 'false']);
  commit({ [LIST]: lines('l1', 'l2', 'l3', 'l4', 'l5') }, 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const x = commit({ [LIST]: lines('l1', 'l2', 'l3-pr', 'l4', 'l5') }, 'pr');
  git(['checkout', '-q', BASE]);
  commit({ [LIST]: lines('l1', 'l2-main', 'l3', 'l4', 'l5') }, 'main moved');
  git(['update-ref', BASE_REF, BASE]);
  git(['checkout', '-q', 'feat']);
  assert.equal(git(['merge', '-q', '--no-edit', BASE], { allowFail: true }).code, 1, 'merge of main must conflict');
  write({ [LIST]: lines('l1', 'l2-main', 'l3-pr', 'l4', 'l5') });
  git(['add', '-A']);
  git(['commit', '-q', '--no-edit']);
  const h = git(['rev-parse', 'HEAD']).stdout.trim();
  return { git, x, h, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const reviewArgs = (sc, extra = {}) => ({
  gh: reviewGh({ commits: [sc.x], statuses: { [sc.x]: [status(sc.x)] }, pull: pullOf(sc.h) }), git: sc.git, cfg: { ...cfg, riskB: { requireTap: false } },
  defaultBranch: BASE, key: REVIEW_KEY, planRisk: { 7: 'A' }, riskConfig: {}, computeRisk: async () => ({ level: 'A', reasons: ['ok'] }), vetoOk: undefined, ...extra,
});

test('reviewPr: allowlist předaný volajícím → ručně vyřešená hlava (same-patch) projde; bez něj změněno po review', async () => {
  const sc = scenario();
  try {
    const withAllow = await reviewPr(reviewArgs(sc, { allowlist: ALLOW }), 7);
    assert.equal(withAllow.kind, 'accept');
    assert.equal(withAllow.via, 'derived');
    const without = await reviewPr(reviewArgs(sc), 7);
    assert.equal(without.kind, 'reject', 'bez allowlistu žádná úleva (fail closed)');
    assert.equal(without.rejectKind, 'changed');
  } finally { sc.cleanup(); }
});

test('approvedChain: allowlist / stavPaths se předají do derivationStep (řetěz projde přes same-patch merge); bez nich řetěz končí na hlavě', () => {
  const sc = scenario();
  try {
    assert.deepEqual(approvedChain(sc.git, sc.h, { base: BASE_REF }), [sc.h]);
    assert.deepEqual(approvedChain(sc.git, sc.h, { base: BASE_REF, allowlist: ALLOW }), [sc.h, sc.x]);
    assert.deepEqual(approvedChain(sc.git, sc.h, { base: BASE_REF, allowlist: ALLOW, stavPaths: [] }), [sc.h, sc.x]);
  } finally { sc.cleanup(); }
});

test('chainVeto: veto na předku hlavy se najde jen když řetěz přes allowlist projde (allowlist se do approvedChain předává)', async () => {
  const sc = scenario();
  try {
    const reject = { context: B_CONTEXT, state: 'failure', description: 'x', created_at: '2026-10-20T10:00:00Z', creator: { login: 'github-actions[bot]' } };
    const gh = reviewGh({ statuses: { [sc.x]: [reject] } });
    assert.ok(!(await chainVeto({ gh, git: sc.git, sha: sc.h, base: BASE_REF })), 'bez allowlistu se předek nečte');
    assert.ok(await chainVeto({ gh, git: sc.git, sha: sc.h, base: BASE_REF, allowlist: ALLOW }), 's allowlistem se veto na předku najde');
  } finally { sc.cleanup(); }
});

test('tapStillValid: allowlist / stavPaths se předají do řetězu — statusy předka se čtou jen s nimi', async () => {
  const sc = scenario();
  try {
    const asked = [];
    const gh = { ...reviewGh({}), async paginate(path) { asked.push(path.match(/commits\/([0-9a-f]{40})/)?.[1]); return []; } };
    await tapStillValid({ gh, git: sc.git, key: KEY, n: 7, sha: sc.h, base: BASE_REF });
    assert.ok(!asked.includes(sc.x));
    asked.length = 0;
    await tapStillValid({ gh, git: sc.git, key: KEY, n: 7, sha: sc.h, base: BASE_REF, allowlist: ALLOW });
    assert.ok(asked.includes(sc.x), 'předek (zrevidované SHA) je v řetězu');
  } finally { sc.cleanup(); }
});
