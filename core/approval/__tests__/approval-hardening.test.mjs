// Hardening after the adversarial review of PR #26: a throwing or malformed channel must close the request (UNSENT),
// and head derivation must refuse a missing or foreign base ref. No upstream counterpart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestApprovals, approvedChain, B_CONTEXT, UNSENT_DESCRIPTION } from '#core/approval/b-approval.mjs';
import { tapStillValid } from '#core/approval/b-approval-pending.mjs';
import { requestApproval, APPROVAL_CONTEXT } from '#core/approval/workflows-approval.mjs';
import { safeDeliver } from '#core/approval/deliver.mjs';
import { derivationStep, isAcceptedHead, assertBaseRef } from '#core/merge/head-derivation.mjs';
import { KEY, SHA, RUN, NOW } from './helpers.mjs';

const ghB = (posted) => ({
  repo: 'acme/demo',
  async call(method, path, body) {
    if (method === 'GET' && path === '/pulls/7') return { state: 'open', head: { sha: SHA } };
    if (method === 'POST' && path.startsWith('/statuses/')) { posted.push(body); return {}; }
    throw new Error(`unexpected ${method} ${path}`);
  },
});

const BAD_CHANNELS = [
  ['throws', async () => { throw new Error('channel down'); }],
  ['sent is a string', async () => ({ sent: 'false' })],
  ['sent is a number', async () => ({ sent: 1 })],
  ['returns nothing', async () => undefined],
];

for (const [name, deliver] of BAD_CHANNELS) {
  test(`B request: channel that ${name} → status closed as UNSENT, nothing left pending`, async () => {
    const posted = [];
    const r = await requestApprovals(ghB(posted), [{ n: 7, sha: SHA, what: 'x', verdict: 'v' }], { key: KEY, runId: RUN, deliver, now: NOW });
    assert.equal(r.status, 'unsent');
    assert.deepEqual(posted.map((p) => [p.state, p.context]), [['pending', B_CONTEXT], ['error', B_CONTEXT]]);
    assert.equal(posted[1].description, UNSENT_DESCRIPTION);
  });

  test(`workflows request: channel that ${name} → status closed, PR skipped`, async () => {
    const posted = [];
    const gh = {
      repo: 'acme/demo',
      async call(method, path, body) {
        if (method === 'GET' && path === '/pulls/7') return { state: 'open', head: { sha: SHA } };
        if (method === 'POST' && path.startsWith('/statuses/')) { posted.push(body); return {}; }
        throw new Error(`unexpected ${method} ${path}`);
      },
    };
    const r = await requestApproval(gh, 7, SHA, { key: KEY, stampOk: async () => ({ ok: true }), deliver, now: NOW });
    assert.equal(r.status, 'skipped');
    assert.deepEqual(posted.map((p) => [p.state, p.context]), [['pending', APPROVAL_CONTEXT], ['error', APPROVAL_CONTEXT]]);
  });
}

test('safeDeliver: only an explicit sent === true counts as delivered', async () => {
  assert.deepEqual(await safeDeliver(async () => ({ sent: true, ref: 'm1' }), {}), { sent: true, ref: 'm1' });
  assert.equal((await safeDeliver(async () => ({ sent: 'true' }), {})).sent, false);
  assert.match((await safeDeliver(async () => { throw new Error('boom'); }, {})).error, /adapter threw: boom/);
});

test('base ref: missing, "undefined" or non-origin refs are refused before git runs', async () => {
  const git = () => assert.fail('git must not run with an invalid base');
  for (const base of [undefined, 'undefined', 'main', 'refs/tags/x', 'refs/remotes/upstream/main', 'refs/remotes/origin/../x', 'refs/remotes/origin/']) {
    assert.throws(() => assertBaseRef(base), /invalid base ref/, String(base));
    assert.throws(() => derivationStep(git, SHA, { base }), /invalid base ref/);
    assert.throws(() => approvedChain(git, SHA, { base }), /invalid base ref/);
    assert.throws(() => isAcceptedHead(git, { head: SHA, reviewed: 'c'.repeat(40), base }), /invalid base ref/);
  }
  await assert.rejects(tapStillValid({ gh: {}, git, key: KEY, n: 7, sha: SHA }), /invalid base ref/);
  assert.equal(assertBaseRef('refs/remotes/origin/main'), 'refs/remotes/origin/main');
  assert.equal(assertBaseRef('refs/remotes/origin/release/1.2'), 'refs/remotes/origin/release/1.2');
  assert.equal(assertBaseRef('refs/heads/main'), 'refs/heads/main');
});
