// T5d: structure of the reusable workflow teamwain-deploy-command.yml and its caller template (text based, no YAML parser). The deploy of a project's OWN script: the rules that keep the token, the approval and the shell out of it.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TEMPLATE_DIR, WF_DIR, effectivePermissions, evalIf, ifOf, jobsOf, permissionsAt, read, runBlocks, stripComments, usesOf, ownEvent } from './wf-helpers.mjs';
import { TASKS } from '../run-task.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-deploy-command.yml'));
const tpl = read(join(TEMPLATE_DIR, 'deploy-command.yml'));
const code = stripComments(wf);
const jobs = jobsOf(wf);
const CHECKOUT = 'actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd';
const REAL = { 'inputs.dry-run': 'false', 'inputs.approval-environment': 'deploy-command', 'github.run_attempt': 1, 'github.event_name': 'workflow_dispatch', 'github.repository': 'o/r', 'inputs.repo': 'o/r', ...ownEvent('o/r'), 'github.ref': 'refs/heads/main', 'inputs.default-branch': 'main' };

describe('shape', () => {
  test('workflow_call only, `permissions: {}`, no own trigger / concurrency / inherit / id-token / write-all', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(code, /\n {2}(push|pull_request|pull_request_target|schedule|workflow_dispatch):/);
    assert.match(code, /^permissions: \{\}$/m);
    assert.doesNotMatch(code, /^concurrency:|^run-name:|secrets:\s*inherit|id-token|write-all|read-all/m);
  });
  test('jobs gate -> deploy -> after; permissions minimal; the caller grants exactly the union', () => {
    assert.deepEqual(Object.keys(jobs), ['gate', 'environment-check', 'deploy', 'after']);
    const eff = effectivePermissions(wf);
    assert.deepEqual(eff.gate, { contents: 'read' });
    assert.deepEqual(eff['environment-check'], { contents: 'read', actions: 'read' });
    assert.deepEqual(eff.deploy, { contents: 'read' });
    assert.deepEqual(eff.after, { contents: 'read', actions: 'write', issues: 'write' });
    assert.deepEqual(permissionsAt(tpl, 4), { contents: 'read', actions: 'write', issues: 'write' });
  });
  test('every action is pinned to a full SHA (or the teamwain tag actions); the checkout keeps no credentials', () => {
    for (const u of usesOf(wf)) assert.ok(u === CHECKOUT || /^teamwain\/teamwain\/actions\/(setup|run-task)@v0$/.test(u), u);
    for (const m of code.matchAll(/uses: actions\/checkout@[0-9a-f]{40}\n((?: {8,10}.+\n)+)/g)) assert.match(m[1], /persist-credentials: false/);
  });
  test('inputs reach scripts only through env (no `${{ inputs.* }}` inside `run:`)', () => {
    for (const b of runBlocks(wf)) assert.doesNotMatch(b, /\$\{\{/, b);
  });
  test('the task of the workflow is on the run-task allowlist', () => {
    assert.equal(TASKS['deploy-command'], 'adapters/deploy-command/bin/deploy-command.mjs');
    for (const t of ['deploy-command', 'rollback-gate', 'after-run']) assert.ok(Object.hasOwn(TASKS, t), t);
  });
});

describe('the approval is a GitHub environment, fail closed', () => {
  test('the job deploy waits for `environment: inputs.approval-environment`; the gate refuses a real run without it', () => {
    assert.match(jobs.deploy, /environment: \$\{\{ inputs\.approval-environment \}\}/);
    assert.match(jobs.gate, /if \[ "\$IN_DRY_RUN" = false \] && \[ -z "\$IN_APPROVAL_ENV" \]/);
  });
  test('deploy runs only for a real run with an environment, the first attempt, from the default branch (simulated `if`)', () => {
    const e = ifOf(jobs.deploy, 4);
    assert.equal(evalIf(e, REAL), true);
    for (const [k, v] of [['inputs.dry-run', 'true'], ['inputs.dry-run', ''], ['inputs.dry-run', 'False'], ['inputs.approval-environment', ''], ['github.run_attempt', 2], ['github.event_name', 'push'], ['github.ref', 'refs/heads/x'], ['github.repository', 'a/b']]) assert.equal(evalIf(e, { ...REAL, [k]: v }), false, `${k}=${v}`);
  });
  test('the dry-run switch fails closed: only the exact `false` is a real run', () => assert.match(code, /IN_DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}/));
  test('a requested rollback without a rollbackCommand stops the run BEFORE the deploy', () => {
    assert.match(jobs.gate, /A requested rollback must be available/);
    assert.match(jobs.gate, /\[ "\$ROLLBACK" = true \] && \[ "\$HAS_ROLLBACK" != true \]/);
    assert.match(jobs.deploy, /needs: \[gate, environment-check\]/);
    assert.match(jobs.gate, /task: rollback-gate/);
  });
});

