// T8c (#219): doctor notes for a team (online, a fake read-only GitHub). Warnings only; a single person gets no request at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTeamOnline, requiresHumanReview, reviewerCounts } from '../checks-team.mjs';
import { collectFacts } from '../facts.mjs';
import { patchJson, project } from './helpers.mjs';

const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
function fake(routes) {
  const calls = [];
  return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); const r = routes[p]; if (r instanceof Error) throw r; if (r === undefined) throw httpError(404); return r; } };
}
const env = (...reviewers) => ({ protection_rules: [{ type: 'required_reviewers', reviewers: reviewers.map(([type, id]) => ({ type, reviewer: { id } })) }] });
const PR_RULESET = (n, code = false) => ({ id: 5, name: 'main', target: 'branch', enforcement: 'active', rules: [{ type: 'pull_request', parameters: { required_approving_review_count: n, require_code_owner_review: code } }] });

/** A real project from `init`; `actors` patched into the config, `assoc` into the work queue. */
function facts({ actors = ['acme', 'second-user'], assoc } = {}) {
  const dir = project({ deploy: 'command' });
  patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, trust: { ...c.trust, actors } }));
  if (assoc) patchJson(dir, 'deploy/work-queue.json', (q) => ({ ...q, nightShift: { ...q.nightShift, authorAssociations: assoc } }));
  return collectFacts(dir);
}
const ids = (f) => f.map((x) => `${x.level}:${x.id}`);
const ENV = '/repos/acme/demo/environments/';

test('a single actor: no request, no finding', async () => {
  const gh = fake({});
  assert.deepEqual(await checkTeamOnline(gh, facts({ actors: ['acme'] })), []);
  assert.deepEqual(gh.calls, []);
});

test('organization repo with OWNER only -> warning; with MEMBER, or a personal repo -> none', async () => {
  const org = { owner: { type: 'Organization' } };
  assert.ok(ids(await checkTeamOnline(fake({ '/repos/acme/demo': org }), facts())).includes('warn:team-author-associations'));
  assert.ok(!ids(await checkTeamOnline(fake({ '/repos/acme/demo': org }), facts({ assoc: ['OWNER', 'MEMBER'] }))).includes('warn:team-author-associations'));
  assert.ok(!ids(await checkTeamOnline(fake({ '/repos/acme/demo': { owner: { type: 'User' } } }), facts())).includes('warn:team-author-associations'));
});

test('>= 2 actors and an approval environment with one user -> note; two users or a team -> none', async () => {
  const f = facts();
  const name = (await (async () => { const g = fake({}); await checkTeamOnline(g, f); return g.calls.find((c) => c.includes('/environments/')); })()).split('/environments/')[1];
  const route = (e) => fake({ [`${ENV}${name}`]: e });
  assert.ok(ids(await checkTeamOnline(route(env(['User', 1])), f)).includes('warn:team-second-approver'));
  assert.ok(!ids(await checkTeamOnline(route(env(['User', 1], ['User', 2])), f)).includes('warn:team-second-approver'));
  assert.ok(!ids(await checkTeamOnline(route(env(['Team', 3])), f)).includes('warn:team-second-approver'));
});

test('a ruleset with required human approvals or code owner review -> note (the check is read only)', async () => {
  const f = facts();
  const gh = fake({ '/repos/acme/demo/rulesets': [{ id: 5 }], '/repos/acme/demo/rulesets/5': PR_RULESET(1) });
  assert.ok(ids(await checkTeamOnline(gh, f)).includes('warn:team-ruleset-review'));
  assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  assert.ok(!ids(await checkTeamOnline(fake({ '/repos/acme/demo/rulesets': [{ id: 5 }], '/repos/acme/demo/rulesets/5': PR_RULESET(0) }), f)).includes('warn:team-ruleset-review'));
  assert.ok(requiresHumanReview(PR_RULESET(0, true)) && !requiresHumanReview({ ...PR_RULESET(2), enforcement: 'disabled' }) && !requiresHumanReview({ ...PR_RULESET(2), target: 'tag' }));
});

test('unreadable GitHub answers give no finding (the other online checks report an unreadable repo); reviewerCounts', async () => {
  assert.deepEqual(await checkTeamOnline(fake({ '/repos/acme/demo': httpError(403), '/repos/acme/demo/rulesets': httpError(403) }), facts()), []);
  assert.deepEqual(reviewerCounts(env(['User', 1], ['Team', 2], ['Team', 3])), { users: 1, teams: 2 });
  assert.deepEqual(reviewerCounts({}), { users: 0, teams: 0 });
});
