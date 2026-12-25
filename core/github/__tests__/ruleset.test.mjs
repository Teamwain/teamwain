// Parity port of <upstream> scripts/release/__tests__/ruleset-master.test.mjs (9 tests) + the ruleset part of require-wiring.test.mjs
// @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md). Adapted: the project (branch, required checks, tag pattern) is test data; no network, no token.
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { main } from '../ruleset-cli.mjs';
import {
  branchRuleset, desiredRulesets, loadRulesetSettings, planRulesets, pullRequestTrigger, readWorkflows, requiredChecksProblems, tagRuleset, validateRulesetData,
} from '../ruleset.mjs';
import { ghToken } from '../token.mjs';

import { DOCS, WORKFLOW, adapters, allow, asGitHub, boomApi, capture, fakeApi, project, writes } from './ruleset-helpers.mjs';

const PM_NAMES = new RegExp([['partner', 'mood'].join('-'), ['Fil', 'Her', 'CZ'].join(''), "'master'"].join('|'));

test('--json: default branch = PR only (0 approvals), no force-push or deletion, required checks from project data, NO bypass', async () => {
  const c = capture();
  assert.equal(await main(['--json'], { ...c, root: project() }), 0);
  const [branch, tags] = JSON.parse(c.out.join('\n'));
  assert.equal(branch.target, 'branch');
  assert.equal(branch.enforcement, 'active');
  assert.deepEqual(branch.conditions.ref_name.include, ['~DEFAULT_BRANCH']);
  assert.deepEqual(branch.bypass_actors, [], 'no exception for anyone');
  assert.deepEqual(branch.rules.map((r) => r.type).sort(), ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']);
  assert.equal(branch.rules.find((r) => r.type === 'pull_request').parameters.required_approving_review_count, 0);
  const checks = branch.rules.find((r) => r.type === 'required_status_checks').parameters.required_status_checks;
  assert.deepEqual(checks.map((x) => x.context), [GATE_CONTEXT, DOCS]);
  assert.ok(checks.every((x) => x.integration_id === undefined), 'not pinned: the manual path writes the stamp with a user token');
  assert.equal(tags.target, 'tag');
  assert.deepEqual(tags.conditions.ref_name.include, ['refs/tags/release/**']);
  assert.deepEqual(tags.rules.map((r) => r.type).sort(), ['deletion', 'non_fast_forward', 'update']);
  assert.deepEqual(tags.bypass_actors, []);
  assert.equal(tags.rules.some((r) => r.type === 'creation'), false, 'new tags can still be created');
});

test('branch name comes from the config, not from a constant (no "master" anywhere in the ruleset)', () => {
  const root = project({ config: { schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'trunk' } } });
  const s = loadRulesetSettings(root);
  assert.equal(s.branch, 'trunk');
  assert.match(branchRuleset(s).name, /^trunk /);
  assert.doesNotMatch(JSON.stringify(desiredRulesets(s)), /master/);
  const named = { ...s, names: { branch: 'my branch rule', tags: 'my tag rule' } };
  assert.deepEqual(desiredRulesets(named).map((r) => r.name), ['my branch rule', 'my tag rule']);
});

test('--only branch / tags; invalid options -> exit 2; no tagPattern -> no tag ruleset', async () => {
  const s = loadRulesetSettings(project());
  assert.deepEqual(desiredRulesets(s, 'branch').map((r) => r.target), ['branch']);
  assert.deepEqual(desiredRulesets(s, 'tags').map((r) => r.target), ['tag']);
  const root = project();
  assert.equal(await main(['--json', '--only', 'all'], { ...capture(), root }), 2);
  assert.equal(await main(['--apply', '--remove'], { ...capture(), root }), 2);
  assert.equal(await main(['--json', '--repo', 'no-slash'], { ...capture(), root }), 2);
  const bare = project({ data: { schemaVersion: 1, requiredChecks: [GATE_CONTEXT] } });
  assert.deepEqual(desiredRulesets(loadRulesetSettings(bare)).map((r) => r.target), ['branch']);
  assert.equal(await main(['--json', '--only', 'tags'], { ...capture(), root: bare }), 2);
});

