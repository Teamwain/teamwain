// New tests for T2c2a: the security core of approval (HMAC binding, TTL, trusted actor, fail closed without a channel) and the
// config-driven parts (default branch, trust.actors). No upstream counterpart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import approveNone from '#adapters/approve-none/index.mjs';
import { assertApproveAdapter, probeApproveAdapter } from '#core/adapters/contract.mjs';
import {
  bMark, bOkMark, newNonce, checkPending, checkApproved, requestApprovals, applyTap, B_TTL_MS, B_OK_TTL_MS, B_REJECT_CONTEXT, B_CONTEXT, UNSENT_DESCRIPTION,
} from '#core/approval/b-approval.mjs';
import { reviewMark, checkRecord, isTrustedActor, baseRef, reviewDescription, REVIEW_CONTEXT } from '#core/approval/review-record.mjs';
import { nonceMark, checkApprovalStatus, pendingDescription as wfPending, APPROVAL_CONTEXT, APPROVAL_TTL_MS } from '#core/approval/workflows-approval.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { KEY, SHA, OTHER, NONCE, RNONCE, RUN, NOW, T, CFG, REPO, AT, TAP_RUN, OK_MARK, BASE, OWNER, BOT, REVIEW_KEY, TRUST, pendingFor, success, pullOf, reviewGh } from './helpers.mjs';

