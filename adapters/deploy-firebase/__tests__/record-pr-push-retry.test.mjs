// Port review #98: pushWithRetry must retry an injected ASYNC git.push too (upstream's `run` is synchronous).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushWithRetry } from '../lib/record-pr.mjs';

const noSleep = async () => {};
const quiet = () => {};

test('async push that fails twice is retried and succeeds', async () => {
  let calls = 0;
  const git = { push: async () => { calls += 1; if (calls < 3) throw new Error('remote hung up'); return 'ok'; } };
  assert.equal(await pushWithRetry(git, 'b', { sleep: noSleep, log: quiet }), 'ok');
  assert.equal(calls, 3);
});

test('sync push that always fails throws after 4 attempts', async () => {
  let calls = 0;
  const git = { push: () => { calls += 1; throw new Error('denied'); } };
  await assert.rejects(pushWithRetry(git, 'b', { sleep: noSleep, log: quiet }), /denied/);
  assert.equal(calls, 4);
});