test('ruleset data is validated fail closed (missing file, bad shape, unknown field, duplicates, bad tag pattern)', async () => {
  for (const bad of [null, [], { schemaVersion: 2, requiredChecks: ['a'] }, { schemaVersion: 1 }, { schemaVersion: 1, requiredChecks: [] },
    { schemaVersion: 1, requiredChecks: ['a', 'a'] }, { schemaVersion: 1, requiredChecks: ['a'], extra: 1 },
    { schemaVersion: 1, requiredChecks: ['a'], tagPattern: 'refs/heads/**' }, { schemaVersion: 1, requiredChecks: ['a'], tagPattern: 'refs/tags/../x' },
    { schemaVersion: 1, requiredChecks: ['a'], names: { other: 'x' } }]) {
    assert.throws(() => validateRulesetData(bad), /ruleset file|Invalid ruleset/, JSON.stringify(bad));
  }
  const root = project();
  rmSync(join(root, 'deploy', 'ruleset.json'));
  const c = capture();
  assert.equal(await main(['--json'], { ...c, root }), 2);
  assert.match(c.out.join('\n'), /Cannot load project ruleset settings/);
});

test('guard: required checks are stamp-only or run on EVERY PR (the project workflows)', () => {
  const s = loadRulesetSettings(project());
  assert.deepEqual(requiredChecksProblems(s.requiredChecks, readWorkflows(project())), []);
});

test('counter-test: a filtered workflow, no workflow and a non-PR workflow as a required check -> problem; main exits 3', async () => {
  const filtered = [{ file: 'a.yml', text: WORKFLOW.replace('  pull_request:\n', "  pull_request:\n    paths:\n      - '**.md'\n") }];
  assert.match(requiredChecksProblems([DOCS], filtered)[0], /filter paths/);
  assert.match(requiredChecksProblems(['No such job'], filtered)[0], /no workflow has a job/);
  assert.match(requiredChecksProblems([DOCS], [{ file: 'b.yml', text: WORKFLOW.replace('  pull_request:\n', '') }])[0], /does not run on pull_request/);
  assert.deepEqual(requiredChecksProblems([GATE_CONTEXT], []), [], 'the stamp needs no workflow');
  const c = capture();
  const root = project({ workflow: WORKFLOW.replace('  pull_request:\n', "  pull_request:\n    branches: [release]\n") });
  assert.equal(await main(['--apply'], { ...c, root, api: boomApi, adapters, requireApproval: allow() }), 3);
  assert.match(c.out.join('\n'), /filter branches/);
  assert.equal(await main(['--dry-run'], { ...capture(), root, api: boomApi }), 3);
});

test('pullRequestTrigger: inline, block, filters, no pull_request', () => {
  assert.deepEqual(pullRequestTrigger('on: [push, pull_request]\njobs: {}\n'), { trigger: 'all', filters: [] });
  assert.deepEqual(pullRequestTrigger('on: pull_request_target\njobs: {}\n'), { trigger: 'none', filters: [] });
  assert.deepEqual(pullRequestTrigger('on:\n  push:\n  pull_request:\n\njobs: {}\n'), { trigger: 'all', filters: [] });
  assert.deepEqual(pullRequestTrigger('on:\n  pull_request:\n    types: [labeled]\n  push:\njobs: {}\n'), { trigger: 'filtered', filters: ['types'] });
  assert.deepEqual(pullRequestTrigger('on:\n  pull_request:\n    branches: [main]\n    paths-ignore: [x]\njobs: {}\n'), { trigger: 'filtered', filters: ['branches', 'paths-ignore'] });
  assert.deepEqual(pullRequestTrigger('on:\n  workflow_dispatch:\njobs: {}\n'), { trigger: 'none', filters: [] });
});

// -- plan and network (injected API) --------------------------------------------------------------------------------------------------------

/** A ruleset as GitHub returns it (extra id, source, _links, extended parameters). */
test('plan: absent -> create; same (even with fields added by GitHub) -> same; drifted -> update; remove -> delete / absent', () => {
  const s = loadRulesetSettings(project());
  const desired = desiredRulesets(s);
  assert.deepEqual(planRulesets({ desired, existing: [] }).map((p) => p.action), ['create', 'create']);
  const same = [asGitHub(branchRuleset(s), 1), asGitHub(tagRuleset(s), 2)];
  assert.deepEqual(planRulesets({ desired, existing: same }).map((p) => p.action), ['same', 'same']);
  const drift = structuredClone(same);
  drift[0].bypass_actors = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }];
  drift[0].rules = drift[0].rules.filter((r) => r.type !== 'required_status_checks');
  const p = planRulesets({ desired, existing: drift });
  assert.equal(p[0].action, 'update');
  assert.deepEqual(p[0].changes, ['bypass_actors', 'rules']);
  assert.deepEqual(planRulesets({ desired, existing: same, remove: true }).map((x) => [x.action, x.id]), [['delete', 1], ['delete', 2]]);
  assert.deepEqual(planRulesets({ desired, existing: [], remove: true }).map((x) => x.action), ['absent', 'absent']);
});