test('B pending: a mark does not verify after a change of SHA, PR number, nonce, run or issue time', () => {
  const st = [pendingFor()];
  const ok = (over = {}) => checkPending(st, { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve', ...over }, { now: NOW });
  assert.equal(ok().ok, true);
  for (const over of [{ sha: OTHER }, { n: 8 }, { nonce: 'M'.repeat(22) }, { nonce: RNONCE }, { key: 'x'.repeat(32) }]) assert.equal(ok(over).ok, false, JSON.stringify(over));
  const tampered = [pendingFor({}, { description: pendingFor().description.replace(`t=${T}`, `t=${T + 60}`) })];
  assert.equal(checkPending(tampered, { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: NOW }).ok, false);
});

test('B approval ok= mark is bound to PR number and SHA', () => {
  const at = (over = {}) => checkApproved([success()], { key: KEY, n: 7, sha: SHA, repo: REPO, now: NOW, ...over });
  assert.equal(at().ok, true);
  assert.equal(at({ n: 8 }).ok, false);
  assert.equal(at({ sha: OTHER }).ok, false);
  assert.equal(at({ key: 'x'.repeat(32) }).ok, false);
});

test('VETO-B2-1: ok= expires 24 h after the tap (AT) and is not valid from the future', () => {
  const at = (now) => checkApproved([success()], { key: KEY, n: 7, sha: SHA, repo: REPO, now });
  assert.equal(at(AT * 1000 + B_OK_TTL_MS).ok, true);
  assert.match(at(AT * 1000 + B_OK_TTL_MS + 1).reason, /24 h/);
  assert.match(at(AT * 1000 - 6 * 60 * 1000).reason, /budoucnosti/);
});

test('VETO-B2-1: ok= from another tap run does not pass (mark, target_url and r= must name the same run)', () => {
  const at = (st) => checkApproved([st], { key: KEY, n: 7, sha: SHA, repo: REPO, now: NOW });
  assert.equal(at(success({ target_url: `https://github.com/${REPO}/actions/runs/5152` })).ok, false, 'target_url of another run');
  assert.equal(at(success({ description: success().description.replace(` r=${TAP_RUN} `, ' r=5152 ') })).ok, false, 'r= of another run does not fit the mark');
  assert.equal(at(success({ target_url: `https://github.com/evil/other/actions/runs/${TAP_RUN}` })).ok, false, 'run of another repo');
  assert.equal(at(success({ description: `Schváleno klepnutím · ok=${OK_MARK}` })).ok, false, 'old shape without r= / at= is void');
});

test('VETO-B2-1: a b-reject status or a failure in the approval context vetoes any approval, and later statuses cancel it', () => {
  const chk = (list) => checkApproved(list, { key: KEY, n: 7, sha: SHA, repo: REPO, now: NOW });
  assert.match(chk([success(), { context: B_REJECT_CONTEXT, state: 'success' }]).reason, /veto/);
  assert.match(chk([success(), success({ state: 'failure' })]).reason, /zamítnuto/);
  assert.match(chk([success(), pendingFor({}, { created_at: new Date(NOW).toISOString() })]).reason, /stav pending|po klepnutí/, 'a newer request cancels the tap');
});

test('B pending: an expired request (TTL 24 h from the issue time) does not pass', () => {
  const at = (ms) => checkPending([pendingFor()], { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: ms });
  assert.equal(at(T * 1000 + B_TTL_MS).ok, true);
  assert.match(at(T * 1000 + B_TTL_MS + 1).reason, /vypršela/);
});

test('workflows approval: mark bound to SHA / PR / nonce / time; TTL; closed request does not pass', () => {
  const t = Math.floor(NOW / 1000);
  const pend = (over = {}) => ({ context: APPROVAL_CONTEXT, state: 'pending', creator: { login: BOT }, created_at: new Date(NOW).toISOString(), description: wfPending({ t, mark: nonceMark(KEY, { n: 7, sha: SHA, nonce: NONCE, t }) }), ...over });
  const ok = (input = {}, now = NOW) => checkApprovalStatus([pend()], { key: KEY, n: 7, sha: SHA, nonce: NONCE, ...input }, { now });
  assert.equal(ok().ok, true);
  for (const input of [{ sha: OTHER }, { n: 8 }, { nonce: 'M'.repeat(22) }]) assert.equal(ok(input).ok, false, JSON.stringify(input));
  assert.match(ok({}, NOW + APPROVAL_TTL_MS + 1000).reason, /vypršela/);
  assert.equal(checkApprovalStatus([pend({ state: 'success' })], { key: KEY, n: 7, sha: SHA, nonce: NONCE }, { now: NOW }).ok, false);
});

test('review record: mark bound to PR / SHA / login; actor outside trust.actors is refused; empty trust.actors = nobody', () => {
  const rec = (over = {}, trust = TRUST, ctx = {}) => checkRecord({
    context: REVIEW_CONTEXT, state: 'success', creator: { login: BOT },
    description: reviewDescription({ login: OWNER, mark: reviewMark(REVIEW_KEY, { n: 7, sha: SHA, login: OWNER }) }), ...over,
  }, { n: 7, sha: SHA, key: REVIEW_KEY, trust, ...ctx });
  assert.equal(rec().ok, true);
  assert.equal(rec({}, TRUST, { sha: OTHER }).ok, false, 'other SHA');
  assert.equal(rec({}, TRUST, { n: 8 }).ok, false, 'other PR');
  assert.match(rec({}, { actors: ['someone-else'] }).reason, /není v trust\.actors/);
  for (const trust of [{ actors: [] }, {}, null]) assert.match(rec({}, trust).reason, /není v trust\.actors/);
  for (const trust of [{ actors: [] }, {}, undefined, null]) assert.equal(isTrustedActor(OWNER, trust), false);
  assert.throws(() => reviewMark('short', { n: 7, sha: SHA, login: OWNER }), /kratší než 32/);
});

test('approve-none: contract holds, the request stays UNSENT and nothing is approved (fail closed)', async () => {
  await probeApproveAdapter(assertApproveAdapter(approveNone, 'none'));
  assert.deepEqual(await approveNone.deliver({ kind: 'b', items: [], tokens: {} }), { sent: false, error: 'no approval channel' });
  assert.equal(approveNone.parseResponse('bap:' + NONCE + ':7'), null);
  const posted = [];
  const gh = {
    repo: 'acme/demo', posted,
    async call(method, path, body) {
      if (method === 'GET' && path === '/pulls/7') return { state: 'open', head: { sha: SHA } };
      if (method === 'POST' && path.startsWith('/statuses/')) { posted.push(body); return {}; }
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
  const r = await requestApprovals(gh, [{ n: 7, sha: SHA, what: 'x', verdict: 'v' }], { key: KEY, runId: RUN, deliver: approveNone.deliver, now: NOW });
  assert.equal(r.status, 'unsent');
  assert.deepEqual(posted.map((p) => [p.state, p.context]), [['pending', B_CONTEXT], ['error', B_CONTEXT]]);
  assert.equal(posted[1].description, UNSENT_DESCRIPTION);
  const afterwards = [{ ...posted[1], created_at: new Date(NOW).toISOString(), creator: { login: BOT } }, { ...posted[0], created_at: new Date(NOW).toISOString(), creator: { login: BOT } }];
  assert.equal(checkApproved(afterwards, { key: KEY, n: 7, sha: SHA }).ok, false, 'nothing is approved');
  assert.equal(checkPending(afterwards, { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: NOW }).ok, false, 'the unsent request cannot be tapped');
});

test('applyTap with a parsed-nothing channel response never writes a status', async () => {
  const gh = { repo: 'acme/demo', async call() { assert.fail('no GitHub call expected'); }, async paginate() { assert.fail('no GitHub call expected'); } };
  const r = await applyTap(gh, CFG, { action: 'approve', prs: [], run: RUN, nonce: NONCE, key: KEY, now: NOW });
  assert.deepEqual(r, { done: [], labeled: [], dropped: [] });
});

test('newNonce: 22 chars of base64url, never repeats', () => {
  const a = newNonce();
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(a, newNonce());
});

test('default branch comes from config: baseRef and reviewPr use it (not a hard-coded master)', async () => {
  assert.equal(baseRef('main'), 'refs/remotes/origin/main');
  assert.equal(baseRef('trunk'), 'refs/remotes/origin/trunk');
  const make = (pull) => ({ gh: reviewGh({ pull }), git: () => ({ code: 1, stdout: '' }), cfg: { labels: CFG.labels, trust: TRUST }, key: REVIEW_KEY });
  const onMaster = await reviewPr({ ...make(pullOf(SHA, { base: { ref: 'master' } })), defaultBranch: BASE }, 7);
  assert.deepEqual([onMaster.kind, onMaster.reason], ['skip', `základ není ${BASE} (master)`]);
  const onMain = await reviewPr({ ...make(pullOf(SHA, { base: { ref: 'trunk' } })), defaultBranch: 'trunk' }, 7);
  assert.notEqual(onMain.kind, 'skip', 'a project whose default branch is trunk is not treated as foreign');
  await assert.rejects(reviewPr({ ...make(pullOf(SHA)) }, 7), /defaultBranch .* is required/);
});

test('bOkMark / bMark need a key of at least 32 characters', () => {
  assert.throws(() => bOkMark('', { n: 7, sha: SHA }), /RELEASE_APPROVAL_HMAC_KEY/);
  assert.throws(() => bMark('short', { action: 'approve', run: RUN, t: T, n: 7, sha: SHA, nonce: NONCE }), /kratší než 32/);
});
