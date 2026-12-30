// T94q (#1008): the approval environment of a real deploy - the pure rule, the read (fail closed) and the CLI of the job `environment-check`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { checkApprovalEnvironment, judgeEnvironment } from '../environment.mjs';
import { main } from '../bin/environment-check.mjs';

const O = { name: 'rules-deploy', defaultBranch: 'main' };
const REVIEWERS = { type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { login: 'boss' } }] };
const CUSTOM = { protected_branches: false, custom_branch_policies: true };
const env = (over = {}) => ({ name: 'rules-deploy', protection_rules: [REVIEWERS, { type: 'branch_policy' }], deployment_branch_policy: CUSTOM, can_admins_bypass: false, ...over });
const MAIN = [{ name: 'main', type: 'branch' }];
const http = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const client = (e, policies = { branch_policies: MAIN }) => {
  const calls = [];
  return { calls, call: async (method, path) => {
    calls.push(`${method} ${path}`);
    const answer = path.includes('/deployment-branch-policies') ? policies : e;
    if (answer instanceof Error) throw answer;
    return answer;
  } };
};

describe('judgeEnvironment', () => {
  test('reviewers and only the default branch → ok; the bypass of administrators is reported, not refused', () => {
    assert.deepEqual(judgeEnvironment(env(), MAIN, O), { ok: true, code: '', adminsBypass: false, selfApproval: false });
    assert.deepEqual(judgeEnvironment(env({ can_admins_bypass: true }), MAIN, O), { ok: true, code: '', adminsBypass: true, selfApproval: false });
    assert.equal(judgeEnvironment(env(), [{ name: 'main' }], O).ok, true, 'an old API answer without the type is a branch');
  });
  test('may the person who started the run approve it: only without "Prevent self-review", when they (or a team, whose members are not read) are a reviewer; an unknown person = yes', () => {
    const by = (reviewers, actor, prevent_self_review = false) => judgeEnvironment(env({ protection_rules: [{ type: 'required_reviewers', prevent_self_review, reviewers }] }), MAIN, { ...O, actor }).selfApproval;
    const boss = [{ type: 'User', reviewer: { login: 'Boss' } }];
    assert.equal(by(boss, 'boss'), true);
    assert.equal(by(boss, 'someone'), false);
    assert.equal(by(boss, undefined), true);
    assert.equal(by([{ type: 'Team', reviewer: { slug: 'x' } }], 'someone'), true);
    assert.equal(by(boss, 'boss', true), false);
  });
  test('nobody to approve → refused', () => {
    for (const protection_rules of [undefined, null, [], [{ type: 'wait_timer', wait_timer: 5 }], [{ type: 'required_reviewers' }], [{ type: 'required_reviewers', reviewers: [] }]]) {
      assert.equal(judgeEnvironment(env({ protection_rules }), MAIN, O).code, 'noReviewers', JSON.stringify(protection_rules));
    }
  });
  test('other branches than the default one, or unknown ones → refused', () => {
    for (const deployment_branch_policy of [undefined, null, { protected_branches: true, custom_branch_policies: false }]) assert.equal(judgeEnvironment(env({ deployment_branch_policy }), MAIN, O).code, 'branch');
    for (const policies of [undefined, [], [{ name: 'develop', type: 'branch' }], [{ name: '*', type: 'branch' }], [...MAIN, { name: 'x', type: 'branch' }], [{ name: 'main', type: 'tag' }]]) assert.equal(judgeEnvironment(env(), policies, O).code, 'branch', JSON.stringify(policies));
  });
  test('an answer that is not this environment → unreadable', () => {
    for (const e of [null, undefined, '', [], {}, env({ name: 'other' })]) assert.equal(judgeEnvironment(e, MAIN, O).code, 'unreadable');
  });
});

describe('checkApprovalEnvironment', () => {
  test('404 = missing; any other failure = unreadable with its status; never throws', async () => {
    assert.deepEqual(await checkApprovalEnvironment(client(http(404)), O), { ok: false, code: 'missing', status: 404, adminsBypass: false, selfApproval: false });
    for (const s of [401, 403, 500]) assert.deepEqual(await checkApprovalEnvironment(client(http(s)), O), { ok: false, code: 'unreadable', status: s, adminsBypass: false, selfApproval: false });
    assert.equal((await checkApprovalEnvironment(client(new Error('socket hang up')), O)).status, 'socket hang up');
    assert.equal((await checkApprovalEnvironment(client('<html>'), O)).code, 'unreadable');
  });
  test('the branch list that cannot be read (also 404) or has another shape → refused', async () => {
    for (const s of [403, 404, 500]) assert.equal((await checkApprovalEnvironment(client(env(), http(s)), O)).code, 'unreadable');
    for (const p of [{}, null, { branch_policies: 'main' }]) assert.equal((await checkApprovalEnvironment(client(env(), p), O)).code, 'branch');
  });
  test('GET only; the name is encoded; `base` names another repository; an unsafe name asks nothing', async () => {
    const gh = client(env());
    assert.equal((await checkApprovalEnvironment(gh, { ...O, base: '/repos/acme/demo' })).ok, true);
    assert.deepEqual(gh.calls, ['GET /repos/acme/demo/environments/rules-deploy', 'GET /repos/acme/demo/environments/rules-deploy/deployment-branch-policies?per_page=100']);
    const none = client(env());
    for (const o of [{ ...O, name: '' }, { ...O, name: 'a/b' }, { ...O, name: undefined }, { ...O, defaultBranch: '' }, { ...O, defaultBranch: '-x' }]) assert.equal((await checkApprovalEnvironment(none, o)).ok, false);
    assert.deepEqual(none.calls, []);
  });
});

