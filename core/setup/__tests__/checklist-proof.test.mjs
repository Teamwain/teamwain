// Review of #1616: what the checklist takes for a protection that holds. OFFLINE, a made-up GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { branchRuleset, GITHUB_ACTIONS_APP_ID, PR_TESTS_CHECK, tagRuleset, withoutGateStamp } from '#core/github/ruleset.mjs';
import { CAPTAIN_VARIABLE } from '#core/github/main-lock.mjs';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { installItems } from '../checklist.mjs';
import { trialTitle } from '../steps/issue.mjs';
import { approversProof, atLeast, environmentsProof, rulesetProof } from '../checklist-proof.mjs';

const settings = (more = {}) => ({ repo: 'acme/demo', branch: 'main', beginner: false, requiredChecks: [GATE_CONTEXT], tagPattern: '', names: { branch: 'lock', tags: 'tags' }, ...more });
const S = settings(), T = settings({ tagPattern: 'refs/tags/v**' });
const changed = (make, change) => { const r = structuredClone(make); change(r, (type) => r.rules.find((x) => x.type === type)); return r; };
const branch = (change, s = S) => atLeast(changed(branchRuleset(s), change), branchRuleset(s), s.branch), tags = (change) => atLeast(changed(tagRuleset(T), change), tagRuleset(T), 'main');
const fail = (status) => { throw Object.assign(new Error(String(status)), { status }); };

test('a stricter rule holds too', () => {
  for (const [name, change] of Object.entries({
    'as ours': () => {},
    'one approval': (r, rule) => { rule('pull_request').parameters.required_approving_review_count = 1; },
    'everything about a review': (r, rule) => { for (const k of ['dismiss_stale_reviews_on_push', 'require_code_owner_review', 'require_last_push_approval', 'required_review_thread_resolution']) rule('pull_request').parameters[k] = true; },
    'one more rule': (r) => { r.rules.push({ type: 'required_signatures' }); },
    'one more check, pinned, strict': (r, rule) => { const p = rule('required_status_checks').parameters; p.strict_required_status_checks_policy = true; p.required_status_checks = [{ context: 'lint' }, { context: GATE_CONTEXT, integration_id: 7 }]; },
    'the branch by its name': (r) => { r.conditions.ref_name.include = ['refs/heads/main']; },
    'every branch': (r) => { r.conditions.ref_name.include = ['~ALL']; },
    'another branch beside it, another one left out': (r) => { r.conditions.ref_name.include.push('refs/heads/release'); r.conditions.ref_name.exclude = ['refs/heads/tmp']; },
  })) assert.equal(branch(change), 'done', name);
  assert.equal(tags(() => {}), 'done'); assert.equal(tags((r) => { r.conditions.ref_name.include = ['~ALL']; }), 'done');
});

test('a weaker one does not', () => {
  for (const [name, change] of Object.entries({
    off: (r) => { r.enforcement = 'disabled'; }, 'only watching': (r) => { r.enforcement = 'evaluate'; },
    'an exception': (r) => { r.bypass_actors = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }]; },
    'a tag called main': (r) => { r.target = 'tag'; r.conditions.ref_name.include = ['~ALL']; },
    'another branch': (r) => { r.conditions.ref_name.include = ['refs/heads/release']; }, 'no branch': (r) => { r.conditions.ref_name.include = []; },
    'the branch left out': (r) => { r.conditions.ref_name = { include: ['~ALL'], exclude: ['refs/heads/main'] }; }, 'the default one left out': (r) => { r.conditions.ref_name = { include: ['~ALL'], exclude: ['~DEFAULT_BRANCH'] }; },
    'another check': (r, rule) => { rule('required_status_checks').parameters.required_status_checks = [{ context: 'lint' }]; },
    'not when the branch is made': (r, rule) => { rule('required_status_checks').parameters.do_not_enforce_on_create = true; },
    ...Object.fromEntries(['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks'].map((type) => [`without ${type}`, (r) => { r.rules = r.rules.filter((x) => x.type !== type); }])),
  })) assert.equal(branch(change), 'todo', name);
  const pinned = settings({ beginner: true, requiredChecks: [PR_TESTS_CHECK] });
  assert.equal(branch(() => {}, pinned), 'done');
  for (const id of [undefined, 7]) assert.equal(branch((r, rule) => { rule('required_status_checks').parameters.required_status_checks = [{ context: PR_TESTS_CHECK, integration_id: id }]; }, pinned), 'todo', 'anybody could write the result');
  assert.equal(GITHUB_ACTIONS_APP_ID, branchRuleset(pinned).rules.at(-1).parameters.required_status_checks[0].integration_id);
  assert.equal(tags((r) => { r.rules.at(-1).parameters.update_allows_fetch_and_merge = true; }), 'todo'); assert.equal(tags((r) => { r.conditions.ref_name.include = ['refs/tags/x']; }), 'todo');
});

test('what GitHub does not say, or a pattern that cannot be read for sure = by hand', () => {
  assert.equal(branch((r) => { delete r.bypass_actors; }), 'unknown', 'the exceptions are shown only to whoever may change the rule');
  assert.equal(branch((r) => { delete r.bypass_actors; r.enforcement = 'disabled'; }), 'todo');
  for (const left of ['refs/tags/v1.0.0', 'refs/tags/x', 'refs/tags/v1*']) assert.equal(tags((r) => { r.conditions.ref_name.exclude = [left]; }), 'unknown', `${left}: we protect many tags, it may be one of them`);
  assert.equal(tags((r) => { r.conditions.ref_name = { include: ['~ALL'], exclude: ['refs/tags/v1.0.0'] }; }), 'unknown'); assert.equal(tags((r) => { r.conditions.ref_name.exclude = ['refs/tags/v**']; }), 'todo');
  assert.equal(branch((r) => { r.conditions.ref_name.exclude = ['~SOMETHING_NEW']; }), 'unknown', 'a word of GitHub we do not know');
  assert.equal(branch((r) => { r.conditions.ref_name.include = ['refs/heads/m*']; }), 'unknown'); assert.equal(branch((r) => { r.conditions.ref_name.exclude = ['refs/heads/**/*']; }), 'unknown');
});

