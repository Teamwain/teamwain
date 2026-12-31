// T2g4b3w (#123): structure of the request and the tap of the new functions (teamwain-newfn-request.yml, teamwain-newfn-tap.yml) and their caller templates. Port of the workflow part of the upstream
// newfn-approval.test.mjs and newfn-run.test.mjs: the HMAC key only in the jobs `request` / `tap`, the nonce only from the event file, the job `run` without the key, `settle` with `statuses: write` only, permissions
// EQUAL to upstream per job. Text based on purpose (no YAML parser). Nothing here starts a workflow or touches a network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TASKS } from '../run-task.mjs';
import { DEPLOY_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, evalIf, ifOf, jobsOf, read, runBlocks, stripComments, triggersOf, usesOf, SKIP_NO_UPSTREAM , readUp, ownEvent } from './wf-helpers.mjs';

const REQ = 'teamwain-lib-newfn-request.yml';
const TAP = 'teamwain-lib-newfn-tap.yml';
const req = read(join(WF_DIR, REQ));
const tap = read(join(WF_DIR, TAP));
const upReq = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[REQ]));
const upTap = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[TAP]));
const tplReq = stripComments(read(join(TEMPLATE_DIR, 'newfn-request.yml')));
const tplTap = stripComments(read(join(TEMPLATE_DIR, 'newfn-tap.yml')));
const tplDep = stripComments(read(join(TEMPLATE_DIR, 'deploy-new-fn.yml')));
const rJobs = jobsOf(req);
const tJobs = jobsOf(tap);
const BASE = { 'github.event_name': 'workflow_dispatch', 'github.repository': 'acme/demo', 'github.ref': 'refs/heads/main', 'inputs.repo': 'acme/demo', ...ownEvent('acme/demo'), 'inputs.default-branch': 'main' };
const KEY = /RELEASE_APPROVAL_HMAC_KEY|secrets\.APPROVAL_HMAC_KEY/;

