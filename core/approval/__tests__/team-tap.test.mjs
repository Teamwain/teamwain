// T8g (#222): the tap (release-b-tap.yml › applyTap, tapActor) with roles and the self-approval ban at risk B in a team. No network: fake GitHub.
// Attacker tests: the author taps alone; a chat-ok of another reviewer that is edited / for an old head / from a bot; a non-approver actor; a team of one (unchanged).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTap, tapActor, B_CONTEXT } from '#core/approval/b-approval.mjs';
import { KEY, SHA, OTHER, NONCE, RUN, NOW, CFG, TAP_URL, REPO, pendingFor } from './helpers.mjs';

const TEAM = { actors: ['anna', 'bob', 'cyril'] };
const T0 = '2026-10-20T19:00:00Z';
const chatOk = (login, { sha = SHA, edited = false } = {}) => ({ user: { login }, created_at: T0, updated_at: edited ? '2026-10-20T19:10:00Z' : T0, body: `## RECENZE — OK (Chat, riziko B) — hlava \`x\`\n\n<!-- chat-ok:${sha} -->` });

/** Fake GitHub: PR 7 (Refs #5 by `author`), pending of the captain on the head, PR comments; records writes. */
function fakeGh({ author = 'anna', comments = [], body = 'Refs #5' } = {}) {
  const posted = [];
  const reads = [];
  const st = { [SHA]: [pendingFor({ n: 7, sha: SHA })] };
  const self = {
    repo: REPO, posted, reads, st,
    async paginate(path) {
      reads.push(path);
      if (path === '/issues/7/comments') return [...comments, ...posted.filter((p) => p.path === '/issues/7/comments').map((p) => ({ user: { login: 'bot' }, body: p.body }))];
      return self.call('GET', path);
    },
    async raw() { return { status: 204 }; },
    async call(method, path, b) {
      if (method === 'GET') reads.push(path);
      if (method === 'GET' && path === '/pulls/7') return { state: 'open', body, head: { sha: SHA } };
      if (method === 'GET' && path === '/issues/5') { if (author === null) throw new Error('404'); return { user: { login: author } }; }
      const sm = /^\/commits\/([0-9a-f]{40})\/statuses/.exec(path);
      if (method === 'GET' && sm) return st[sm[1]] ?? [];
      if (method === 'POST' && /^\/statuses\//.test(path)) { posted.push({ path, ...b }); return {}; }
      if (method === 'POST') { posted.push({ path, ...b }); return {}; }
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
  return self;
}
const tap = (gh, actor, trust = TEAM) => applyTap(gh, { ...CFG, trust }, { action: 'approve', prs: [7], run: RUN, nonce: NONCE, key: KEY, now: NOW, runUrl: TAP_URL, actor });
const successes = (gh) => gh.posted.filter((p) => p.context === B_CONTEXT && p.state === 'success');
const explanations = (gh) => gh.posted.filter((p) => p.path === '/issues/7/comments' && String(p.body).startsWith('## SCHVÁLENÍ — nepočítá se'));

test('team, risk B: the author taps alone → no success, one explanation comment (a second tap adds none)', async () => {
  const gh = fakeGh();
  const r = await tap(gh, 'anna');
  assert.deepEqual(r.done, []);
  assert.match(r.dropped[0].reason, /autora zadání/);
  assert.equal(successes(gh).length, 0, 'the head stays pending — another approver may still tap');
  assert.equal(explanations(gh).length, 1);
  await tap(gh, 'anna');
  assert.equal(explanations(gh).length, 1, 'one explanation per PR, head and login');
});

test('team, risk B: a tap by someone else than the author counts; the author counts after a chat-ok of another reviewer', async () => {
  const other = fakeGh();
  assert.deepEqual((await tap(other, 'bob')).done, [7]);
  assert.equal(successes(other).length, 1);
  const withReview = fakeGh({ comments: [chatOk('bob')] });
  assert.deepEqual((await tap(withReview, 'anna')).done, [7], 'another person (bob) has approved → the author (e.g. the only admin of the approval channel) may tap');
});

test('team (attacker): the chat-ok that unlocks the author\'s tap must be real — own, edited, old head, bot, non-reviewer do not', async () => {
  const cases = {
    own: [chatOk('anna')],
    edited: [chatOk('bob', { edited: true })],
    oldHead: [chatOk('bob', { sha: OTHER })],
    bot: [chatOk('bob[bot]')],
    stranger: [chatOk('mallory')],
  };
  for (const [name, comments] of Object.entries(cases)) {
    const gh = fakeGh({ comments });
    assert.deepEqual((await tap(gh, 'anna')).done, [], name);
    assert.equal(successes(gh).length, 0, name);
  }
  const roles = { ...TEAM, roles: { reviewers: ['cyril'] } };
  assert.deepEqual((await tap(fakeGh({ comments: [chatOk('bob')] }), 'anna', roles)).done, [], 'bob is an actor, but not a reviewer');
});

test('team (attacker): the author spelled differently, an unreadable issue, no Refs → refused (fail closed)', async () => {
  assert.deepEqual((await tap(fakeGh({ author: 'Anna' }), 'anna')).done, [], 'logins are case-insensitive');
  assert.deepEqual((await tap(fakeGh({ author: null }), 'bob')).done, [], 'author not readable');
  assert.deepEqual((await tap(fakeGh({ body: 'no refs' }), 'bob')).done, [], 'no Refs');
});

test('a team of one / reject: unchanged — no issue or comment read, success / failure as today', async () => {
  const one = fakeGh();
  assert.deepEqual((await tap(one, 'anna', { actors: ['anna'] })).done, [7]);
  assert.equal(one.reads.some((p) => p.startsWith('/issues/')), false, 'no extra GitHub read');
  const rej = fakeGh();
  const r = await applyTap(rej, { ...CFG, trust: TEAM }, { action: 'reject', prs: [7], run: RUN, nonce: 'R'.repeat(22), key: KEY, now: NOW, runUrl: TAP_URL, actor: 'anna' });
  assert.deepEqual(r.done, [7], 'the author may always reject (stopping is safe)');
});

test('tapActor: roles.approvers; a missing role = all actors (today); a bot / another triggering actor never', () => {
  const roles = { ...TEAM, roles: { approvers: ['cyril'] } };
  assert.equal(tapActor({ GITHUB_ACTOR: 'cyril' }, roles), 'cyril');
  assert.equal(tapActor({ GITHUB_ACTOR: 'anna' }, roles), null, 'an actor outside roles.approvers');
  assert.equal(tapActor({ GITHUB_ACTOR: 'anna' }, TEAM), 'anna');
  assert.equal(tapActor({ GITHUB_ACTOR: 'cyril', GITHUB_TRIGGERING_ACTOR: 'anna' }, roles), null, 're-run by someone else');
  assert.equal(tapActor({ GITHUB_ACTOR: 'github-actions[bot]' }, roles), null);
  assert.equal(tapActor({ GITHUB_ACTOR: 'mallory' }, { actors: ['anna'], roles: { approvers: ['mallory'] } }), null, 'a role login outside trust.actors');
});
