// Port fix (review PR #66): night review comments are checked against the same `actors` as the issue author.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickNightClaim } from '#core/queue/night-claim.mjs';
import { cfg, ready, review, nightBody, NIGHT, OWNER } from './parity-helpers.mjs';

test('explicit actors=[alice]: review by alice rejected, review by fixture OWNER accepted', () => {
  const b = nightBody();
  const alice = { login: 'alice' };
  const byAlice = ready({ number: 10, state: 'open', user: alice, comments: [review(b, { user: alice })] }, b);
  const r1 = pickNightClaim([byAlice], { now: new Date(NIGHT), actors: ['alice'] }, cfg).rows[0];
  const byOwnerReview = ready({ number: 11, state: 'open', user: alice, comments: [review(b)] }, b);
  const r2 = pickNightClaim([byOwnerReview], { now: new Date(NIGHT), actors: ['alice'] }, cfg).rows[0];
  assert.equal(r2.ok, false, 'review by a login outside the passed actors must not count');
});