describe('the deploy token', () => {
  test('exists in exactly two steps (deploy, rollback) of the deploy job; never in the gate, the build, the install or the after job', () => {
    assert.equal([...code.matchAll(/secrets\[inputs\.token-secret\]/g)].length, 2);
    assert.doesNotMatch(stripComments(jobs.gate), /secrets\.|secrets\[/);
    assert.doesNotMatch(stripComments(jobs.after), /token-secret|TEAMWAIN_DEPLOY_TOKEN/);
    const steps = stripComments(jobs.deploy).split(/\n {6}- /);
    for (const s of steps) {
      const has = /secrets\[inputs\.token-secret\]/.test(s);
      const name = /name: (.+)/.exec(s)?.[1] ?? '';
      assert.equal(has, name === 'Deploy' || name === 'Rollback after a red smoke', name);
    }
    assert.equal([...code.matchAll(/TEAMWAIN_DEPLOY_TOKEN: \$\{\{ secrets\[inputs\.token-secret\] \}\}/g)].length, 2);
  });
  test('no github.token in the deploy job; the install and build steps run without lifecycle scripts', () => {
    assert.doesNotMatch(stripComments(jobs.deploy), /github\.token|GH_TOKEN|GITHUB_TOKEN/);
    assert.equal([...code.matchAll(/NPM_CONFIG_IGNORE_SCRIPTS: 'true'/g)].length, 4);
  });
  test('the commands run through the task (argv, no shell): no `${{ }}` command line, no eval, no `bash -c` of a config value', () => {
    assert.doesNotMatch(code, /\beval\b/);
    const tasks = [...code.matchAll(/task: deploy-command\n\s+args: (.+)/g)].map((m) => m[1]);
    assert.deepEqual(tasks, ['--which=check --github-output', '--which=build', '--which=deploy', '--which=smoke', '--which=rollback']);
    assert.ok(jobs.deploy.includes('bash -ec "$INSTALL_COMMAND"')); // the project's own install command, as the hosting deploy
  });
  test('the order in the deploy job: install -> build -> deploy -> smoke -> rollback -> verdict; the rollback only after a red smoke AND a gate request', () => {
    const idx = ['- name: Install dependencies', '- name: Build', '- name: Deploy\n', '- name: Smoke', '- name: Rollback after', '- name: The smoke decides'].map((n) => jobs.deploy.indexOf(n));
    assert.ok(idx.every((i) => i >= 0), idx.join());
    assert.deepEqual([...idx].sort((a, b) => a - b), idx);
    assert.match(jobs.deploy, /if: steps\.smoke\.outcome == 'failure' && needs\.gate\.outputs\.rollback == 'true'/);
  });
});

describe('after (window / hotfix summary)', () => {
  test('only for origin window | hotfix, always(), on the notify environment; manual runs stay silent', () => {
    const e = ifOf(jobs.after, 4);
    const ctx = { 'inputs.origin': 'window', 'github.event_name': 'workflow_dispatch', 'github.repository': 'o/r', 'inputs.repo': 'o/r', ...ownEvent('o/r'), 'github.ref': 'refs/heads/main', 'inputs.default-branch': 'main' };
    assert.equal(evalIf(e, ctx), true); assert.equal(evalIf(e, { ...ctx, 'inputs.origin': 'hotfix' }), true); assert.equal(evalIf(e, { ...ctx, 'inputs.origin': 'manual' }), false);
    assert.match(jobs.after, /environment: \$\{\{ inputs\.notify-environment \}\}/);
    assert.match(jobs.after, /task: after-run/);
  });
});

describe('caller template', () => {
  test('workflow_dispatch only; declares the inputs the window sends; shares the group `deploy`; `deploy-` file name', () => {
    assert.match(tpl, /^on:\n {2}workflow_dispatch:/m);
    for (const i of ['codebase', 'only', 'dry_run', 'include_critical', 'mode', 'origin', 'context']) assert.match(tpl, new RegExp(`^      ${i}:`, 'm'), i);
    assert.match(tpl, /concurrency:\n {2}group: deploy\n {2}cancel-in-progress: false/);
    assert.match(tpl, /^permissions: \{\}$/m);
    assert.match(tpl, /dry_run:[\s\S]*?default: true/);
  });
  test('passes only what the reusable workflow declares; the dry run is the default and `dry-run` is passed as a string', () => {
    const declared = new Set([...(/on:\n {2}workflow_call:\n {4}inputs:\n([\s\S]*?)\n {4}secrets:/.exec(wf)[1]).matchAll(/^ {6}([a-z-]+):$/gm)].map((m) => m[1]));
    const passed = [...(/ {4}with:\n([\s\S]*?)\n {4}secrets:/.exec(tpl)[1]).matchAll(/^ {6}([a-z-]+):/gm)].map((m) => m[1]);
    for (const p of passed) assert.ok(declared.has(p), p);
    assert.match(tpl, /dry-run: \$\{\{ format\('\{0\}', inputs\.dry_run\) \}\}/);
    assert.doesNotMatch(tpl, /secrets: inherit/);
  });
});