describe('the CLI', () => {
  const config = (language) => ({ encoding: 'base64', content: Buffer.from(JSON.stringify({ project: { ...(language ? { language } : {}) } })).toString('base64') });
  async function run(gh, { language, isPrivate, what = 'rules', ...over } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'env-check-'));
    const log = [];
    const real = console.log;
    console.log = (x) => log.push(x);
    const api = { repo: 'acme/demo', call: async (m, p) => { if (!p.startsWith('/contents/teamwain.config.json?ref=main')) return gh.call(m, p); if (language === undefined) throw http(404); return config(language); } };
    try {
      const file = join(dir, 'summary.md');
      const event = join(dir, 'event.json');
      if (isPrivate !== undefined) writeFileSync(event, JSON.stringify({ repository: { private: isPrivate } }));
      const code = await main({ argv: ['--for', what], env: { APPROVAL_ENVIRONMENT: O.name, DEFAULT_BRANCH: O.defaultBranch, GITHUB_STEP_SUMMARY: file, GITHUB_EVENT_PATH: event, GITHUB_TRIGGERING_ACTOR: 'boss', ...over }, deps: { makeGh: () => api } });
      let summary = '';
      try { summary = readFileSync(file, 'utf8'); } catch { /* nothing written */ }
      return { code, out: log.join('\n'), summary };
    } finally { console.log = real; rmSync(dir, { recursive: true, force: true }); }
  }
  const none = () => client(env({ protection_rules: [] }));
  const open = () => client(env({ can_admins_bypass: true, protection_rules: [{ ...REVIEWERS, prevent_self_review: false }] }));
  test('fine → 0 and a quiet summary; the bypass and the approval by oneself → 0 with a warning', async () => {
    const ok = await run(client(env()));
    assert.equal(ok.code, 0);
    assert.equal(ok.summary, '');
    const warned = await run(open());
    assert.equal(warned.code, 0);
    assert.equal(warned.out.match(/^::warning::/gm).length, 2);
    assert.match(warned.summary, /can also approve it/);
    assert.match(warned.summary, /skip the approval/);
  });
  test('every refusal → 1, says what to do and that nothing was deployed', async () => {
    for (const [gh, text] of [[client(http(404)), /does not exist/], [none(), /no required reviewers/], [client(env({ deployment_branch_policy: null })), /only the branch main/], [client(http(500)), /HTTP 500.*Start a new run later/]]) {
      const r = await run(gh);
      assert.equal(r.code, 1);
      assert.match(r.out, /^::error::/);
      assert.match(r.summary, text);
      assert.match(r.summary, /Nothing was approved or deployed\.$/m);
    }
  });
  test('a private repository is told that its plan may not offer reviewers and how to deploy by hand; a public one is not', async () => {
    for (const make of [none, () => client(http(404))]) {
      assert.match((await run(make(), { isPrivate: true })).summary, /GitHub Enterprise.*from a computer/);
      assert.match((await run(make())).summary, /In a private repository/, 'not known = said with the condition');
      assert.doesNotMatch((await run(make(), { isPrivate: false })).summary, /Enterprise|by hand/);
    }
    assert.match((await run(none(), { isPrivate: true, what: 'hosting-rollback' })).summary, /release history/);
    assert.match((await run(none(), { isPrivate: true, what: 'manual-gate' })).summary, /normal gate/);
  });
  test('the language of the project; an old config without it = cs, an unreadable one = en', async () => {
    assert.match((await run(none(), { language: 'cs' })).out, /nemá povinné schvalovatele.*Nic se neschválilo/);
    assert.match((await run(none(), { language: 'de' })).out, /keine erforderlichen Reviewer/);
    assert.match((await run(none(), { language: null })).out, /nemá povinné schvalovatele/);
    assert.match((await run(none())).out, /no required reviewers/);
  });
  test('no text key is missing in any language', async () => {
    resetMissing();
    for (const language of ['cs', 'de', 'en']) for (const what of ['rules', 'hosting-rollback', 'manual-gate']) for (const gh of [open(), none(), client(http(404)), client(http(403)), client(http(500)), client(env({ deployment_branch_policy: null }))]) assert.doesNotMatch((await run(gh, { language, what })).out, /approval\.environment|\{[a-z]+\}/);
    assert.deepEqual(missingKeys(), []);
  });
  test('a caller file from before T94q (no `actions: read` → 403) is told to refresh the files', async () => {
    assert.match((await run(client(http(403)))).summary, /teamwain sync/);
    assert.doesNotMatch((await run(client(http(500)))).summary, /teamwain sync/);
  });
  test('an empty name or branch → 1', async () => {
    assert.equal((await run(client(env()), { APPROVAL_ENVIRONMENT: '' })).code, 1);
    assert.equal((await run(client(env()), { DEFAULT_BRANCH: '' })).code, 1);
  });
});