describe('newfn request and tap: jobs and permissions (= upstream)', () => {
  test('the jobs are the upstream jobs, nothing is added or left out; workflow_call only; permissions: {} at the workflow level', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(Object.keys(rJobs).sort(), Object.keys(jobsOf(upReq)).sort());
    assert.deepEqual(Object.keys(tJobs).sort(), Object.keys(jobsOf(upTap)).sort());
    assert.deepEqual(Object.keys(tJobs).sort(), ['run', 'settle', 'tap']);
    for (const t of [req, tap]) { assert.deepEqual(triggersOf(t), ['workflow_call']); assert.match(stripComments(t), /^permissions: \{\}$/m); }
  });
  test('every job has its own permissions block EQUAL to upstream; no id-token anywhere; the rights of the jobs are the minimum', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const [ours, theirs] of [[effectivePermissions(req), effectivePermissions(upReq)], [effectivePermissions(tap), effectivePermissions(upTap)]]) {
      for (const [id, p] of Object.entries(ours)) assert.deepEqual(p, theirs[id], id);
    }
    for (const [id, block] of [...Object.entries(rJobs), ...Object.entries(tJobs)]) assert.ok(/^ {4}permissions:/m.test(block), `${id}: own permissions block`);
    assert.doesNotMatch(stripComments(req + tap), /id-token|CAPTAIN_WORKFLOWS_TOKEN|GITHUB_RELEASE_APPROVAL_TOKEN|google-github-actions/, 'no cloud identity, no PAT, no token with the right `workflows`');
    assert.deepEqual(effectivePermissions(tap).settle, { contents: 'read', statuses: 'write' });
    assert.deepEqual(effectivePermissions(tap).run, { contents: 'read', actions: 'write', 'pull-requests': 'read' });
    assert.deepEqual(effectivePermissions(tap).tap, { contents: 'read', actions: 'read', statuses: 'write' });
    assert.deepEqual(effectivePermissions(req).request, { contents: 'read', statuses: 'write', actions: 'read' });
    assert.deepEqual(effectivePermissions(req).check, { contents: 'read' });
  });
  // parity: strážný test workflowů: klíč jen v jobu tap a v žádosti; nonce jen ze souboru události; job run bez klíče; jen master
  test('the HMAC key only in the step of the job `tap` and of the job `request`; the nonce only from the event file; the job `run` has no key; the default branch only', () => {
    assert.match(tJobs.tap, /^ {4}environment: \$\{\{ inputs\.workflows-environment \}\}$/m);
    assert.match(tJobs.tap, /RELEASE_APPROVAL_HMAC_KEY: \$\{\{ secrets\.APPROVAL_HMAC_KEY \}\}/);
    assert.match(rJobs.request, /^ {4}environment: \$\{\{ inputs\.workflows-environment \}\}$/m);
    assert.match(rJobs.request, /RELEASE_APPROVAL_HMAC_KEY: \$\{\{ secrets\.APPROVAL_HMAC_KEY \}\}/);
    for (const [label, block] of [['run', tJobs.run], ['settle', tJobs.settle], ['check', rJobs.check]]) assert.doesNotMatch(block, KEY, `${label}: no key`);
    // the key is only in the `env` of ONE step: never the job env, the workflow env, a `with:` or a `run:`
    for (const [label, block] of [['tap', tJobs.tap], ['request', rJobs.request]]) {
      assert.equal((block.match(/RELEASE_APPROVAL_HMAC_KEY/g) ?? []).length, 1, `${label}: one mention`);
      assert.match(block, /^ {8}env:\n(?: {10}.*\n)*? {10}RELEASE_APPROVAL_HMAC_KEY: /m, `${label}: in the step env`);
    }
    assert.doesNotMatch(tap.split('\njobs:\n')[0] + req.split('\njobs:\n')[0], KEY, 'not at the workflow level');
    for (const body of runBlocks(req + tap)) assert.doesNotMatch(body, /HMAC|APPROVAL_HMAC_KEY/);
    assert.doesNotMatch(stripComments(tap), /inputs\.nonce|github\.event\.inputs/, 'the nonce must not reach env, with or the run name: this workflow has no input for it');
    assert.match(tplTap, /^run-name: .* r=\$\{\{ inputs\.run \}\} /m, 'r=<run> in the run name (one-time use in the webhook and in the tap)');
    assert.doesNotMatch(tplTap, /run-name:.*nonce/);
    for (const block of [tJobs.tap, tJobs.run]) { assert.match(block, /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/); assert.match(block, /ref: \$\{\{ inputs\.default-branch \}\}/); }
    assert.match(tJobs.run, /needs\.tap\.outputs\.approved == 'true'/);
    assert.match(tJobs.run, /args: --functions \$\{\{ needs\.tap\.outputs\.names \}\} --list-hash \$\{\{ needs\.tap\.outputs\.h \}\} --request-sha \$\{\{ inputs\.request-sha \}\} --deadline-min/);
    assert.match(tJobs.tap, /fetch-depth: 0/);
    assert.match(rJobs.check, /task: newfn-request\n {10}args: --names-at HEAD/);
    assert.match(rJobs.request, /task: newfn-request\n {10}args: --request/);
  });
  // parity: #1084: release-newfn-tap.yml — otisk z tapu do běhu, settle jen statuses: write a jen po neúspěchu
  test('the hash of the tap goes to the run; `settle` only after a failure, with `statuses: write`, no secret, no environment, no id-token, no actions: write', () => {
    assert.match(tJobs.tap, /^ {6}h: \$\{\{ steps\.tap\.outputs\.h \}\}$/m);
    assert.match(tJobs.settle, /needs\.run\.result != 'success' \|\| needs\.run\.outputs\.ok != 'true'/);
    assert.match(tJobs.settle, /permissions:\n {6}contents: read\n {6}statuses: write\n {4}steps:/);
    assert.doesNotMatch(tJobs.settle, /secrets\.|environment:|id-token|actions: write/);
    assert.match(tJobs.settle, /args: --settle-failed/);
    const ctx = { ...BASE, 'needs.tap.outputs.approved': 'true', 'needs.run.result': 'success', 'needs.run.outputs.ok': 'true' };
    const settle = (patch) => evalIf(ifOf(tJobs.settle, 4), { ...ctx, ...patch });
    assert.equal(settle({}), false, 'a complete deploy settles nothing');
    for (const bad of [{ 'needs.run.result': 'failure' }, { 'needs.run.result': 'cancelled' }, { 'needs.run.result': 'skipped' }, { 'needs.run.outputs.ok': '' }, { 'needs.run.outputs.ok': 'false' }]) assert.equal(settle(bad), true, JSON.stringify(bad));
    assert.equal(settle({ 'needs.run.result': 'failure', 'needs.tap.outputs.approved': 'false' }), false, 'a tap that was not an approval settles nothing');
    for (const bad of [{ 'github.ref': 'refs/heads/other' }, { 'github.repository': 'evil/fork' }, { 'github.event_name': 'push' }]) assert.equal(settle({ 'needs.run.result': 'failure', ...bad }), false, JSON.stringify(bad));
  });
  test('the run: one at a time by a job-level group, never cancelled; no workflow-level group; a crash or a cancel is reported through the notify adapter; the dispatched deploy is not given a key', () => {
    assert.doesNotMatch(stripComments(tap), /^concurrency:/m, 'no workflow-level group');
    assert.match(tJobs.run, /\n {4}concurrency:\n {6}group: \$\{\{ inputs\.group-prefix \}\}newfn-run\n {6}cancel-in-progress: false\n/);
    assert.match(tJobs.run, /if: failure\(\) \|\| cancelled\(\)\n(?: {8}.*\n)*? {8}uses: teamwain\/teamwain\/actions\/run-task@v0\n(?: {8}.*\n)*?(?: {10}.*\n)*? {10}task: admin-notify/);
    assert.match(tJobs.run, /^ {4}environment: \$\{\{ inputs\.notify-environment \}\}$/m);
    assert.match(tJobs.run, /timeout-minutes: 350/);
    assert.doesNotMatch(tJobs.run, /environment: \$\{\{ inputs\.workflows-environment/, 'the run holds the notify environment, never the one of the key');
    const guard = tJobs.run.split('- name: Guard and validation of the approved list')[1].split('\n      # actions/checkout')[0];
    for (const v of ['IN_NAMES', 'IN_HASH', 'IN_SHA', 'IN_DEADLINE']) assert.match(guard, new RegExp(`"\\$${v}" =~`), `${v} is validated`);
    assert.match(guard, /"\$GITHUB_REF" != "\$GUARD_REF"/);
    assert.match(tJobs.tap.split('steps:')[1], /^\s*- uses: actions\/checkout@/, 'the tap takes the default branch with the full history');
  });
  test('the request: the check before the paid job (no secret, no environment), fail safe has=true; fetch-depth not needed here (the tap counts the list at the SHA)', () => {
    assert.doesNotMatch(rJobs.check, /environment:|secrets\./);
    assert.match(rJobs.check, /echo "has=true" >> "\$GITHUB_OUTPUT"\n(?: {10}.*\n)*? {10}if \[ "\$NAMES_OUTCOME" != success \]/);
    assert.match(rJobs.check, /continue-on-error: true/);
    assert.match(rJobs.request, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}/, 'the hosted job: the key must not reach a shared server');
    assert.match(rJobs.request, /needs: check/);
    const ctx = { ...BASE, 'github.event_name': 'schedule', 'needs.check.outputs.has': 'true' };
    assert.equal(evalIf(ifOf(rJobs.request, 4), ctx), true);
    assert.equal(evalIf(ifOf(rJobs.request, 4), { ...ctx, 'needs.check.outputs.has': 'false' }), false, 'no new function = no paid minute');
    assert.equal(evalIf(ifOf(rJobs.request, 4), { ...ctx, 'github.repository': 'evil/fork' }), false);
    assert.equal(evalIf(ifOf(rJobs.request, 4), { ...ctx, 'github.event_name': 'push' }), false);
  });
});

