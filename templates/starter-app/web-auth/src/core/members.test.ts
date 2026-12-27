// Tests of src/core/members.ts: run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_INVITES, canRemoveMember, checkInvite, demoInvite, demoWithdraw, isOwner, parseDemoInvites, parseInvites, parseMembers } from './members.ts';
import type { Member } from './members.ts';

const me: Member = { id: 'u1', email: 'me@example.test', role: 'owner' };
const friend: Member = { id: 'u2', email: 'friend@example.test', role: 'member' };
const second: Member = { id: 'u3', email: 'second@example.test', role: 'owner' };

test('an invitation needs a real address that is not yours, not on the list and not invited yet', () => {
  assert.deepEqual(checkInvite('  New@Example.test ', me.email, [me], []), { ok: true, email: 'new@example.test' });
  assert.deepEqual(checkInvite('nope', me.email, [me], []), { ok: false, reason: 'invalid' });
  assert.deepEqual(checkInvite(undefined, me.email, [me], []), { ok: false, reason: 'invalid' });
  assert.deepEqual(checkInvite('ME@example.test', me.email, [me], []), { ok: false, reason: 'self' });
  assert.deepEqual(checkInvite('friend@example.test', me.email, [me, friend], []), { ok: false, reason: 'alreadyMember' });
  assert.deepEqual(checkInvite('x@example.test', me.email, [me], ['x@example.test']), { ok: false, reason: 'alreadyInvited' });
});

test('only an owner removes people; the last owner can never be removed, not even by themselves', () => {
  const list = [me, friend];
  assert.equal(isOwner(list, me.id), true);
  assert.equal(isOwner(list, friend.id), false);
  assert.equal(isOwner(list, null), false);
  assert.equal(canRemoveMember(list, me.id, friend.id), true);
  assert.equal(canRemoveMember(list, friend.id, me.id), false, 'a member cannot remove the owner');
  assert.equal(canRemoveMember(list, friend.id, friend.id), false, 'a member does not remove people at all');
  assert.equal(canRemoveMember(list, me.id, me.id), false, 'the only owner cannot remove themselves');
  assert.equal(canRemoveMember(list, me.id, 'ghost'), false);
  assert.equal(canRemoveMember([me, second, friend], me.id, second.id), true, 'with another owner staying an owner may go');
});

test('database rows are mapped; a broken row is dropped, garbage gives an empty list', () => {
  assert.deepEqual(parseMembers([{ member_id: 'a', member_email: 'A@Example.test', member_role: 'owner' }, { member_id: 'b', member_email: 'b@x.test', member_role: 'boss' }, { member_id: 3 }, null]), [{ id: 'a', email: 'a@example.test', role: 'owner' }]);
  assert.deepEqual(parseInvites([{ email: 'A@Example.test' }, { email: '' }, { email: 5 }, 'x']), ['a@example.test']);
  for (const junk of [null, undefined, {}, 'x', 5]) { assert.deepEqual(parseMembers(junk), []); assert.deepEqual(parseInvites(junk), []); }
});

test('demo mode: the same rules, the invitations stay plain e-mails, and a repeat changes nothing', () => {
  const first = demoInvite('a@example.test', 'me@example.test', []);
  assert.deepEqual(first.invited, ['a@example.test']);
  assert.equal(demoInvite('a@example.test', 'me@example.test', first.invited).check.ok, false);
  assert.deepEqual(demoInvite('a@example.test', 'me@example.test', first.invited).invited, ['a@example.test']);
  assert.deepEqual(demoInvite('me@example.test', 'me@example.test', []).invited, []);
  assert.deepEqual(demoWithdraw(['a@example.test', 'b@example.test'], 'a@example.test'), ['b@example.test']);
  const full = Array.from({ length: MAX_INVITES }, (_, i) => `p${i}@example.test`);
  assert.equal(demoInvite('extra@example.test', 'me@example.test', full).invited.length, MAX_INVITES);
});

test('stored demo invitations: valid e-mails only, no duplicates, garbage gives nothing', () => {
  assert.deepEqual(parseDemoInvites('["A@Example.test","a@example.test","bad",5]'), ['a@example.test']);
  for (const junk of [null, undefined, '', '{', '{"a":1}', 7]) assert.deepEqual(parseDemoInvites(junk), []);
});
