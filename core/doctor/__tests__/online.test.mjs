import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { onlineChecks, protectsVTags, readOnly } from '../online.mjs';
import { translator } from '#core/i18n/index.mjs';
import { baseFacts, errorIds, firebaseFacts, ids } from './helpers.mjs';

const pinned = (ref) => ({ 'c.yml': `jobs:\n  a:\n    uses: acme/teamwain/.github/workflows/teamwain-lib-captain.yml@${ref}\n` });
const RULESET = { id: 7, target: 'tag', enforcement: 'active', conditions: { ref_name: { include: ['refs/tags/v*'] } }, rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }] };
const TAGS_OK = { '/repos/acme/teamwain/git/ref/tags/v0.1.0': { ref: 'refs/tags/v0.1.0', object: { type: 'commit', sha: 'aaaaaaa1' } }, '/repos/acme/teamwain/git/ref/tags/v0': { ref: 'refs/tags/v0', object: { type: 'commit', sha: 'aaaaaaa1' } } };
const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });

/** A fake client: `routes` = { path: data | Error }; unknown path = 404. Records every call. */
function fakeClient(routes) {
  const calls = [];
  return { calls, call: async (method, path) => { calls.push(`${method} ${path}`); const r = routes[path]; if (r instanceof Error) throw r; if (r === undefined) throw httpError(404); return r; } };
}
const fake = fakeClient;
const pinIds = (out) => ids(out.filter((f) => f.id.startsWith('online-pin')));
const base = (over = {}, cfg) => baseFacts({ releaseTrain: {}, ...over }, cfg);

