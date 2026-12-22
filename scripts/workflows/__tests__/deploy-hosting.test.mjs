// T2g4b2 (#104): structure of the hosting workflows (teamwain-deploy-hosting.yml, teamwain-deploy-hosting-rollback.yml) and their caller templates: the jobs of the upstream workflows (the approval job of the rollback deliberately
// replaced by an environment), permissions per job EQUAL to upstream, the WIF login only where it deploys / plans / rolls back, the access token only in step env, no expression in `run:`, validated inputs, fail-closed switches,
// no product constant. Text based on purpose (no YAML parser), like the other workflow tests. Nothing here starts a workflow or touches a network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TASKS } from '../run-task.mjs';
import { DEPLOY_OMITTED, DEPLOY_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, evalIf, ifOf, jobsOf, read, runBlocks, stripComments, triggersOf, usesOf, SKIP_NO_UPSTREAM , readUp, ownEvent } from './wf-helpers.mjs';

const DEP = 'teamwain-lib-deploy-hosting.yml';
const RB = 'teamwain-lib-deploy-hosting-rollback.yml';
const dep = read(join(WF_DIR, DEP));
const rb = read(join(WF_DIR, RB));
const upDep = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[DEP]));
const upRb = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[RB]));
const depCode = stripComments(dep);
const rbCode = stripComments(rb);
const tplDep = read(join(TEMPLATE_DIR, 'deploy-hosting.yml'));
const tplRb = read(join(TEMPLATE_DIR, 'deploy-hosting-rollback.yml'));
const dJobs = jobsOf(dep);
const rJobs = jobsOf(rb);
const stepsOf = (block) => block.split(/\n {6}- /).slice(1).map((s) => `- ${s}`);
const stepNamed = (block, re) => stepsOf(block).find((s) => re.test(/name: (.*)/.exec(s)?.[1] ?? s.split('\n')[0]));
const authSteps = (block) => stepsOf(block).filter((s) => /google-github-actions\/auth@/.test(s));
const BASE = { 'github.event_name': 'workflow_dispatch', 'github.repository': 'acme/demo', 'github.ref': 'refs/heads/main', 'inputs.repo': 'acme/demo', ...ownEvent('acme/demo'), 'inputs.default-branch': 'main' };

