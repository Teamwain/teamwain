// T59e (#590): doctor warns when the builder cannot carry the code of the Recenzent B and roles.reviewerB.account does not name another adapter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReviewerBAccount } from '../checks-reviewer-b.mjs';

const copilotAcc = { id: 'copilot', adapter: 'github-copilot', secretEnv: 'COPILOT_ASSIGN_TOKEN' };
const claudeAcc = { id: 'claude-api', adapter: 'claude-routines', secretEnv: 'CLAUDE_TEAM_TOKEN' };
const facts = (sessions, dispatch) => ({ config: { adapters: { sessions } }, dispatch });
const ids = (f) => f.map((x) => `${x.level}:${x.id}`);

test('Copilot builder without roles.reviewerB: one warning that names the fix', () => {
  const f = checkReviewerBAccount(facts('github-copilot', { routines: {} }));
  assert.deepEqual(ids(f), ['warn:reviewer-b-account']);
  assert.match(f[0].message, /roles\.reviewerB\.account/);
});
test('Copilot builder with reviewerB on a Claude account: clean', () => {
  assert.deepEqual(checkReviewerBAccount(facts('github-copilot', { accounts: [copilotAcc, claudeAcc], roles: { reviewerB: { account: 'claude-api' } } })), []);
});
test('reviewerB on a Copilot account or an unknown id: warning', () => {
  assert.equal(checkReviewerBAccount(facts('github-copilot', { accounts: [copilotAcc], roles: { reviewerB: { account: 'copilot' } } })).length, 1);
  assert.equal(checkReviewerBAccount(facts('github-copilot', { accounts: [copilotAcc], roles: { reviewerB: { account: 'nope' } } })).length, 1);
});
test('other builders, and no Dispatcher data: nothing', () => {
  assert.deepEqual(checkReviewerBAccount(facts('codex', { routines: {} })), []);
  assert.deepEqual(checkReviewerBAccount(facts('claude-routines', { routines: {} })), []);
  assert.deepEqual(checkReviewerBAccount(facts('github-copilot', null)), []);
  assert.deepEqual(checkReviewerBAccount(facts('github-copilot', undefined)), []);
});