describe('newfn request and tap: inputs, expressions, callers, no product constant', () => {
  test('no expression in `run:`; every `with:` key of the callers is an input of the reusable workflow, the required ones are given; every task is on the allowlist; ONE teamwain ref', () => {
    for (const code of [req, tap]) {
      for (const body of runBlocks(code)) { assert.doesNotMatch(body, /\$\{\{/, body.split('\n')[0]); assert.doesNotMatch(body, /github\.event\./, body.split('\n')[0]); }
      for (const m of stripComments(code).matchAll(/^\s+task:\s*(\S+)/gm)) assert.ok(Object.hasOwn(TASKS, m[1]), m[1]);
      const refs = new Set();
      for (const u of usesOf(code)) { const [p, ref] = u.split('@'); if (p.startsWith('teamwain/teamwain/')) refs.add(ref); else assert.match(ref, /^[0-9a-f]{40}$/, u); }
      assert.deepEqual([...refs], ['v0']);
      assert.equal((stripComments(code).match(/actions\/checkout@/g) ?? []).length, (stripComments(code).match(/persist-credentials: false/g) ?? []).length);
    }
    const inputNames = (code) => [...(/\n {4}inputs:\n((?: {6,}.*\n)+)/.exec(`\n${stripComments(code)}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):/gm)].map((m) => m[1]);
    for (const [code, tpl] of [[req, tplReq], [tap, tplTap]]) {
      const names = inputNames(code);
      const given = [...(/\n {4}with:\n((?: {6}.*\n)+)/.exec(`\n${tpl}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):/gm)].map((m) => m[1]);
      for (const k of given) assert.ok(names.includes(k), `unknown input ${k}`);
      for (const n of names) if (new RegExp(`^ {6}${n}: \\{[^}]*required: true`, 'm').test(stripComments(code))) assert.ok(given.includes(n), `required input ${n} is given`);
    }
    assert.match(tplTap, /request-sha: \$\{\{ inputs\.sha \}\}/);
    assert.match(tplTap, /^ {6}(?:action|sha|run|nonce):/m);
    for (const k of ['action', 'sha', 'run', 'nonce']) assert.match(tplTap, new RegExp(`\\n {6}${k}:\\n {8}description: `), `the tap dispatch input ${k}`);
  });
  test('the callers own the trigger (workflow_dispatch only), the group and the permissions; the tap has no group of its own (the job `run` has it); the secrets are passed by name, never `inherit`', () => {
    for (const tpl of [tplReq, tplTap]) { assert.deepEqual(triggersOf(tpl), ['workflow_dispatch']); assert.match(tpl, /^permissions: \{\}$/m); assert.doesNotMatch(tpl, /secrets:\s*inherit|schedule:|pull_request/); }
    assert.equal(/^concurrency:\n {2}group: (\S+)/m.exec(tplReq)?.[1], 'newfn-request');
    assert.doesNotMatch(tplTap, /^concurrency:/m);
    assert.match(tplReq, /permissions:\n {6}contents: read\n {6}statuses: write\n {6}actions: read/);
    assert.match(tplTap, /permissions:\n {6}contents: read\n {6}actions: write\n {6}statuses: write\n {6}pull-requests: read/);
    assert.match(tplTap, /^run-name: Tap new functions \(.*\) r=\$\{\{ inputs\.run \}\} sha=\$\{\{ inputs\.sha \}\}$/m);
    assert.match(tplDep, /^run-name: .* fn=\$\{\{ inputs\.function \}\}$/m, '`newfn-run` finds its run by the tail fn=<list>');
    for (const t of [req, tap]) assert.deepEqual([...new Set([...stripComments(t).matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]))].sort(), t === req ? ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'].filter((n) => stripComments(t).includes(`secrets.${n}`)) : ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
  });
  test('no product constant: no project, runner, branch, secret, repository or channel name of the first user (the secret NAMES are inputs of the callers)', () => {
    const FORBIDDEN = /partner-?mood|pm-arm64|pm-deploy|pm-ctl|release-newfn|captain-workflows|factory-secrets|\bmaster\b|FilHerCZ\/(?!teamwain)|europe-west|Europe\/Prague|ASTRO_|CTL_RUNS_ON|376ec/i;
    for (const [label, text] of [['request', stripComments(req)], ['tap', stripComments(tap)], ['template request', tplReq], ['template tap', tplTap]]) assert.doesNotMatch(text, FORBIDDEN, label);
  });
});

// T34 (#489): the captain sends ONE request for the tap after its merges (job `newfn_request` of teamwain-captain-after.yml).
// "Nothing without a new function" and "nothing twice for the same list" are decided by the called workflow (job `check`) and by `requestApproval` (core/train/__tests__/newfn-approval.test.mjs); here the wiring.
describe('captain wiring of the new-function request (T34)', () => {
  const after = read(join(WF_DIR, 'teamwain-captain-after.yml'));
  const job = jobsOf(after).newfn_request;
  const ctx = { ...BASE, 'inputs.dry': 'false', 'inputs.newfn-request': 'true' };
  test('the job calls the reusable request workflow after the merges, with the permissions of the called one and no secret of its own', () => {
    assert.ok(job, 'job newfn_request exists');
    assert.match(job, /needs: \[after_merge\]/);
    assert.match(job, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-lib-newfn-request\.yml@v0/);
    assert.match(job, /permissions:\n {6}contents: read\n(?: {6}#.*\n)* {6}statuses: write\n(?: {6}#.*\n)* {6}actions: read\n/);
    assert.match(job, /\n {4}secrets: inherit\n/);
    assert.doesNotMatch(job, /\n {4}environment:|id-token|\$\{\{ secrets\.|actions: write/);
    for (const k of ['repo', 'default-branch', 'runs-on', 'runs-on-light', 'workflows-environment']) assert.match(job, new RegExp(`\\n {6}${k}: \\$\\{\\{ inputs\\.${k} \\}\\}`), k);
  });
  test('the captain summary and the other jobs do not wait for it (nothing needs newfn_request)', () => {
    for (const [id, block] of Object.entries(jobsOf(after))) if (id !== 'newfn_request') assert.doesNotMatch(/^ {4}needs: .*$/m.exec(block)?.[0] ?? '', /newfn_request/, id);
  });
  test('it runs only live, only with CAPTAIN_NEWFN_REQUEST=true, only for the own repository and the captain events', () => {
    const cond = ifOf(job, 4);
    assert.equal(evalIf(cond, ctx), true);
    assert.equal(evalIf(cond, { ...ctx, 'inputs.dry': 'true' }), false, 'a dry run sends nothing');
    assert.equal(evalIf(cond, { ...ctx, 'inputs.newfn-request': 'false' }), false, 'switched off = no behaviour change');
    assert.equal(evalIf(cond, { ...ctx, 'inputs.newfn-request': 'TRUE' }), false, 'exact value only');
    assert.equal(evalIf(cond, { ...ctx, 'github.repository': 'evil/fork' }), false);
    assert.equal(evalIf(cond, { ...ctx, 'github.event_name': 'push' }), false);
  });
  test('the captain reads the repository variable (exact value) and passes it; the captain-after file reads none; the caller template names the switch', () => {
    assert.match(stripComments(read(join(WF_DIR, 'teamwain-lib-captain.yml'))), /newfn-request: \$\{\{ vars\.CAPTAIN_NEWFN_REQUEST == 'true' && 'true' \|\| 'false' \}\}/);
    assert.doesNotMatch(stripComments(after), /vars\./);
    assert.match(read(join(TEMPLATE_DIR, 'captain.yml')), /CAPTAIN_NEWFN_REQUEST=true/);
  });
});