describe('hosting deploy workflow: jobs and permissions (= upstream)', () => {
  test('the jobs are the upstream jobs; nothing is added or left out', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(Object.keys(dJobs).sort(), Object.keys(jobsOf(upDep)).filter((j) => !DEPLOY_OMITTED[DEP].includes(j)).sort());
    assert.deepEqual(Object.keys(dJobs).sort(), ['deploy', 'notify', 'smoke-web']);
  });
  test('workflow_call only; permissions: {} at the workflow level; every job has its own block EQUAL to upstream; id-token only in `deploy`', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(triggersOf(dep), ['workflow_call']);
    assert.match(depCode, /^permissions: \{\}$/m);
    const ours = effectivePermissions(dep);
    const theirs = effectivePermissions(upDep);
    for (const id of Object.keys(dJobs)) {
      assert.ok(/^ {4}permissions:/m.test(dJobs[id]), `${id}: own permissions block`);
      assert.deepEqual(ours[id], theirs[id], id);
      assert.equal(/id-token: write/.test(dJobs[id]), id === 'deploy', `${id}: id-token`);
      assert.equal(/google-github-actions\/auth@/.test(dJobs[id]), id === 'deploy', `${id}: login`);
    }
    assert.deepEqual(ours.deploy, { contents: 'read', 'id-token': 'write' }, 'the deploy job has no write right to the repository');
  });
  test('every job names the event, the repository and the default branch; the first step of `deploy` and `notify` is the guard', () => {
    for (const [id, block] of Object.entries(dJobs)) {
      const cond = block.slice(block.indexOf('    if:'), block.indexOf('    runs-on:'));
      assert.match(cond, /github\.event_name == 'workflow_dispatch'/, id);
      assert.match(cond, /github\.repository == inputs\.repo/, id);
      assert.match(cond, /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/, id);
    }
    for (const id of ['deploy', 'notify']) assert.match(stepsOf(dJobs[id])[0], /name: Guard \(default branch of this repository only\)\n {8}run: \|\n {10}if \[ "\$GITHUB_REPOSITORY" != "\$GUARD_REPO" \] \|\| \[ "\$GITHUB_REF" != "\$GUARD_REF" \]/, `${id}: the first-step guard`);
  });
  test('the conditions of the jobs, evaluated over the real YAML: a foreign repository / branch / event runs nothing; smoke only after a real, green deploy of the smoke site; notify never for origin=manual', () => {
    const ctx = { ...BASE, 'inputs.dry-run': 'false', 'inputs.smoke-site': 'site1', 'inputs.sites': 'site1,site2', 'needs.deploy.result': 'success', 'inputs.origin': 'window' };
    for (const id of Object.keys(dJobs)) {
      assert.equal(evalIf(ifOf(dJobs[id], 4), ctx), true, `${id}: base`);
      for (const bad of [{ 'github.ref': 'refs/heads/other' }, { 'github.repository': 'evil/fork' }, { 'github.event_name': 'push' }]) assert.equal(evalIf(ifOf(dJobs[id], 4), { ...ctx, ...bad }), false, `${id}: ${JSON.stringify(bad)}`);
    }
    const smoke = (patch) => evalIf(ifOf(dJobs['smoke-web'], 4), { ...ctx, ...patch });
    assert.equal(smoke({ 'inputs.dry-run': 'true' }), false, 'a dry run');
    assert.equal(smoke({ 'inputs.dry-run': '' }), false, 'anything but the exact false is a dry run');
    assert.equal(smoke({ 'needs.deploy.result': 'failure' }), false);
    assert.equal(smoke({ 'inputs.sites': 'site2' }), false, 'the smoke site was not deployed');
    assert.equal(smoke({ 'inputs.sites': '' }), true, 'an empty selection = every target');
    assert.equal(smoke({ 'inputs.smoke-site': '' }), false, 'no smoke site, no smoke');
    assert.equal(smoke({ 'inputs.sites': 'site10' }), false, 'a prefix of another name is not the site');
    const notify = (patch) => evalIf(ifOf(dJobs.notify, 4), { ...ctx, ...patch });
    assert.equal(notify({ 'inputs.origin': 'manual' }), false);
    assert.equal(notify({ 'inputs.origin': 'hotfix', 'needs.deploy.result': 'failure' }), true, 'a failed deploy is notified too');
  });
  test('runners come from inputs: the deploy runner for `deploy`, the control runner for the rest; no literal label; the environment only in `notify` (the only job with secrets)', () => {
    assert.match(dJobs.deploy, /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on-deploy\) \}\}$/m);
    for (const id of ['smoke-web', 'notify']) assert.match(dJobs[id], /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}$/m, id);
    assert.doesNotMatch(depCode, /^ {4}runs-on:[ \t]*(?!\$\{\{)\S/m);
    for (const [id, block] of Object.entries(dJobs)) assert.equal(/^ {4}environment:/m.test(block), id === 'notify', id);
    assert.doesNotMatch(depCode, /secrets:\s*inherit/);
    assert.deepEqual([...depCode.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]).sort(), ['NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
    for (const m of depCode.matchAll(/\$\{\{\s*secrets\.\w+/g)) assert.ok(dJobs.notify.includes(m[0]));
    assert.doesNotMatch(depCode, /EVENT_HMAC|FACTORY_EVENT/, 'the event hook is a pulpit of the product, not ported');
  });
  test('timeouts as upstream: deploy 45 min, smoke-web 5, notify 5', () => {
    for (const [id, min] of Object.entries({ deploy: 45, 'smoke-web': 5, notify: 5 })) assert.equal(Number(/^ {4}timeout-minutes: (\d+)/m.exec(dJobs[id])[1]), min, id);
  });
});

describe('hosting deploy workflow: token, login, install and the steps (#2002)', () => {
  test('three login attempts as upstream (only 1 and 2 are continue-on-error), all with token_format access_token and the credentials file for firebase; one mask before the first use', () => {
    const a = authSteps(dJobs.deploy);
    assert.equal(a.length, 3);
    for (const s of a) {
      assert.match(s, /token_format: access_token/);
      assert.match(s, /create_credentials_file: true/);
      assert.match(s, /workload_identity_provider: \$\{\{ inputs\.wif-provider \}\}/);
      assert.match(s, /service_account: \$\{\{ inputs\.deployer-sa \}\}/);
    }
    assert.equal((depCode.match(/continue-on-error: true/g) ?? []).length, 3, 'attempts 1, 2 and the report of the rules (it never fails the run)');
    assert.equal((depCode.match(/run: sleep 20/g) ?? []).length, 2);
    assert.ok(depCode.indexOf('add-mask::$GCP_ACCESS_TOKEN') > depCode.indexOf('attempt 3') && depCode.indexOf('add-mask::$GCP_ACCESS_TOKEN') < depCode.indexOf('run: firebase deploy'));
  });
  test('the token goes only to `env` of the steps that read it: never GITHUB_ENV, a job output, a run block or a with / args', () => {
    for (const code of [depCode, rbCode]) {
      assert.doesNotMatch(code, /GITHUB_ENV/);
      for (const line of code.split('\n').filter((l) => /outputs\.access_token/.test(l))) assert.match(line, /^ {10}GCP_ACCESS_TOKEN: \$\{\{ steps\.auth\w* ?\.?outputs\.access_token|^ {10}GCP_ACCESS_TOKEN: \$\{\{ steps\.auth1\.outputs/, line);
    }
    for (const body of [...runBlocks(dep), ...runBlocks(rb)]) assert.doesNotMatch(body, /access_token|GCP_ACCESS_TOKEN=|GITHUB_OUTPUT.*TOKEN/, body.split('\n')[0]);
    assert.doesNotMatch(/\n {4}outputs:\n((?: {6}.*\n)+)/.exec(`\n${dJobs.deploy}\n`)?.[1] ?? '', /access_token|TOKEN/);
  });
  test('the install runs per target directory without lifecycle scripts whatever the project command is; the directory list is validated before `cd`', () => {
    const s = stepNamed(dJobs.deploy, /Install dependencies/);
    assert.match(s, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
    assert.match(s, /INSTALL_COMMAND: \$\{\{ inputs\.install-command \}\}/);
    assert.match(s, /\(cd "\$d" && bash -ec "\$INSTALL_COMMAND"\)/);
    assert.match(s, /\[\[ "\$d" =~ \^\[A-Za-z0-9\._\]\[A-Za-z0-9\._\/-\]\*\$ && "\$d" != \*\.\.\* \]\]/);
    assert.ok(depCode.indexOf('task: hosting-config') < depCode.indexOf('Install dependencies'), 'an unknown target stops before any install');
    assert.match(stepNamed(dJobs.deploy, /Build the targets/), /if: inputs\.build-command != ''/);
  });
  // parity: id-token: write jen v plan, approval, rollback; runners po jobech
  // parity: jen workflow_dispatch; workflow-level permissions: {}
  test('the deploy uses the config of the selected targets only (the predeploy filter is by `target`), dry run by default, a real deploy only for the exact false', () => {
    assert.match(depCode, /IN_DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}/);
    assert.doesNotMatch(depCode, /inputs\.dry-run == 'true'|inputs\.dry-run != 'true'/);
    for (const m of depCode.matchAll(/inputs\.dry-run (==|!=) '(\w+)'/g)) assert.equal(m[2], 'false');
    assert.match(stepNamed(dJobs.deploy, /Hosting \(dry run\)/), /if: inputs\.dry-run != 'false'\n(?:.*\n)*? {8}run: firebase deploy --config firebase\.hosting\.json --only "\$ONLY" --project "\$PROJECT_ID" --non-interactive --dry-run/);
    const real = stepNamed(dJobs.deploy, /Hosting \(deploy\)/);
    assert.match(real, /if: inputs\.dry-run == 'false'/);
    assert.doesNotMatch(real, /--dry-run/);
    assert.equal((depCode.match(/run: firebase deploy /g) ?? []).length, 2);
    assert.match(depCode, /rm -f -- gha-creds-\*\.json firebase\.hosting\.json/);
  });
  test('#2002: sha is an ancestor of the default branch, only from the window / a hotfix, at most max-behind commits behind; a checkout of the sha with the full history', () => {
    const s = stepNamed(dJobs.deploy, /The sha is an ancestor/);
    assert.match(s, /if: inputs\.sha != ''/);
    assert.match(s, /git merge-base --is-ancestor "\$IN_SHA" "origin\/\$DEFAULT_BRANCH"/);
    assert.match(s, /\[ "\$IN_ORIGIN" != manual \] && \[ "\$\(git rev-list --count "\$IN_SHA\.\.origin\/\$DEFAULT_BRANCH"\)" -le "\$IN_MAX_BEHIND" \]/);
    assert.match(depCode, /ref: \$\{\{ inputs\.sha \|\| github\.sha \}\}\n {10}fetch-depth: \$\{\{ inputs\.sha == '' && 1 \|\| 0 \}\}/);
    assert.match(depCode, /max-behind:\n {8}description: .*\n {8}type: string\n {8}required: false\n {8}default: '50'/);
    assert.ok(depCode.indexOf('The sha is an ancestor') < depCode.indexOf('task: hosting-config'), 'nothing of the checkout runs before the ancestor check');
  });
  test('the report of the rules is read only: no --expect-zero, never fails the run, the token only in its env', () => {
    const s = stepNamed(dJobs.deploy, /Rules and indexes/);
    assert.match(s, /continue-on-error: true/);
    assert.match(s, /task: rules-drift\n {10}args: --github-output$/m);
    assert.doesNotMatch(s, /expect-zero/);
  });
});

describe('hosting rollback workflow: jobs, approval and permissions', () => {
  test('the jobs are the upstream jobs minus `approval` (replaced by the environment of `rollback`); nothing else is added', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(Object.keys(rJobs).sort(), Object.keys(jobsOf(upRb)).filter((j) => !DEPLOY_OMITTED[RB].includes(j)).sort());
    assert.deepEqual(DEPLOY_OMITTED[RB], ['approval']);
  });
  // parity: jen workflow_dispatch; workflow-level permissions: {}
  test('workflow_call only; permissions: {} at the workflow level; every job has its own block; at most what upstream grants', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(triggersOf(rb), ['workflow_call']);
    assert.match(rbCode, /^permissions: \{\}$/m);
    const ours = effectivePermissions(rb);
    const theirs = effectivePermissions(upRb);
    for (const id of Object.keys(rJobs)) {
      assert.ok(/^ {4}permissions:/m.test(rJobs[id]), `${id}: own permissions block`);
      assert.deepEqual(ours[id], theirs[id], id);
    }
  });
  // parity: id-token: write jen v plan, approval, rollback; runners po jobech
  test('id-token and the login only in `plan` and `rollback` (the approval job of upstream is gone); the control runner for guard / smoke, the deploy runner for plan / rollback', () => {
    for (const [id, block] of Object.entries(rJobs)) {
      assert.equal(/id-token: write/.test(block), ['plan', 'rollback'].includes(id), `${id}: id-token`);
      assert.equal(/google-github-actions\/auth@/.test(block), ['plan', 'rollback'].includes(id), `${id}: login`);
      for (const [k, v] of Object.entries(effectivePermissions(rb)[id])) if (k !== 'id-token') assert.equal(v, 'read', `${id}: ${k}`);
    }
    assert.deepEqual(effectivePermissions(rb).guard, { contents: 'read', actions: 'read' });
    for (const id of ['plan', 'rollback']) assert.match(rJobs[id], /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on-deploy\) \}\}$/m, id);
    for (const id of ['guard', 'smoke']) assert.match(rJobs[id], /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}$/m, id);
    for (const id of ['plan', 'rollback']) {
      const [s] = authSteps(rJobs[id]);
      assert.match(s, /token_format: access_token/);
      assert.match(s, /create_credentials_file: false/);
    }
  });
  // parity: rollback: needs approval + run_attempt == 1; volá --apply --expect s cílem z plánu
  test('rollback: needs the plan, a real run, an approval environment, the first attempt; calls --apply --expect with the target of the plan; smoke needs rollback', () => {
    assert.match(rJobs.plan, /^ {4}needs: guard$/m, 'the plan (the first job with the cloud identity) waits for the guard');
    assert.match(rJobs.rollback, /^ {4}needs: plan$/m);
    const cond = ifOf(rJobs.rollback, 4);
    for (const part of ["inputs.dry-run == 'false'", "inputs.approval-environment != ''", 'github.run_attempt == 1']) assert.ok(cond.includes(part), part);
    assert.match(rJobs.rollback, /^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m);
    assert.match(rJobs.rollback, /args: --site=\$\{\{ inputs\.site \}\} --apply --expect=\$\{\{ needs\.plan\.outputs\.approval \}\}/);
    assert.match(rJobs.smoke, /^ {4}needs: rollback$/m);
    for (const id of ['guard', 'plan', 'smoke']) assert.doesNotMatch(rJobs[id], /^ {4}environment:/m, id);
  });
  test('the rollback conditions over the real YAML: no apply without an approval environment, a re-run, a dry run or a foreign branch; the smoke only after a successful rollback', () => {
    const ctx = { ...BASE, 'inputs.dry-run': 'false', 'inputs.approval-environment': 'approval', 'github.run_attempt': 1 };
    const rollback = (patch) => evalIf(ifOf(rJobs.rollback, 4), { ...ctx, ...patch });
    assert.equal(rollback({}), true);
    for (const bad of [{ 'inputs.approval-environment': '' }, { 'github.run_attempt': 2 }, { 'inputs.dry-run': 'true' }, { 'inputs.dry-run': '' }, { 'github.ref': 'refs/heads/other' }, { 'github.repository': 'evil/fork' }, { 'github.event_name': 'push' }]) {
      assert.equal(rollback(bad), false, JSON.stringify(bad));
    }
    const smoke = (r) => evalIf(ifOf(rJobs.smoke, 4), { ...ctx, 'needs.rollback.result': r });
    assert.equal(smoke('success'), true);
    for (const r of ['skipped', 'failure', 'cancelled']) assert.equal(smoke(r), false, r);
  });
  test('a real run without the environment is refused already by the guard job (fail closed); the expected target must equal the planned one', () => {
    const g = stepNamed(rJobs.guard, /Guard \(default branch/);
    assert.match(g, /if \[ "\$IN_DRY_RUN" = false \] && \[ -z "\$IN_APPROVAL_ENV" \]; then\n {12}echo "::error::A real rollback needs the input approval-environment/);
    const r = stepNamed(rJobs.rollback, /Guard \(default branch, first attempt\)/);
    assert.match(r, /if \[ -n "\$IN_EXPECT" \] && \[ "\$IN_EXPECT" != "\$PLANNED" \]; then/);
    assert.match(r, /\[ "\$GITHUB_RUN_ATTEMPT" = 1 \]/);
    assert.match(rbCode, /IN_DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}/);
    for (const m of rbCode.matchAll(/inputs\.dry-run (==|!=) '(\w+)'/g)) assert.equal(m[2], 'false');
  });
  test('the guard refuses a rollback while the hosting deploy runs or waits (the API, read only; an unreadable list = a refusal)', () => {
    const s = stepNamed(rJobs.guard, /No hosting deploy runs or waits/);
    for (const st of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) assert.ok(s.includes(st), st);
    assert.match(s, /\|\| \{ echo "::error::The list of the runs of \$IN_DEPLOY_WORKFLOW failed\."; exit 1; \}/);
    assert.match(s, /\[\[ "\$n" =~ \^\[0-9\]\+\$ \]\] \|\| \{ echo "::error::/);
  });
  // parity: concurrency vlastní skupina, ne pm-deploy
  test('the rollback does not take the group of the deploy: the reusable workflow has no concurrency, the template has its own group', () => {
    assert.doesNotMatch(rbCode, /^concurrency:/m);
    assert.doesNotMatch(depCode, /^concurrency:/m);
    assert.equal(/^concurrency:\n {2}group: (\S+)/m.exec(stripComments(tplRb))?.[1], 'hosting-rollback');
    assert.equal(/^concurrency:\n {2}group: (\S+)/m.exec(stripComments(tplDep))?.[1], 'deploy');
    assert.match(stripComments(tplRb), /deploy-workflow: deploy-hosting\.yml/);
  });
});

describe('hosting workflows: inputs, expressions, no product constant', () => {
  const inputNames = (code) => [...(/\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${code}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):$/gm)].map((m) => m[1]);
  // parity: žádné npm v jobech; žádné secrets. kromě GITHUB_TOKEN; vstupy jen přes env
  test('no npm in the jobs with the cloud identity, no expression in `run:`, the expressions in `args:` are validated inputs or step outputs; the secrets only as upstream', () => {
    for (const code of [dep, rb]) {
      for (const body of runBlocks(code)) { assert.doesNotMatch(body, /\$\{\{/, body.split('\n')[0]); assert.doesNotMatch(body, /github\.event\./, body.split('\n')[0]); }
      assert.doesNotMatch(stripComments(code), /github\.event\.(inputs|pull_request|issue|comment)/);
    }
    for (const id of ['plan', 'rollback']) assert.doesNotMatch(rJobs[id], /\bnpm\b|\bnpx\b/, id);
    const allowed = new Set(['inputs.site', 'needs.plan.outputs.approval']);
    for (const e of [...rbCode.matchAll(/^ {10}args: (.*)$/gm)].flatMap((m) => [...m[1].matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map((x) => x[1]))) assert.ok(allowed.has(e), `args expression ${e}`);
    assert.doesNotMatch(depCode, /^ {10}args: .*\$\{\{/m, 'no input reaches an argument of the deploy workflow (the selection goes through env)');
    assert.deepEqual([...rbCode.matchAll(/secrets\.([A-Za-z_]+)/g)].map((m) => m[1]).filter((n) => n !== 'GITHUB_TOKEN'), []);
    const check = stepNamed(dJobs.deploy, /Check the inputs/);
    for (const v of ['IN_SITES', 'IN_ORIGIN', 'IN_SHA', 'IN_MAX_BEHIND', 'IN_WIF', 'IN_SA', 'IN_PROJECT', 'IN_NODE_OPTIONS']) assert.match(check, new RegExp(`\\[\\[ "\\$${v}" =~`), `${v} is validated`);
    const guard = stepNamed(rJobs.guard, /Guard \(default branch/);
    for (const v of ['IN_SITE', 'IN_EXPECT', 'IN_APPROVAL_ENV', 'IN_DEPLOY_WORKFLOW']) assert.match(guard, new RegExp(`\\[\\[ "\\$${v}" =~`), `${v} is validated`);
    for (const id of ['plan', 'rollback']) assert.match(rJobs[id], /\[\[ "\$IN_SITE" =~ \^\[a-z\]\[a-z0-9-\]\{0,30\}\$ \]\]/, `${id}: the site is validated again where it reaches an argument`);
  });
  // parity: dry_run: výchozí ano, ostře jen přesné „ne“; site jen web / admin
  test('the callers: every `with:` key is an input of the reusable workflow, the required ones are given; the dry run defaults to true; the target is a plain string input validated by the workflow', () => {
    for (const [code, tpl] of [[depCode, stripComments(tplDep)], [rbCode, stripComments(tplRb)]]) {
      const names = inputNames(code);
      const given = [...(/\n {4}with:\n((?: {6}.*\n)+)/.exec(`\n${tpl}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):/gm)].map((m) => m[1]);
      for (const k of given) assert.ok(names.includes(k), `unknown input ${k}`);
      const block = /\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${code}\n`)[1];
      for (const n of names) if (new RegExp(`^ {6}${n}:\\n(?: {8,}.*\\n)*? {8}required: true`, 'm').test(block)) assert.ok(given.includes(n), `required input ${n} is given`);
    }
    for (const tpl of [stripComments(tplDep), stripComments(tplRb)]) {
      assert.match(tpl, /dry_run:\n {8}description: .*\n {8}type: boolean\n {8}default: true/);
      assert.match(tpl, /dry-run: \$\{\{ format\('\{0\}', inputs\.dry_run\) \}\}/);
    }
    assert.match(stripComments(tplDep), /origin:\n {8}description: .*\n {8}type: choice\n {8}options: \[manual, window, hotfix\]\n {8}default: manual/);
    assert.match(depCode, /IN_ORIGIN" =~ \^\(manual\|window\|hotfix\)\$/);
  });
  test('no product constant: no project, region, runner, branch, secret, repository or site name of the first user (no `admin` / `web` in the code)', () => {
    const FORBIDDEN = /partner-?mood|pm-arm64|pm-deploy|pm-ctl|pm-approvals|europe-west|Europe\/Prague|FilHerCZ\/(?!teamwain)|factory-secrets|\bmaster\b|\bfn-|\badmin\b|(?<!smoke-)\bweb\b(?!-smoke| smoke| hosting|-config)|ASTRO_|PUBLIC_|CTL_RUNS_ON|APPROVALS_SA|WIF_PROVIDER:|DEPLOYER_SA:|376ec/i;
    for (const [label, text] of [['deploy', depCode], ['rollback', rbCode], ['template deploy', stripComments(tplDep)], ['template rollback', stripComments(tplRb)]]) assert.doesNotMatch(text, FORBIDDEN, label);
  });
  // parity: smoke: web z release-train.json, admin kořen; bez GCP
  test('every task named in the workflows is on the allowlist; the smoke jobs read the addresses of the release-train data and have no cloud identity', () => {
    for (const code of [depCode, rbCode]) for (const m of code.matchAll(/^\s+task:\s*(\S+)/gm)) assert.ok(Object.hasOwn(TASKS, m[1]), m[1]);
    const used = new Set([...depCode.matchAll(/^\s+task:\s*(\S+)/gm), ...rbCode.matchAll(/^\s+task:\s*(\S+)/gm)].map((m) => m[1]));
    for (const t of ['hosting-config', 'rules-drift', 'filter-debug-log', 'web-smoke', 'hosting-notify', 'hosting-rollback']) assert.ok(used.has(t), t);
    for (const block of [dJobs['smoke-web'], rJobs.smoke]) {
      assert.match(block, /task: web-smoke/);
      assert.match(block, /SMOKE_HOSTING_ID: \$\{\{ inputs\.(smoke-site|site) \}\}/);
      assert.doesNotMatch(block, /google-github-actions\/auth|id-token|GCP_ACCESS_TOKEN/);
    }
    assert.equal(TASKS['hosting-rollback'], 'adapters/deploy-firebase/bin/hosting-rollback.mjs');
    assert.equal(TASKS['hosting-config'], 'adapters/deploy-firebase/bin/hosting-config.mjs');
  });
  test('teamwain actions: ONE ref; third-party actions pinned to a full SHA; every checkout keeps no credentials', () => {
    for (const [code, name] of [[dep, DEP], [rb, RB]]) {
      const refs = new Set();
      for (const u of usesOf(code)) {
        const [path, ref] = u.split('@');
        if (path.startsWith('teamwain/teamwain/')) refs.add(ref); else assert.match(ref, /^[0-9a-f]{40}$/, `${name}: ${u}`);
      }
      assert.deepEqual([...refs], ['v0'], name);
      assert.equal((stripComments(code).match(/actions\/checkout@/g) ?? []).length, (stripComments(code).match(/persist-credentials: false/g) ?? []).length, name);
    }
  });
  test('the upstream workflows of the import exist (the mapping of the port is real) and the permissions of the port never exceed them', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.ok(DEPLOY_PORTS[DEP] && DEPLOY_PORTS[RB]);
    assert.ok(Object.keys(jobsOf(upDep)).includes('deploy') && Object.keys(jobsOf(upRb)).includes('approval'));
  });
});