const github = ({ rulesets = [], captain }) => async (method, path) => {
  if (path.endsWith(`/actions/variables/${CAPTAIN_VARIABLE}`)) return captain === undefined ? fail(404) : captain === null ? fail(403) : { value: captain };
  const one = /\/rulesets\/(\d+)$/.exec(path); return one ? rulesets[one[1]] : rulesets.map(({ name }, id) => ({ id, name }));
};
test('the whole look: a missing rule, another default branch, and both ways with the captain', async () => {
  const proof = (s, o) => rulesetProof({ api: github(o), repo: 'acme/demo', settings: s });
  assert.equal(await proof(S, {}), 'todo'); assert.equal(await proof(S, { rulesets: [branchRuleset(S)] }), 'done'); assert.equal(await proof(T, { rulesets: [branchRuleset(T)] }), 'todo', 'the tags are open');
  const trunk = settings({ branch: 'trunk' }), named = (ref) => changed(branchRuleset(trunk), (r) => { r.conditions.ref_name.include = [ref]; });
  assert.equal(await proof(trunk, { rulesets: [named('refs/heads/trunk')] }), 'done'); assert.equal(await proof(trunk, { rulesets: [named('refs/heads/main')] }), 'todo');
  const young = settings({ beginner: true, names: { branch: 'main - PR only + gate stamp', tags: 'tags' } }), stamp = branchRuleset(young), tests = branchRuleset(withoutGateStamp(young));
  assert.equal(await proof(young, { rulesets: [stamp], captain: 'true' }), 'done'); assert.equal(await proof(young, { rulesets: [tests], captain: 'true' }), 'todo');
  assert.equal(await proof(young, { rulesets: [tests] }), 'done'); assert.equal(await proof(young, { rulesets: [stamp] }), 'todo', 'nobody would write the stamp');
  assert.equal(await proof(young, { rulesets: [stamp], captain: null }), 'unknown');
});

test('environments: only the default branch, whatever it is called; a tag of its name is not it', async () => {
  const look = (branch_policies, branch = 'main') => environmentsProof({ repo: 'acme/demo', wanted: [{ name: 'live' }], branch, api: async (m, path) => (path.endsWith('policies') ? { branch_policies } : { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }) });
  assert.equal(await look([{ name: 'main', type: 'branch' }]), 'done'); assert.equal(await look([{ name: 'main' }]), 'done'); assert.equal(await look([{ name: 'main', type: 'tag' }]), 'todo');
  assert.equal(await look([{ name: 'trunk', type: 'branch' }], 'trunk'), 'done'); assert.equal(await look([{ name: 'main', type: 'branch' }], 'trunk'), 'todo');
  for (const answer of [undefined, null]) assert.equal(await look(answer), 'unknown', 'GitHub does not say which branches');
  assert.equal(await environmentsProof({ repo: 'acme/demo', wanted: [{ name: 'live' }], branch: 'main', api: async (m, path) => (path.endsWith('policies') ? fail(403) : { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }) }), 'unknown');
  assert.equal(await environmentsProof({ repo: 'acme/demo', wanted: [{ name: 'live' }], branch: 'main', api: async () => ({ deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }) }), 'todo');
});

test('approvers: everybody who may approve has to be known', async () => {
  const user = (login) => ({ type: 'User', reviewer: { login } }), team = { type: 'Team', reviewer: { slug: 'all' } };
  const look = (reviewers, actors = ['Boss', 'second']) => approversProof({ repo: 'acme/demo', actors, wanted: [{ name: 'live', reviewers: true }], api: async () => ({ protection_rules: [{ type: 'required_reviewers', reviewers }] }) });
  assert.equal(await look([user('boss')]), 'done'); assert.equal(await look([user('boss'), user('second')]), 'done');
  assert.equal(await look([user('boss'), user('stranger')]), 'todo'); assert.equal(await look([team, user('stranger')]), 'todo'); assert.equal(await look([]), 'todo');
  assert.equal(await look([team]), 'unknown'); assert.equal(await look([user('boss'), team]), 'unknown'); assert.equal(await look([user('boss'), { type: 'User' }]), 'unknown'); assert.equal(await look([user('boss')], []), 'unknown');
});

test('the trial task: closed as done counts, closed as not planned does not', async () => {
  const dir = fileURLToPath(new URL('../../fixtures/project/', import.meta.url)), item = installItems({ repo: 'acme/demo', sessions: 'claude-routines', deploy: 'none', notify: 'none', run: 'actions', trialIssue: 'ano' }).find((i) => i.id === 'first-run');
  const look = (issue) => item.verify({ root: dir, repo: 'acme/demo', config: {}, api: async () => (issue ? [{ title: trialTitle('en'), labels: [], ...issue }] : []) });
  assert.equal(await look({ state: 'closed', state_reason: 'completed' }), 'done'); assert.equal(await look({ state: 'closed', state_reason: 'not_planned' }), 'todo'); assert.equal(await look({ state: 'open' }), 'todo'); assert.equal(await look(), 'unknown');
});