test('--dry-run: reads only (no POST/PUT/DELETE), prints the plan and JSON, asks no approval', async () => {
  const { api, calls } = fakeApi();
  const c = capture();
  const gate = allow();
  assert.equal(await main(['--dry-run'], { ...c, root: project(), api, requireApproval: gate }), 0);
  assert.deepEqual(writes(calls), []);
  assert.equal(gate.calls.length, 0);
  assert.match(c.out.join('\n'), /CREATE[\s\S]*"~DEFAULT_BRANCH"[\s\S]*Nothing changed/);
});

test('--apply: create -> POST, drift -> PUT, no change -> nothing; --remove -> DELETE of existing only', async () => {
  const root = project();
  const s = loadRulesetSettings(root);
  const a = fakeApi();
  assert.equal(await main(['--apply'], { ...capture(), root, api: a.api, adapters, requireApproval: allow() }), 0);
  assert.deepEqual(writes(a.calls), ['POST /rulesets', 'POST /rulesets']);
  const b = fakeApi([asGitHub({ ...branchRuleset(s), enforcement: 'evaluate' }, 7), asGitHub(tagRuleset(s), 8)]);
  assert.equal(await main(['--apply'], { ...capture(), root, api: b.api, adapters, requireApproval: allow() }), 0);
  assert.deepEqual(writes(b.calls), ['PUT /rulesets/7']);
  const r = fakeApi([asGitHub(branchRuleset(s), 7)]);
  assert.equal(await main(['--remove'], { ...capture(), root, api: r.api, adapters, requireApproval: allow() }), 0);
  assert.deepEqual(writes(r.calls), ['DELETE /rulesets/7']);
});

test('counter-test: API error on --apply -> non-zero exit; the token is never printed', async () => {
  const api = async (method) => { if (method === 'GET') return []; throw new Error('HTTP 403: Upgrade to GitHub Pro'); };
  const c = capture();
  assert.equal(await main(['--apply'], { ...c, root: project(), api, adapters, requireApproval: allow() }), 5);
  assert.match(c.out.join('\n'), /403/);
  assert.equal(ghToken({}, () => ({ status: 0, stdout: 'gho_secret\n' })), 'gho_secret');
  assert.equal(ghToken({ GH_TOKEN: 'from-env' }, () => { throw new Error('gh must not run'); }), 'from-env');
  assert.throws(() => ghToken({}, () => ({ status: 1, stdout: '' })), /gh auth login/);
  const d = capture();
  await main(['--dry-run'], { ...d, root: project(), api: fakeApi().api });
  assert.doesNotMatch(d.out.join('\n'), /gho_|Bearer/);
});

test('source scan (self-tested): the CLI calls requireApproval before the first write; no hardcoded branch or repo names', () => {
  const order = (src) => ({ gate: src.search(/requireApproval\('ruleset-apply'/), write: src.search(/api\('(POST|PUT|DELETE)'/) });
  const real = order(readFileSync(new URL('../ruleset-cli.mjs', import.meta.url), 'utf8'));
  assert.ok(real.gate > 0 && real.write > 0 && real.gate < real.write);
  const bad = order("api('POST', '/x');\nrequireApproval('ruleset-apply', 'all');");
  assert.ok(!(bad.gate < bad.write), 'the scan can fail');
  for (const f of ['../ruleset.mjs', '../ruleset-cli.mjs']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\/\/.*$/gm, ''), PM_NAMES, f);
  }
});

test('requiredChecks without the gate stamp is refused (upstream always required it; review of PR #34)', () => {
  assert.throws(() => validateRulesetData({ schemaVersion: 1, requiredChecks: ['Docs Verify'] }), /must contain the gate stamp/);
  assert.doesNotThrow(() => validateRulesetData({ schemaVersion: 1, requiredChecks: [GATE_CONTEXT] }));
});

