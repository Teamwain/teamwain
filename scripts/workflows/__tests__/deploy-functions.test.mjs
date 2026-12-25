// T2g4b1 (#103): structure of the deploy workflow (teamwain-deploy-functions.yml) and its caller template (deploy-functions.yml): the jobs of the upstream workflow 1:1 (the approval jobs deliberately left out),
// permissions per job EQUAL to upstream, the WIF login only in `deploy` and `rollback`, the access token only in step env, the rollback applies for real (--apply --snapshot), no expression in `run:`,
// validated inputs, fail-closed dry run, no product constant. Text based on purpose (no YAML parser), like the other workflow tests. Nothing here starts a workflow or touches a network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { REPO_ROOT, TASKS } from '../run-task.mjs';
import { windowDeployInputs } from '#core/train/dispatch-deploy.mjs';
import { DEPLOY_OMITTED, DEPLOY_PORTS, TEMPLATE_DIR, evalIf, ifOf, UPSTREAM_WF, WF_DIR, effectivePermissions, jobsOf, read, runBlocks, stripComments, triggersOf, usesOf, SKIP_NO_UPSTREAM , readUp, ownEvent } from './wf-helpers.mjs';

const FILE = 'teamwain-lib-deploy-functions.yml';
const UP = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[FILE]));
const wf = read(join(WF_DIR, FILE));
const code = stripComments(wf);
const tpl = read(join(TEMPLATE_DIR, 'deploy-functions.yml'));
const tplCode = stripComments(tpl);
const jobs = jobsOf(wf);
const upJobs = jobsOf(UP);
const perms = effectivePermissions(wf);
const upPerms = effectivePermissions(UP);
const stepsOf = (block) => block.split(/\n {6}- /).slice(1).map((s) => `- ${s}`);
const stepNamed = (job, re) => stepsOf(jobs[job]).find((s) => re.test(s.split('\n')[0] + (/\n {8}name: (.*)/.exec(s)?.[1] ?? '')));