describe('read-only client', () => {
  test('only GET goes through; every other method is refused before the client is called', async () => {
    const gh = fake({});
    const ro = readOnly(gh);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(() => ro.call(m, '/x'), /read-only/);
    assert.deepEqual(gh.calls, []);
  });
  test('onlineChecks never issues anything but GET', async () => {
    const gh = fake({ '/repos/acme/teamwain/rulesets': [{ id: 7, target: 'tag' }], '/repos/acme/teamwain/rulesets/7': RULESET });
    await onlineChecks(firebaseFacts({ workflows: pinned('v0') }, (c) => ({ ...c, workflows: { ...c.workflows, hostingApprovalEnvironment: 'hosting-rollback' } })), gh);
    assert.ok(gh.calls.length > 3);
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
});

describe('tag ruleset for a moving pin', () => {
  test('an active tag ruleset with deletion + non_fast_forward on refs/tags/v* → ok', async () => {
    const gh = fake({ '/repos/acme/teamwain/rulesets': [{ id: 7, target: 'tag' }], '/repos/acme/teamwain/rulesets/7': RULESET });
    assert.deepEqual(errorIds(await onlineChecks(base({ workflows: pinned('v0') }), gh)), []);
  });
  test('no ruleset, a disabled one or one without deletion → error', async () => {
    assert.deepEqual(errorIds(await onlineChecks(base({ workflows: pinned('v0') }), fake({ '/repos/acme/teamwain/rulesets': [] }))), ['online-tag-ruleset']);
    assert.ok(!protectsVTags([{ ...RULESET, enforcement: 'disabled' }]));
    assert.ok(!protectsVTags([{ ...RULESET, rules: [{ type: 'deletion' }] }]));
    assert.ok(!protectsVTags([{ ...RULESET, conditions: { ref_name: { include: ['refs/tags/release-*'] } } }]));
    assert.ok(protectsVTags([RULESET]));
    assert.ok(protectsVTags([{ ...RULESET, rules: [{ type: 'deletion' }, { type: 'update' }] }]), 'the rule of docs/vydani.md');
  });
  test('a pin that does not move needs no ruleset (no request at all)', async () => {
    const gh = fake({});
    await onlineChecks(base({ workflows: pinned('v0.1.0') }), gh);
    assert.ok(!gh.calls.some((c) => c.includes('rulesets')));
  });
  test('no right to read → a warning, not a pass and not an error', async () => {
    const out = await onlineChecks(base({ workflows: pinned('v0') }), fake({ '/repos/acme/teamwain/rulesets': httpError(403) }));
    assert.deepEqual(ids(out).filter((x) => x.includes('tag-ruleset')), ['warn:online-tag-ruleset']);
    assert.deepEqual(errorIds(out), []);
  });
});

/** The routes of an approval environment a real deploy accepts (core/approval/environment.mjs). */
const goodEnvironment = (name) => ({
  [`/repos/acme/demo/environments/${name}`]: { name, protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } },
  [`/repos/acme/demo/environments/${name}/deployment-branch-policies?per_page=100`]: { branch_policies: [{ name: 'main', type: 'branch' }] },
});

describe('rollback environment', () => {
  const withEnv = (c) => ({ ...c, workflows: { ...c.workflows, hostingApprovalEnvironment: 'hosting-rollback' } });
  const path = '/repos/acme/demo/environments/hosting-rollback';
  test('required reviewers present → ok; absent or empty → error; missing environment → error', async () => {
    const f = () => firebaseFacts({ releaseTrain: {} }, withEnv);
    assert.deepEqual(errorIds(await onlineChecks(f(), fake(goodEnvironment('hosting-rollback')))).filter((x) => x === 'online-rollback-environment'), []);
    assert.deepEqual(errorIds(await onlineChecks(f(), fake({ [path]: { name: 'hosting-rollback', protection_rules: [] } }))), ['online-rollback-environment']);
    assert.deepEqual(errorIds(await onlineChecks(f(), fake({ [path]: { name: 'hosting-rollback', protection_rules: [{ type: 'required_reviewers', reviewers: [] }] } }))), ['online-rollback-environment']);
    assert.deepEqual(errorIds(await onlineChecks(f(), fake({}))), ['online-rollback-environment']);
  });
  test('no environment configured, or no deploy adapter → no request', async () => {
    const gh = fake({});
    await onlineChecks(base(), gh);
    assert.ok(!gh.calls.some((c) => c.includes('environments/hosting')));
  });
});

describe('secrets live only in the environment (names only)', () => {
  const secrets = (names) => ({ secrets: names.map((name) => ({ name })) });
  const facts = () => base();
  const fake = (routes) => fakeClient({ '/repos/acme/demo': { private: true }, ...routes }); // T12a: the secret-protection check reads the repository (a private one is not judged)
  test('present only in the environment → ok', async () => {
    const gh = fake({ '/repos/acme/demo/actions/secrets?per_page=100': secrets(['EVENT_HMAC_SECRET']), '/repos/acme/demo/environments/teamwain-workflows/secrets?per_page=100': secrets(['TEAMWAIN_WORKFLOWS_TOKEN', 'TEAMWAIN_APPROVAL_HMAC_KEY']) });
    assert.deepEqual(ids(await onlineChecks(facts(), gh)), []);
  });
  test('a repository copy of the workflows token or the HMAC key is an error', async () => {
    const gh = fake({ '/repos/acme/demo/actions/secrets?per_page=100': secrets(['TEAMWAIN_WORKFLOWS_TOKEN', 'TEAMWAIN_APPROVAL_HMAC_KEY']), '/repos/acme/demo/environments/teamwain-workflows/secrets?per_page=100': secrets(['TEAMWAIN_WORKFLOWS_TOKEN', 'TEAMWAIN_APPROVAL_HMAC_KEY']) });
    assert.deepEqual(errorIds(await onlineChecks(facts(), gh)), ['online-secrets', 'online-secrets']);
  });
  test('missing from the environment is a warning; unreadable is a warning', async () => {
    assert.deepEqual(ids(await onlineChecks(facts(), fake({ '/repos/acme/demo/actions/secrets?per_page=100': secrets([]), '/repos/acme/demo/environments/teamwain-workflows/secrets?per_page=100': secrets([]) }))), ['warn:online-secrets', 'warn:online-secrets']);
    assert.deepEqual(ids(await onlineChecks(facts(), fake({ '/repos/acme/demo/actions/secrets?per_page=100': httpError(403) }))), ['warn:online-secrets']);
  });
});

describe('tag of the pin and CAPTAIN_BATCH', () => {
  test('a full tag that does not exist is an error; one that exists passes', async () => {
    assert.deepEqual(errorIds(await onlineChecks(base({ workflows: pinned('v0.1.0') }), fake({}))), ['online-pin', 'online-pin']); // v0.1.0 and v0
    assert.deepEqual(errorIds(await onlineChecks(base({ workflows: pinned('v0.1.0') }), fake({ ...TAGS_OK }))), []);
  });
  test('T9a: a missing tag says what to do — the tag is missing in the teamwain repository, not a token problem (en and cs)', async () => {
    for (const [lang, want] of [['en', /does not exist in acme\/teamwain.*not a token problem.*docs\/vydani\.md/s], ['cs', /v repu acme\/teamwain neexistuje.*nejde o token.*docs\/vydani\.md/s]]) {
      const found = (await onlineChecks(base({ workflows: pinned('v0.1.0'), tr: translator(lang) }), fake({}))).filter((f) => f.id === 'online-pin' && f.ref === 'v0.1.0');
      assert.equal(found.length, 1, lang);
      assert.match(found[0].message, want, lang);
      assert.match(found[0].message, /git tag v0\.1\.0 .*git push origin v0\.1\.0/s, lang);
    }
  });
  test('T9d: the moving tag v0 missing is an error with the exact command and a manual check hint (en and cs)', async () => {
    const only = { '/repos/acme/teamwain/git/ref/tags/v0.1.0': TAGS_OK['/repos/acme/teamwain/git/ref/tags/v0.1.0'] };
    for (const lang of ['en', 'cs']) {
      const found = (await onlineChecks(base({ workflows: pinned('v0.1.0'), tr: translator(lang) }), fake(only))).filter((f) => f.id === 'online-pin');
      assert.equal(found.length, 1, lang);
      assert.equal(found[0].level, 'error', lang);
      assert.equal(found[0].ref, 'v0', lang);
      assert.match(found[0].message, /git tag -a v0 <sha>.*git push origin v0.*docs\/vydani\.md.*https:\/\/github\.com\/acme\/teamwain\/tags/s, lang);
    }
  });
  test('T9d: v0 pointing elsewhere than v0.1.0 is a warning (annotated tags are peeled to the commit); the same commit is fine', async () => {
    const annotated = (tagSha) => ({ ref: 'x', object: { type: 'tag', sha: tagSha } });
    const routes = (v0commit) => ({
      '/repos/acme/teamwain/git/ref/tags/v0.1.0': annotated('t1'), '/repos/acme/teamwain/git/tags/t1': { object: { sha: 'c1111111' } },
      '/repos/acme/teamwain/git/ref/tags/v0': annotated('t2'), '/repos/acme/teamwain/git/tags/t2': { object: { sha: v0commit } },
    });
    const diff = await onlineChecks(base({ workflows: pinned('v0.1.0') }), fake(routes('c2222222')));
    assert.deepEqual(pinIds(diff), ['warn:online-pin-moving']);
    assert.match(diff.find((f) => f.id === 'online-pin-moving').message, /v0 points at c222222.*v0\.1\.0 at c111111/);
    assert.deepEqual(pinIds(await onlineChecks(base({ workflows: pinned('v0.1.0') }), fake(routes('c1111111')))), []);
  });
  test('T88a: a pin to v0.4.0 or newer does not depend on v0 (missing, elsewhere or never asked for); v0.3.2 still does', async () => {
    for (const ref of ['v0.4.0', 'v0.10.1', 'v1.0.0']) {
      const gh = fake({ [`/repos/acme/teamwain/git/ref/tags/${ref}`]: { ref: 'x', object: { type: 'commit', sha: 'aaaaaaa1' } }, '/repos/acme/teamwain/git/ref/tags/v0': { ref: 'x', object: { type: 'commit', sha: 'bbbbbbb2' } } });
      assert.deepEqual(pinIds(await onlineChecks(base({ workflows: pinned(ref) }), gh)), [], ref);
      assert.ok(!gh.calls.some((c) => /tags\/v\d+$/.test(c)), ref);
    }
    assert.deepEqual(errorIds(await onlineChecks(base({ workflows: pinned('v0.4.0') }), fake({}))), ['online-pin'], 'the full tag itself is still checked');
    const old = fake({ '/repos/acme/teamwain/git/ref/tags/v0.3.2': { ref: 'x', object: { type: 'commit', sha: 'aaaaaaa1' } } });
    assert.deepEqual(pinIds(await onlineChecks(base({ workflows: pinned('v0.3.2') }), old)), ['error:online-pin']);
  });
  test('T9d: both tags exist and agree = no finding; unreadable (403) = warning per tag, never a pass', async () => {
    assert.deepEqual(pinIds(await onlineChecks(base({ workflows: pinned('v0.1.0') }), fake({ ...TAGS_OK }))), []);
    const out = await onlineChecks(base({ workflows: pinned('v0.1.0') }), fake({ '/repos/acme/teamwain/git/ref/tags/v0.1.0': TAGS_OK['/repos/acme/teamwain/git/ref/tags/v0.1.0'], '/repos/acme/teamwain/git/ref/tags/v0': httpError(403) }));
    assert.deepEqual(pinIds(out), ['warn:online-pin']);
    assert.match(out.find((f) => f.id === 'online-pin').message, /github\.com\/acme\/teamwain\/tags/);
  });
  test('CAPTAIN_BATCH=true with a hosted gate is an error; unset or false is fine; a self-hosted gate is fine', async () => {
    const v = (value) => fake({ '/repos/acme/demo/actions/variables/CAPTAIN_BATCH': { name: 'CAPTAIN_BATCH', value } });
    assert.deepEqual(errorIds(await onlineChecks(base(), v('true'))), ['online-batch']);
    assert.deepEqual(errorIds(await onlineChecks(base(), v('false'))), []);
    assert.deepEqual(errorIds(await onlineChecks(base(), fake({}))), []);
    const sh = base({}, (c) => ({ ...c, runners: { ...c.runners, gate: ['self-hosted'] } }));
    assert.deepEqual(errorIds(await onlineChecks(sh, v('true'))), []);
  });
});

test('a client that throws unexpectedly is reported, not propagated', async () => {
  const gh = { call: async () => { throw new TypeError('boom'); } };
  const out = await onlineChecks(base({ workflows: pinned('v0') }), gh);
  assert.ok(out.every((f) => f.level === 'warn'), 'a failed GET is a warning for each part');
});

describe('T4f approval environments (manual gate, admin deploy)', () => {
  const facts = (workflows) => firebaseFacts({ releaseTrain: {}, workflows }, (c) => ({ ...c, workflows: { ...c.workflows, adminFnApprovalEnvironment: 'admin-deploy', manualGateApprovalEnvironment: 'manual-gate' } }));
  const only = (out) => out.filter((f) => f.id === 'online-approval-environment');
  test('an installed caller needs an existing environment WITH required reviewers; missing / empty = error (GitHub would create it without reviewers)', async () => {
    const wf = { 'deploy-admin-fn.yml': 'x', 'deploy-manual-gate.yml': 'x' };
    const ok = fake({ ...goodEnvironment('admin-deploy'), ...goodEnvironment('manual-gate') });
    assert.deepEqual(only(await onlineChecks(facts(wf), ok)), []);
    assert.equal(only(await onlineChecks(facts(wf), fake(goodEnvironment('admin-deploy')))).length, 1, 'a missing environment');
    const empty = fake({ '/repos/acme/demo/environments/admin-deploy': { name: 'admin-deploy', protection_rules: [] }, '/repos/acme/demo/environments/manual-gate': { name: 'manual-gate', protection_rules: [{ type: 'required_reviewers', reviewers: [] }] } });
    assert.equal(only(await onlineChecks(facts(wf), empty)).length, 2);
  });
  test('a caller that is not installed asks for nothing', async () => {
    const gh = fake({});
    assert.deepEqual(only(await onlineChecks(facts({}), gh)), []);
    assert.ok(!gh.calls.some((c) => c.includes('environments/admin-deploy') || c.includes('environments/manual-gate')));
  });
  test('T94q: the same rule as the run: other branches = an error that names the branch; no right to read = a warning, never a pass', async () => {
    const wf = { 'deploy-admin-fn.yml': 'x' };
    const path = '/repos/acme/demo/environments/admin-deploy';
    const open = only(await onlineChecks(facts(wf), fake({ [path]: { ...goodEnvironment('admin-deploy')[path], deployment_branch_policy: null } })));
    assert.deepEqual(open.map((f) => f.level), ['error']);
    assert.match(open[0].message, /admin-deploy.*main/);
    assert.deepEqual(only(await onlineChecks(facts(wf), fake({ [path]: httpError(403) }))).map((f) => f.level), ['warn']);
  });
  test('T94q: a private repository is told why it may not get reviewers and how to deploy meanwhile; a public one is not', async () => {
    const wf = { 'deploy-admin-fn.yml': 'x' };
    const message = async (isPrivate) => { const f = facts(wf); f.config.project.private = isPrivate; return only(await onlineChecks(f, fake({})))[0].message; };
    assert.match(await message(true), /GitHub Enterprise/);
    assert.doesNotMatch(await message(false), /Enterprise/);
  });
  test('T94q: the rules, a new function and deploy-command are judged too', async () => {
    const names = { rulesApprovalEnvironment: 'rules-deploy', newFnApprovalEnvironment: 'new-function-deploy' };
    const all = firebaseFacts({ releaseTrain: {}, workflows: { 'deploy-rules.yml': 'x', 'deploy-new-fn.yml': 'x' } }, (c) => ({ ...c, workflows: { ...c.workflows, ...names } }));
    assert.equal(only(await onlineChecks(all, fake({}))).length, 2);
    assert.deepEqual(only(await onlineChecks(all, fake({ ...goodEnvironment('rules-deploy'), ...goodEnvironment('new-function-deploy') }))), []);
    const command = base({ workflows: { 'deploy-command.yml': 'x' } }, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'command' }, adapterOptions: { ...c.adapterOptions, 'deploy-command': { environment: 'deploy' } } }));
    assert.equal(only(await onlineChecks(command, fake({}))).length, 1);
    assert.deepEqual(only(await onlineChecks(command, fake(goodEnvironment('deploy')))), []);
  });
});

describe('T69a2: project.private vs the visibility GitHub reports', () => {
  const withPrivate = (v) => base({}, (c) => ({ ...c, project: { ...c.project, ...(v === undefined ? {} : { private: v }) } }));
  const only = (out) => out.filter((f) => f.id === 'runners-cost-visibility');
  test('config false, GitHub private: a warning that names both values', async () => {
    const out = only(await onlineChecks(withPrivate(false), fakeClient({ '/repos/acme/demo': { private: true } })));
    assert.equal(out.length, 1);
    assert.equal(out[0].level, 'warn');
    assert.match(out[0].message, /false.*true/);
  });
  test('same value, no key, or an API error: nothing and no crash', async () => {
    assert.deepEqual(only(await onlineChecks(withPrivate(true), fakeClient({ '/repos/acme/demo': { private: true } }))), []);
    assert.deepEqual(only(await onlineChecks(withPrivate(undefined), fakeClient({ '/repos/acme/demo': { private: true } }))), []);
    assert.deepEqual(only(await onlineChecks(withPrivate(false), fakeClient({ '/repos/acme/demo': httpError(500) }))), []);
  });
});