describe('deploy workflow: jobs and permissions (= upstream)', () => {
  test('the jobs are the upstream jobs minus the three approval jobs; nothing else is added', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(Object.keys(jobs).sort(), Object.keys(upJobs).filter((j) => !DEPLOY_OMITTED[FILE].includes(j)).sort());
    assert.deepEqual(DEPLOY_OMITTED[FILE].sort(), ['approval-check', 'approval-consume', 'frozen-gate']);
    for (const omitted of DEPLOY_OMITTED[FILE]) assert.ok(upJobs[omitted], `${omitted} exists upstream`);
  });
  test('workflow_call only; permissions: {} at the workflow level; every job has its own block', () => {
    assert.deepEqual(triggersOf(wf), ['workflow_call']);
    assert.match(code, /^permissions: \{\}$/m);
    for (const id of Object.keys(jobs)) assert.ok(/^ {4}permissions:/m.test(jobs[id]), `${id}: own permissions block`);
  });
  test('permissions of every job are EQUAL to the upstream ones', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const id of Object.keys(jobs)) assert.deepEqual(perms[id], upPerms[id], id);
  });
  test('id-token and the WIF login only in the jobs deploy and rollback, as upstream; records / after / smoke-http / rollback-gate have no cloud identity', () => {
    for (const [id, block] of Object.entries(jobs)) {
      const login = /google-github-actions\/auth@/.test(block);
      const idToken = /id-token: write/.test(block);
      assert.equal(login, ['deploy', 'rollback'].includes(id), `${id}: login`);
      assert.equal(idToken, ['deploy', 'rollback'].includes(id), `${id}: id-token`);
    }
    assert.doesNotMatch(jobs.deploy, /contents: write|pull-requests: write/, 'the deploy job has no write right to the repository');
    assert.match(jobs.records, /contents: write/);
    assert.doesNotMatch(jobs.records, /id-token/);
  });
  test('every job names the event, the repository and the default branch (a hand run from another branch / repository does nothing)', () => {
    for (const [id, block] of Object.entries(jobs)) {
      const cond = block.slice(block.indexOf('    if:'), block.indexOf('    runs-on:'));
      assert.match(cond, /github\.event_name == 'workflow_dispatch'/, id);
      assert.match(cond, /github\.repository == inputs\.repo/, id);
      assert.match(cond, /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/, id);
    }
    for (const id of ['deploy', 'records', 'rollback', 'after']) assert.match(jobs[id], /name: Guard \(default branch of this repository only\)\n {8}run: \|\n {10}if \[ "\$GITHUB_REPOSITORY" != "\$GUARD_REPO" \] \|\| \[ "\$GITHUB_REF" != "\$GUARD_REF" \]/, `${id}: the first-step guard`);
  });
  test('runners come from inputs: the deploy runner for deploy / records / rollback, the control runner for the rest; no literal label', () => {
    const want = { 'rollback-gate': 'inputs.runs-on', deploy: 'inputs.runs-on-deploy', records: 'inputs.runs-on-deploy', 'smoke-http': 'inputs.runs-on', rollback: 'inputs.runs-on-deploy', after: 'inputs.runs-on' };
    for (const [id, input] of Object.entries(want)) assert.match(jobs[id], new RegExp(`^ {4}runs-on: \\$\\{\\{ fromJSON\\(${input.replace('.', '\\.')}\\) \\}\\}$`, 'm'), id);
    assert.doesNotMatch(code, /^ {4}runs-on:[ \t]*(?!\$\{\{)\S/m);
  });
  test('only the job after has an environment (the notification secrets); no secrets: inherit; the notification secrets are read by ONE step of `after` and nowhere else', () => {
    for (const [id, block] of Object.entries(jobs)) assert.equal(/^ {4}environment:/m.test(block), id === 'after', id);
    assert.doesNotMatch(code, /secrets:\s*inherit/);
    const reads = [...code.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]).sort();
    assert.deepEqual(reads, ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
    for (const m of code.matchAll(/\$\{\{\s*secrets\.\w+/g)) assert.ok(jobs.after.includes(m[0]));
    assert.equal((jobs.after.match(/secrets\./g) ?? []).length, 3);
    assert.match(code, /\n {6}NOTIFY_BOT_TOKEN:\n {8}required: false\n {6}EVENT_HMAC:\n {8}required: false\n {6}NOTIFY_CHAT_ID:\n {8}required: false/);
  });
  test('timeouts: deploy 150 min (as upstream), records 15, rollback 15, smoke-http 10, after 10, gate 5', () => {
    const want = { deploy: 150, records: 15, rollback: 15, 'smoke-http': 10, after: 10, 'rollback-gate': 5 };
    for (const [id, min] of Object.entries(want)) assert.equal(Number(/^ {4}timeout-minutes: (\d+)/m.exec(jobs[id])[1]), min, id);
  });
});

describe('deploy workflow: token, login and secrets hygiene (decision of Chat, 9. 12.)', () => {
  const authSteps = (job) => stepsOf(jobs[job]).filter((s) => /google-github-actions\/auth@/.test(s));
  test('deploy: three login attempts with the same retries as upstream (only they are continue-on-error), all with token_format access_token and the credentials file for firebase', () => {
    const a = authSteps('deploy');
    assert.equal(a.filter((s) => /id: auth[123]\n/.test(s)).length, 3);
    for (const s of a.filter((x) => /id: auth[123]\n/.test(x))) {
      assert.match(s, /token_format: access_token/);
      assert.match(s, /create_credentials_file: true/);
      assert.match(s, /workload_identity_provider: \$\{\{ inputs\.wif-provider \}\}/);
      assert.match(s, /service_account: \$\{\{ inputs\.deployer-sa \}\}/);
    }
    assert.equal((code.match(/continue-on-error: true/g) ?? []).length, 2, 'only the attempts 1 and 2 (R2 upstream)');
    assert.equal((code.match(/run: sleep 20/g) ?? []).length, 2);
  });
  test('rollback: the access token without a credentials file', () => {
    const [s] = authSteps('rollback');
    assert.match(s, /token_format: access_token/);
    assert.match(s, /create_credentials_file: false/);
  });
  test('the token goes only to `env` of the steps that read it: never GITHUB_ENV, GITHUB_OUTPUT, a job output, a run block or a with / args', () => {
    assert.doesNotMatch(code, /GITHUB_ENV/);
    for (const body of runBlocks(wf)) assert.doesNotMatch(body, /access_token|GCP_ACCESS_TOKEN=|GITHUB_OUTPUT.*TOKEN/, body.split('\n')[0]);
    const outputsBlock = /\n {4}outputs:\n((?: {6}.*\n)+)/.exec(jobs.deploy.replace(/^/, '\n'))?.[1] ?? '';
    assert.doesNotMatch(outputsBlock, /access_token|TOKEN/);
    for (const m of code.matchAll(/steps\.(auth\w*)\.outputs\.access_token/g)) assert.ok(m[1].startsWith('auth'));
    // every use of the token expression sits on a `GCP_ACCESS_TOKEN:` env line
    for (const line of code.split('\n').filter((l) => /outputs\.access_token/.test(l))) assert.match(line, /^ {10}GCP_ACCESS_TOKEN: \$\{\{ steps\.auth/, line);
    // the explicit mask comes right after the login, before the first step that reads the token
    const order = code.indexOf('add-mask::$GCP_ACCESS_TOKEN');
    assert.ok(order > 0 && order < code.indexOf('task: check-secrets'));
  });
  test('the token is verified right after the login: probe + the first live read (check-secrets), before the plan', () => {
    const iProbe = code.indexOf('args: probe --label verify-token');
    const iRead = code.indexOf('task: check-secrets');
    const iPlan = code.indexOf('task: plan\n');
    assert.ok(iProbe > 0 && iProbe < iRead && iRead < iPlan);
    assert.ok(code.indexOf('Login to the cloud (Workload Identity) - attempt 3') < iProbe);
  });
  test('the post-deploy steps use a FRESH token (the first one lives an hour, the deploy up to 150 min): a login without a credentials file and without exports', () => {
    const s = stepNamed('deploy', /Fresh login for the post-deploy steps/);
    assert.match(s, /create_credentials_file: false/);
    assert.match(s, /export_environment_variables: false/);
    for (const name of ['Smoke after the deploy (the deployed', 'Smoke after the deploy (everything', 'Traffic on the newest revision']) {
      assert.match(stepNamed('deploy', new RegExp(name.replace(/[()]/g, '\\$&'))), /GCP_ACCESS_TOKEN: \$\{\{ steps\.authpost\.outputs\.access_token \}\}/, name);
    }
  });
  test('the rollback applies for real: rollback-run gets BOTH --apply and --snapshot; the snapshot step passes --snapshot-out and no --apply', () => {
    const apply = stepNamed('rollback', /Return the traffic to the revisions of the snapshot/);
    assert.match(apply, /task: rollback-run\n/);
    assert.match(apply, /args: --only \$\{\{ steps\.snapnames\.outputs\.names \}\} --snapshot snapshot-in\/revisions-before\.json --apply/);
    assert.match(apply, /GCP_ACCESS_TOKEN: \$\{\{ steps\.auth\.outputs\.access_token \}\}/);
    const snap = stepNamed('deploy', /Snapshot of the revisions before the deploy/);
    assert.match(snap, /args: --snapshot-out revisions-before\.json --only /);
    assert.doesNotMatch(snap, /--apply/);
    const calls = [...code.matchAll(/task: rollback-run\n(?: {10}.*\n)*? {10}args: (.*)\n/g)].map((m) => m[1]);
    assert.equal(calls.length, 3);
    for (const a of calls) assert.equal(a.includes('--apply'), a.includes('--snapshot ') && !a.includes('--check-latest'), a);
  });
  test('rollback conditions as upstream: the variable again, the gate, a real run, origin window|hotfix, a snapshot, a RED smoke, not in a cancelled run', () => {
    const cond = jobs.rollback.slice(jobs.rollback.indexOf('    if:'), jobs.rollback.indexOf('    runs-on:'));
    for (const part of ['!cancelled()', "vars.ROLLBACK_ENABLED == 'true'", "needs.rollback-gate.outputs.rollback == 'true'", "inputs.dry-run == 'false'", "(inputs.origin == 'window' || inputs.origin == 'hotfix')", "needs.deploy.outputs.snapshot == 'true'", "needs.smoke-http.result == 'failure'"]) assert.ok(cond.includes(part), part);
    assert.doesNotMatch(cond, /always\(\)/);
    const rec = jobs.records.slice(jobs.records.indexOf('    if:'), jobs.records.indexOf('    runs-on:'));
    assert.match(rec, /needs\.rollback\.result == 'skipped'/, 'no fingerprints after a rollback');
  });
  test('the snapshot is taken BEFORE the first deploy step and uploaded before it; a failed snapshot = no deploy', () => {
    const i = (n) => code.indexOf(n);
    assert.ok(i('name: Snapshot of the revisions before the deploy') < i('name: Upload the snapshot (rollback)') && i('name: Upload the snapshot (rollback)') < i('name: Deploy by steps'));
  });
  test('the install runs without lifecycle scripts whatever the project command is (NPM_CONFIG_IGNORE_SCRIPTS)', () => {
    const s = stepNamed('deploy', /Install dependencies/);
    assert.match(s, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
    assert.match(s, /INSTALL_COMMAND: \$\{\{ inputs\.install-command \}\}/);
    assert.match(s, /run: bash -ec "\$INSTALL_COMMAND"/);
    assert.ok(code.indexOf('Install dependencies') < code.indexOf('Login to the cloud (Workload Identity) - attempt 1'), 'nothing of the project installs after the login');
  });
});

describe('deploy workflow: inputs, expressions, no product constant', () => {
  const inputNames = [...(/\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${code}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):$/gm)].map((m) => m[1]);
  test('no expression in `run:` (inputs and event data go through env); the only expression allowed in `args:` / `with:` are validated inputs and step outputs', () => {
    for (const body of runBlocks(wf)) assert.doesNotMatch(body, /\$\{\{/, body.split('\n')[0]);
    for (const body of runBlocks(wf)) assert.doesNotMatch(body, /github\.event\./, body.split('\n')[0]);
    assert.doesNotMatch(code, /github\.event\.(inputs|pull_request|issue|comment)/);
    const argExprs = [...code.matchAll(/^ {10}args: (.*)$/gm)].flatMap((m) => [...m[1].matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map((x) => x[1]));
    const ALLOWED = new Set(['inputs.codebase', 'inputs.include-critical', 'inputs.mode', 'inputs.dotenv-line', 'inputs.rotated-secrets', 'inputs.live-env-defaults', 'steps.sel.outputs.only', 'steps.stepnames.outputs.names', 'steps.names.outputs.deployed',
      'steps.snapnames.outputs.names', 'needs.deploy.outputs.deployed', 'runner.temp', 'github.sha']);
    for (const e of argExprs) assert.ok(ALLOWED.has(e), `args expression ${e} is not on the list of validated values`);
    // every input that reaches an argument is validated in the step "Check the inputs" (or by the step that produced the output)
    const check = stepNamed('deploy', /Check the inputs/);
    for (const [v, re] of [['IN_CODEBASE', 'codebase'], ['IN_INCLUDE_CRITICAL', 'include-critical'], ['IN_MODE', 'mode'], ['IN_LINE', 'dotenv-line'], ['IN_DEFAULTS', 'live-env-defaults'], ['IN_ROTATED', 'rotated-secrets'], ['IN_ONLY', 'only'], ['IN_ORIGIN', 'origin'], ['IN_WIF', 'wif-provider'], ['IN_SA', 'deployer-sa'], ['IN_PROJECT', 'project-id'], ['IN_TZ', 'timezone'], ['IN_FPDIR', 'fingerprints-dir']]) {
      assert.match(check, new RegExp(`\\[\\[ "\\$${v}" =~`), `${re} is validated`);
    }
    assert.ok(argExprs.length > 10);
  });
  test('the interface: every input of the caller template exists, the required ones are given, nothing about approvals', () => {
    const given = [...(/\n {4}with:\n((?: {6}.*\n)+)/.exec(`\n${tplCode}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):/gm)].map((m) => m[1]);
    for (const k of given) assert.ok(inputNames.includes(k), `unknown input ${k}`);
    const block = /\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${code}\n`)[1];
    for (const n of inputNames) if (new RegExp(`^ {6}${n}:\\n(?: {8,}.*\\n)*? {8}required: true`, 'm').test(block)) assert.ok(given.includes(n), `required input ${n} is given`);
    assert.doesNotMatch(code, /allow[-_]frozen|approval-|deploy-velky-den|aif-window|frozen-gate/, 'left out in this version (#10, #54)');
  });
  test('the dry run fails closed: a real deploy only for the exact string false, everywhere', () => {
    assert.match(code, /IN_DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}/);
    assert.doesNotMatch(code, /inputs\.dry-run == 'true'/);
    assert.doesNotMatch(code, /inputs\.dry-run != 'true'/);
    for (const m of code.matchAll(/inputs\.dry-run (==|!=) '(\w+)'/g)) assert.equal(m[2], 'false');
    assert.match(code, /DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}/, 'the gate and the summary get the normalised value');
  });
  test('origin=window demands an empty `only` and the fast mode (as upstream); the context never reaches the job deploy', () => {
    assert.match(jobs.deploy, /if \[ "\$IN_ORIGIN" = window \]; then\n {12}\[ -z "\$IN_ONLY" \]/);
    assert.match(jobs.deploy, /\[ "\$IN_MODE" = fast \] \|\| \{ echo "::error::origin=window: mode must be fast\."/);
    assert.doesNotMatch(jobs.deploy, /inputs\.context|CONTEXT/);
    assert.match(jobs['rollback-gate'], /CONTEXT: \$\{\{ inputs\.context \}\}/);
    assert.match(jobs.after, /CONTEXT: \$\{\{ inputs\.context \}\}/);
  });
  test('no product constant: no project, region, runner, time zone, branch, secret or repository name of the first user', () => {
    const FORBIDDEN = /partner-?mood|pm-arm64|pm-deploy|pm-ctl|pm-approvals|europe-west|Europe\/Prague|FilHerCZ\/(?!teamwain)|factory-secrets|\bmaster\b|\bfn-/i;
    for (const [label, text] of [['workflow', code], ['template', tplCode]]) assert.doesNotMatch(text, FORBIDDEN, label);
    assert.doesNotMatch(code, /vendor-core|deploy\/fingerprints|\[docs-skip\]|CTL_RUNS_ON|ASTRO_|DEPLOYER_SA:|APPROVALS_SA|WIF_PROVIDER:/);
  });
  test('every task named in the workflow is on the allowlist, and the new one (project-command) is the project command task', () => {
    for (const m of code.matchAll(/^\s+task:\s*(\S+)/gm)) assert.ok(Object.hasOwn(TASKS, m[1]), m[1]);
    assert.equal(TASKS['project-command'], 'scripts/workflows/project-command.mjs');
    const used = new Set([...code.matchAll(/^\s+task:\s*(\S+)/gm)].map((m) => m[1]));
    for (const t of ['rollback-gate', 'project-command', 'check-functions-env', 'deploy-auth', 'check-secrets', 'plan', 'rules-drift', 'window-plan', 'smoke', 'ci-steps', 'check-live-env', 'rollback-run', 'prepare-dotenv', 'filter-debug-log', 'verify-records', 'records-merge', 'after-run']) assert.ok(used.has(t), `the workflow calls ${t}`);
  });
  test('teamwain actions: ONE ref; deploy-steps and deploy-record exist; third-party actions pinned to a full SHA; every checkout keeps no credentials', () => {
    const refs = new Set();
    for (const u of usesOf(wf)) {
      const [path, ref] = u.split('@');
      if (path.startsWith('teamwain/teamwain/')) refs.add(ref); else assert.match(ref, /^[0-9a-f]{40}$/, u);
    }
    assert.deepEqual([...refs], ['v0']);
    assert.equal((code.match(/actions\/checkout@/g) ?? []).length, (code.match(/persist-credentials: false/g) ?? []).length);
  });
});

describe('deploy workflow: parity with the upstream order and safeguards (`// parity:`)', () => {
  const order = (text, names) => names.map((n) => text.indexOf(n));
  const ascending = (xs) => xs.every((x, i) => x > 0 && (i === 0 || x > xs[i - 1]));
  // parity: rollback-workflow.test.mjs — the snapshot before the deploy, the plan artifact also without a rollback, the fingerprints only after a check against the plan
  test('the steps of the deploy job are in the upstream order', () => {
    assert.ok(ascending(order(jobs.deploy, ['Guard (default', 'Check the inputs', 'actions/checkout@', 'Diagnostics', 'Install dependencies', 'Build (all codebases)', 'SEC-ENV-GUARD', 'attempt 1', 'attempt 3', 'check-secrets', 'task: plan\n',
      'task: rules-drift', 'task: window-plan', 'Smoke of the current state', 'Select the steps (ci-steps)', 'task: check-live-env', 'Snapshot of the revisions', 'Upload the plan', 'Configuration for one codebase', 'task: prepare-dotenv\n', 'Deploy by steps',
      'Clean up the dotenv (ENV-1) - remove', 'Names of the deployed functions', 'Write the fingerprints', 'Errors from firebase-debug.log', 'Clean up the credentials file', 'Prepare the artifact with the fingerprints'])));
  });
  test('the dotenv is removed and checked even after a failed deploy (always) and the credentials file is deleted always', () => {
    for (const n of ['Clean up the dotenv (ENV-1) - remove', 'Clean up the dotenv (ENV-1) - check']) assert.match(stepNamed('deploy', new RegExp(n.replace(/[()]/g, '\\$&'))), /if: always\(\) && inputs\.dry-run == 'false'/);
    assert.match(stepNamed('deploy', /Clean up the credentials file/), /if: always\(\)/);
  });
  test('records: only fingerprints may come in (artifact check), tags have the exact shape, the PR goes to the default branch and is merged by the safety check; no id-token', () => {
    assert.match(jobs.records, /deploy-tags\.txt contains a tag of an unexpected shape/);
    assert.match(jobs.records, /Unexpected changes in the tree/);
    assert.match(jobs.records, /BASE: \$BASE_BRANCH|BASE="\$BASE_BRANCH"/);
    assert.match(jobs.records, /task: records-merge/);
    assert.match(jobs.records, /RECORDS_EXPECTED_SHA: \$\{\{ steps\.pr\.outputs\.head_sha \}\}/);
    assert.match(jobs.records, /::add-mask::\$b64/);
    assert.match(jobs.records, /printf 'header = "Authorization: Bearer %s"\\n' "\$GH_TOKEN" \| curl .* -K -/);
  });
  test('smoke-http: no cloud login, read only; the drill fails on purpose only when the gate confirmed it', () => {
    assert.match(jobs['smoke-http'], /if: needs\.rollback-gate\.outputs\.drill == 'true'/);
    assert.doesNotMatch(jobs['smoke-http'], /auth@|id-token|secrets\./);
  });
  test('after: only for window / hotfix, waits for deploy, records, smoke-http and rollback; the secrets are in the env of the single step', () => {
    assert.match(jobs.after, /needs: \[deploy, records, smoke-http, rollback\]/);
    assert.match(jobs.after, /\(inputs\.origin == 'window' \|\| inputs\.origin == 'hotfix'\)/);
    for (const k of ['DEPLOY_RESULT', 'RECORDS_RESULT', 'SMOKE_RESULT', 'ROLLBACK_RESULT', 'RECORDS_MERGE', 'RECORDS_PR_URL', 'RULES_DRIFT', 'WINDOW_MANUAL', 'WINDOW_ALERT', 'WINDOW_WARNING']) assert.ok(jobs.after.includes(`${k}:`), k);
  });
});

describe('caller template deploy-functions.yml', () => {
  test('workflow_dispatch only; the file name starts with deploy- (the WIF provider condition); a dry run is the default; the concurrency group is the one the window checks', () => {
    assert.deepEqual(triggersOf(tpl), ['workflow_dispatch']);
    assert.match(tplCode, /dry_run:\n {8}description: .*\n {8}type: boolean\n {8}default: true/);
    assert.match(tplCode, /concurrency:\n {2}group: deploy\n {2}cancel-in-progress: false/);
    assert.match(tpl, /KEEP THE FILE NAME `deploy-functions\.yml`/);
    assert.doesNotMatch(tpl, /pull_request|schedule:|workflow_run/);
  });
  test('the inputs are exactly what the window and the hotfix dispatch (windowDeployInputs) plus the context; no allow_frozen', () => {
    const declared = [...(/\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${tplCode}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z_]+):$/gm)].map((m) => m[1]);
    assert.deepEqual(declared.sort(), ['codebase', 'context', 'dry_run', 'include_critical', 'mode', 'only', 'origin']);
    const cfg = { deploy: { includeCritical: false, mode: 'fast' } };
    const sent = Object.keys(windowDeployInputs({ cfg, workflowText: tplCode, dry: true }));
    for (const k of sent) assert.ok(declared.includes(k), `the window sends ${k}`);
    assert.ok(!declared.includes('allow_frozen'));
  });
  test('the caller grants exactly the union of the jobs (nothing else) and passes only the notification secrets by name', () => {
    const [[, p]] = Object.entries(effectivePermissions(tpl));
    assert.deepEqual(p, { contents: 'write', 'id-token': 'write', 'pull-requests': 'write', statuses: 'write', checks: 'read', actions: 'write', issues: 'write' });
    assert.match(tplCode, /secrets:\n {6}NOTIFY_BOT_TOKEN: \$\{\{ secrets\.__NOTIFY_BOT_TOKEN_SECRET__ \}\}\n {6}NOTIFY_CHAT_ID: \$\{\{ secrets\.__NOTIFY_CHAT_ID_SECRET__ \}\}\n {6}EVENT_HMAC: \$\{\{ secrets\.__EVENT_HMAC_SECRET__ \}\}\n?$/);
    assert.ok(REPO_ROOT);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Simulation of the job conditions: the REAL `if:` of the jobs / steps is evaluated by a small evaluator of the GitHub expression subset the workflow uses (&&, ||, !, ==, !=, format, !cancelled()).
// It replaces the upstream tests that simulated the conditions with a copy of them (a copy can drift from the YAML, this reads the YAML).
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const BASE = {
  'github.event_name': 'workflow_dispatch', 'github.repository': 'acme/demo', 'github.ref': 'refs/heads/main', 'inputs.repo': 'acme/demo', ...ownEvent('acme/demo'), 'inputs.default-branch': 'main',
  'vars.ROLLBACK_ENABLED': 'true', 'needs.rollback-gate.outputs.rollback': 'true', 'inputs.dry-run': 'false', 'inputs.origin': 'window', 'needs.deploy.outputs.snapshot': 'true',
  'needs.smoke-http.result': 'failure', 'needs.deploy.result': 'failure', 'needs.rollback-gate.result': 'success', 'needs.rollback.result': 'skipped', 'needs.deploy.outputs.has_records': '',
};
const runsRollback = (patch = {}, opts) => evalIf(ifOf(jobs.rollback, 4), { ...BASE, ...patch }, opts);
const snapshotStepRuns = (patch = {}) => evalIf(ifOf(stepNamed('deploy', /Snapshot of the revisions before the deploy/), 8), { ...BASE, 'steps.stepnames.outputs.names': 'fnA', ...patch });

describe('simulation of the job conditions (upstream rollback-simulation, evaluated over the real YAML)', () => {
  test('the evaluator itself: a guard that is false is false; the base scenario (a red HTTP smoke after a deploy of the window) rolls back', () => {
    assert.equal(runsRollback(), true);
    assert.equal(runsRollback({ 'github.ref': 'refs/heads/other' }), false);
    assert.equal(runsRollback({ 'github.event_name': 'push' }), false);
    assert.equal(runsRollback({ 'github.repository': 'evil/fork' }), false);
  });
  // parity: hotfix: smoke selže → rollback na předchozí revizi stejně jako u okna
  test('a hotfix run rolls back after a red smoke like the window', () => {
    assert.equal(runsRollback({ 'inputs.origin': 'hotfix' }), true);
  });
  // parity: ruční běh (origin=manual) rollback nespustí ani po pádu smoke
  test('a manual run never rolls back, even after a red smoke', () => {
    assert.equal(runsRollback({ 'inputs.origin': 'manual' }), false);
  });
  // parity: zrušený běh rollback nespustí (ani když smoke stihl spadnout)
  test('a cancelled run does not roll back even when the smoke managed to fail', () => {
    assert.equal(runsRollback({}, { cancelled: true }), false);
  });
  // parity: odmítnutý běh (kontrola vstupů / STOP plánu / neslitý PR s otisky padnou před snímkem) rollback nespustí
  test('a refused run (it failed before the snapshot) does not roll back', () => {
    assert.equal(runsRollback({ 'needs.deploy.outputs.snapshot': '' }), false);
  });
  // parity: smoke přeskočen (prázdný výběr okna, nic nenasazeno) → žádný rollback, žádný zápis
  test('an empty selection (smoke skipped, nothing deployed) rolls back nothing and writes no fingerprints', () => {
    assert.equal(runsRollback({ 'needs.smoke-http.result': 'skipped' }), false);
    assert.equal(evalIf(ifOf(jobs.records, 4), { ...BASE, 'needs.deploy.outputs.has_records': '', 'needs.rollback.result': 'skipped' }), false);
  });
  // parity: pád kroku nasazení se zeleným (nebo přeskočeným) HTTP smoke → rollback NEběží; s červeným smoke ano
  test('a failed deploy step with a green (or skipped) smoke does not roll back; with a red one it does', () => {
    for (const smoke of ['success', 'skipped']) assert.equal(runsRollback({ 'needs.smoke-http.result': smoke }), false, smoke);
    assert.equal(runsRollback({ 'needs.smoke-http.result': 'failure', 'needs.deploy.result': 'failure' }), true);
  });
  // parity: smoke OK → job Rollback neběží, žádný zápis, nové revize zůstávají
  test('a green smoke: no rollback, the new revisions stay (and the fingerprints are written)', () => {
    assert.equal(runsRollback({ 'needs.smoke-http.result': 'success', 'needs.deploy.result': 'success' }), false);
    assert.equal(evalIf(ifOf(jobs.records, 4), { ...BASE, 'needs.deploy.outputs.has_records': 'true', 'needs.rollback.result': 'skipped' }), true);
  });
  // parity: deploy workflow SÁM: context.rollback=true bez proměnné ROLLBACK_ENABLED (ruční běh, starý dispatcher) → žádný rollback
  test('the workflow decides itself: the gate says rollback but the variable ROLLBACK_ENABLED is not true = no rollback (the variable is checked again)', () => {
    for (const v of ['', 'false', 'TRUE', '1']) assert.equal(runsRollback({ 'vars.ROLLBACK_ENABLED': v }), false, JSON.stringify(v));
  });
  // parity: ROLLBACK_ENABLED chybí / false (context bez rollback) → žádný snímek, job neběží ani po pádu smoke, provoz se nemění
  test('without the switch: no snapshot step, no rollback job even after a red smoke', () => {
    assert.equal(snapshotStepRuns(), true);
    assert.equal(snapshotStepRuns({ 'needs.rollback-gate.outputs.rollback': 'false' }), false);
    assert.equal(runsRollback({ 'needs.rollback-gate.outputs.rollback': 'false' }), false);
  });
  // parity: ochrany podmínky: dry-run ani chybějící snímek rollback nespustí
  test('protections: a dry run and a missing snapshot start no rollback; anything but the exact false is a dry run', () => {
    for (const v of ['true', '', 'yes', 'False']) {
      assert.equal(runsRollback({ 'inputs.dry-run': v }), false, v);
      assert.equal(snapshotStepRuns({ 'inputs.dry-run': v }), false, v);
    }
    assert.equal(runsRollback({ 'needs.deploy.outputs.snapshot': 'false' }), false);
  });
  test('the job deploy runs only after the gate succeeded, not in a cancelled run, only for the dispatch on the default branch of this repository', () => {
    const run = (patch = {}, opts) => evalIf(ifOf(jobs.deploy, 4), { ...BASE, ...patch }, opts);
    assert.equal(run(), true);
    assert.equal(run({ 'needs.rollback-gate.result': 'failure' }), false, 'an invalid drill = a red gate = no deploy');
    assert.equal(run({ 'needs.rollback-gate.result': 'skipped' }), false);
    assert.equal(run({}, { cancelled: true }), false);
    assert.equal(run({ 'github.ref': 'refs/heads/feature' }), false);
  });
});

describe('parity of the upstream rollback workflow tests (rollback-workflow.test.mjs)', () => {
  // parity: job rollback-gate: GitHub-hosted, jen contents: read, bez GCP a npm; čte vars.ROLLBACK_ENABLED a context jen přes env
  test('rollback-gate: contents: read only, no cloud login and no npm; the variable and the context only through env', () => {
    const g = jobs['rollback-gate'];
    assert.deepEqual(perms['rollback-gate'], { contents: 'read' });
    assert.doesNotMatch(g, /auth@|id-token|install-command|npm /);
    assert.match(g, /ROLLBACK_ENABLED: \$\{\{ vars\.ROLLBACK_ENABLED \}\}/);
    assert.match(g, /CONTEXT: \$\{\{ inputs\.context \}\}/);
    assert.deepEqual(runBlocks(g), [], 'no shell script in the gate job at all');
  });
  // parity: job Rollback: jen contents: read + id-token: write, nic nezapisuje do gitu ani GitHubu, bez npm
  test('rollback: contents: read + id-token: write only; no write to git or GitHub; no npm', () => {
    assert.deepEqual(perms.rollback, { contents: 'read', 'id-token': 'write' });
    assert.doesNotMatch(jobs.rollback, /git push|git commit|gh api|curl|npm |install-command|GH_TOKEN|github\.token/);
  });
  // parity: snímek revizí: PŘED nasazením, jen s rollback=true, bez continue-on-error, výstup jobu deploy, artefakt nahrán před nasazením
  test('snapshot: before the deploy, only with rollback=true, no continue-on-error, a job output, uploaded before the deploy', () => {
    const snap = stepNamed('deploy', /Snapshot of the revisions before the deploy/);
    assert.match(snap, /needs\.rollback-gate\.outputs\.rollback == 'true'/);
    assert.doesNotMatch(snap, /continue-on-error/);
    assert.match(jobs.deploy, /snapshot: \$\{\{ steps\.snapdone\.outputs\.done \}\}/);
    assert.match(stepNamed('deploy', /Upload the snapshot/), /name: rollback-snapshot/);
    const i = (n) => code.indexOf(n);
    assert.ok(i('Snapshot of the revisions before the deploy') < i('Upload the snapshot (rollback)') && i('Upload the snapshot (rollback)') < i('name: Deploy by steps'));
  });
  // parity: otisky: po rollbacku se nezapisují a před zápisem se ověří proti plánu
  test('fingerprints: not written after a rollback and verified against the plan before the write', () => {
    assert.match(ifOf(jobs.records, 4), /needs\.rollback\.result == 'skipped'/);
    assert.ok(jobs.records.indexOf('task: verify-records') > 0 && jobs.records.indexOf('task: verify-records') < jobs.records.indexOf('git push') + 1 && jobs.records.indexOf('task: verify-records') < jobs.records.indexOf('gitpush origin'));
  });
  // parity: artefakt s plánem se nahrává i bez rollbacku; chybějící plan.json deploy NESHODÍ (warn), records ho stáhne jen když existuje
  test('the plan artifact is uploaded without a rollback too; a missing plan.json only warns; records downloads it only when it exists', { skip: SKIP_NO_UPSTREAM }, () => {
    const up = stepNamed('deploy', /Upload the plan/);
    assert.doesNotMatch(up, /rollback/);
    assert.match(up, /if-no-files-found: warn/);
    assert.match(stepNamed('deploy', /Is the plan available/), /::warning::plan\.json is missing/);
    assert.match(stepNamed('records', /Download the plan of the run/), /if: needs\.deploy\.outputs\.plan == 'true'/);
  });
  // parity: zkouška rollbacku: jen přes context.rollbackDrill potvrzený gate; pád až PO skutečném smoke
  test('rollback drill: only when the gate confirmed it (an output of the gate job, never the raw context) and only AFTER the real smoke', () => {
    const drill = stepNamed('smoke-http', /Rollback drill/);
    assert.match(drill, /if: needs\.rollback-gate\.outputs\.drill == 'true'/);
    assert.ok(jobs['smoke-http'].indexOf('Rollback drill') > jobs['smoke-http'].indexOf('task: smoke'));
    assert.doesNotMatch(jobs['smoke-http'], /context/);
  });
  // parity: T8-1 + #355: job after čeká i na rollback a dostane jeho výsledek (souhrn „provoz vrácen / rollback selhal“)
  test('after waits for the rollback and gets its result (the summary "traffic returned / rollback failed")', () => {
    assert.match(jobs.after, /needs: \[deploy, records, smoke-http, rollback\]/);
    assert.match(jobs.after, /ROLLBACK_RESULT: \$\{\{ needs\.rollback\.result \}\}/);
  });
  // parity: job Rollback: proměnná ZNOVU v podmínce, gate, ostře, jen origin=window|hotfix, se snímkem, po červeném HTTP smoke, ne ve zrušeném běhu
  test('rollback: the variable again in the condition, the gate, a real run, origin window|hotfix, a snapshot, a red HTTP smoke, not in a cancelled run', () => {
    const cond = ifOf(jobs.rollback, 4);
    for (const part of ["vars.ROLLBACK_ENABLED == 'true'", "needs.rollback-gate.outputs.rollback == 'true'", "inputs.dry-run == 'false'", "needs.deploy.outputs.snapshot == 'true'", "needs.smoke-http.result == 'failure'", '!cancelled()']) assert.ok(cond.includes(part), part);
    assert.ok(!/always\(\)/.test(cond));
  });
});
