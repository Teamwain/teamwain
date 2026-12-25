// T2g4b4 (#106): structure of the rules deploy workflow (teamwain-deploy-rules.yml), the rules tests workflow (teamwain-rules-tests.yml) and their caller templates. Port of the upstream guard test rules-workflow.test.mjs
// (the validator `checkRules` + a mutation self-test). The upstream Telegram approval job (check + consume) is replaced by ONE job `approval` that waits for a GitHub environment (fail closed). Text based on purpose
// (no YAML parser). Nothing here starts a workflow or touches a network or a process.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TASKS } from '../run-task.mjs';
import { DEPLOY_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, environmentCheckProblems, withoutEnvCheck, evalIf, ifOf, jobsOf, read, runBlocks, stripComments, triggersOf, usesOf, SKIP_NO_UPSTREAM , readUp, ownEvent } from './wf-helpers.mjs';

const RF = 'teamwain-lib-deploy-rules.yml';
const TF = 'teamwain-lib-rules-tests.yml';
const TEXT = read(join(WF_DIR, RF));
const TESTS = read(join(WF_DIR, TF));
const UP = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[RF]));
const TPL = read(join(TEMPLATE_DIR, 'deploy-rules.yml'));
const TPL_TESTS = read(join(TEMPLATE_DIR, 'rules-tests.yml'));

const JOBS = ['guard', 'test', 'diff', 'environment-check', 'approval', 'deploy', 'notify'];
const WANT_PERMS = { guard: {}, test: { contents: 'read' }, diff: { contents: 'read', 'id-token': 'write' }, 'environment-check': {}, approval: { contents: 'read' }, deploy: { contents: 'read', 'id-token': 'write' }, notify: { contents: 'read' } };
const GUARD_RE = /\[ "\$GITHUB_REPOSITORY" != "\$GUARD_REPO" \] \|\| \[ "\$GITHUB_REF" != "\$GUARD_REF" \]/;
const stepsOf = (block) => block.split(/\n {6}- /).slice(1).map((s) => `- ${s}`);
const stepIndex = (block, part) => stepsOf(block).findIndex((s) => s.includes(part));
const accounts = (j) => [...j.matchAll(/service_account: (.*)/g)].map((m) => m[1]);
const jobOf = (t, id) => jobsOf(t)[id] ?? '';

/** The run_attempt guard of a job with a real-run right: before the checkout and the login, an error exit and the sentence about a new approval. */
export function checkRunAttempt(job, label) {
  const v = [];
  const at = stepIndex(job, 'GITHUB_RUN_ATTEMPT" != "1"');
  if (at < 0) return [`${label}: the check run_attempt == 1 is missing`];
  const co = stepIndex(job, 'actions/checkout@');
  const au = stepIndex(job, 'google-github-actions/auth@');
  if ((co >= 0 && at > co) || (au >= 0 && at > au)) v.push(`${label}: the run_attempt check must come before the checkout and the login`);
  if (!/a new approval, a new run/.test(job)) v.push(`${label}: the sentence "a new approval, a new run"`);
  if (!/exit 1/.test(stepsOf(job)[at])) v.push(`${label}: run_attempt > 1 must end with an error`);
  return v;
}

/** The violations of the rules of the deploy workflow (an empty list = the file is fine). Every mutation of the file must give at least one (self-test below). */
export function checkRules(text) {
  const v = [];
  const t = stripComments(text);
  const jobs = jobsOf(text);
  if (JSON.stringify(triggersOf(text)) !== '["workflow_call"]') v.push('the trigger must be workflow_call only');
  v.push(...environmentCheckProblems(text, 'approval'));
  if (!/^ {6}dry-run:\n(?: {8}.*\n)*? {8}default: 'true'\n/m.test(t)) v.push("dry-run must default to 'true'");
  if (!/^ {2}IN_DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}$/m.test(t)) v.push('IN_DRY_RUN must be false only for the exact value false (fail closed)');
  if (/--force/.test(t)) v.push('never --force (indexes that exist only live are not deleted)');
  for (const n of Object.keys(jobs)) if (!JOBS.includes(n)) v.push(`unexpected job ${n}`);
  const ours = effectivePermissions(text);
  for (const id of JOBS) {
    const j = jobs[id];
    if (!j) { v.push(`missing job ${id}`); continue; }
    if (JSON.stringify(ours[id]) !== JSON.stringify(WANT_PERMS[id])) v.push(`${id}: permissions ${JSON.stringify(ours[id])} differ from ${JSON.stringify(WANT_PERMS[id])}`);
    if (!/^ {4}if: .*github\.repository == inputs\.repo/m.test(j) && !/^ {4}if: >-\n(?: {6}.*\n)*? {6}.*github\.repository == inputs\.repo/m.test(j)) v.push(`${id}: the repository guard in the job condition`);
    if (/id-token: write/.test(j)) {
      if (!['diff', 'deploy'].includes(id)) v.push(`${id}: id-token outside the jobs that log in`);
      if (!GUARD_RE.test(stepsOf(j)[0] ?? '')) v.push(`${id}: a job with id-token starts with the guard`);
      if (/git (push|commit|tag|checkout -b)|-X POST|contents: write|pull-requests: write/.test(j)) v.push(`${id}: a job with id-token writes neither git nor the API`);
      if (/\bnpm\b|\bnpx\b|setup-node|run build/.test(j)) v.push(`${id}: a job with id-token installs and builds nothing`);
    }
    if (!['diff', 'deploy'].includes(id) && /google-github-actions\/auth@/.test(j)) v.push(`${id}: login outside diff / deploy`);
  }
  const guard = jobOf(t, 'guard');
  if (!GUARD_RE.test(stepsOf(guard)[0] ?? '')) v.push('guard: the first step is the guard of the repository and the branch');
  if (!/firestore-rules\) only='firestore:rules'; scope=rules ;;\n\s+firestore-indexes\) only='firestore:indexes'; scope=indexes ;;\n\s+storage-rules\) only='storage'; scope=storage ;;\n\s+all\) only='firestore:rules,firestore:indexes,storage'; scope=all ;;\n\s+\*\) .*exit 1 ;;/.test(guard)) v.push('guard: the strict list of `what` with --only and --scope');
  if (!/target=\$\{GITHUB_SHA:0:12\}-\$\{IN_WHAT\}/.test(guard)) v.push('guard: the target = 12 characters of the commit and the scope');
  if (!/if \[ "\$IN_DRY_RUN" = false \] && \[ -z "\$IN_APPROVAL_ENV" \]; then/.test(guard)) v.push('guard: a real run without the approval environment must fail (fail closed)');
  const test = jobOf(t, 'test');
  if (/id-token|google-github-actions|environment:|secrets\./.test(test) || !/needs: guard/.test(test)) v.push('test: the emulator only, no cloud, no id-token, no secret, no environment');
  if (!/RULES_TEST_COMMAND: \$\{\{ inputs\.rules-test-command \}\}/.test(test) || !/NPM_CONFIG_IGNORE_SCRIPTS: 'true'/.test(test)) v.push('test: the command of the tests from the input; no lifecycle scripts of the install');
  if (!/runs-on: \$\{\{ fromJSON\(inputs\.runs-on-test\) \}\}/.test(test)) v.push('test: runner from runs-on-test');
  const diff = jobOf(t, 'diff');
  if (!/needs: \[guard, test\]/.test(diff)) v.push('diff: after the tests');
  if (accounts(diff).length === 0 || accounts(diff).some((a) => a !== '${{ inputs.reader-sa }}')) v.push('diff: only the reader account');
  if (/firebase deploy|--expect-zero|rules-deployer/.test(diff)) v.push('diff: deploys nothing and never uses the deployer');
  if (!/token_format: access_token/.test(diff) || /create_credentials_file: true/.test(diff)) v.push('diff: a short access token, no credentials file');
  if (!/task: rules-drift\n\s+args: --scope \$\{\{ needs\.guard\.outputs\.scope \}\} --github-output/.test(diff) || !/DRIFT_ERROR: \$\{\{ steps\.drift\.outputs\.drift_error \}\}/.test(diff) || !/\[ "\$DRIFT_ERROR" = true \]/.test(diff)) v.push('diff: a failed comparison (drift_error=true) must end red');
  const approval = jobOf(t, 'approval');
  if (!/^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m.test(approval)) v.push('approval: it runs in the approval environment');
  if (/id-token|google-github-actions|\bnpm\b|firebase |actions\/checkout|secrets\./.test(approval)) v.push('approval: no checkout, no login, no secret, no install');
  const aIf = ifOf(approval, 4);
  if (!aIf.includes("inputs.dry-run == 'false'") || !aIf.includes("inputs.approval-environment != ''")) v.push('approval: only a real run with a non-empty environment');
  if (!/needs: \[guard, test, diff, environment-check\]/.test(approval)) v.push('approval: after the tests and the diff');
  v.push(...checkRunAttempt(approval, 'approval'));
  const deploy = jobOf(t, 'deploy');
  const dIf = ifOf(deploy, 4);
  if (!/needs: \[guard, test, diff, approval\]/.test(deploy)) v.push('deploy: it waits for the tests, the diff and the approval');
  for (const need of ["needs.guard.result == 'success'", "needs.test.result == 'success'", "needs.diff.result == 'success'", "inputs.dry-run == 'false'", "needs.approval.result == 'success'"]) if (!dIf.includes(need)) v.push(`deploy: the condition lacks ${need}`);
  if (/always\(\)/.test(dIf)) v.push('deploy: always() would bypass the approval');
  v.push(...checkRunAttempt(deploy, 'deploy'));
  if (accounts(deploy).length === 0 || accounts(deploy).some((a) => a !== '${{ inputs.rules-deployer-sa }}')) v.push('deploy: only the rules deployer account');
  if (!/firebase deploy --config firebase\.rules-deploy\.json --only "\$IN_ONLY" --project "\$IN_PROJECT" --non-interactive\n/.test(deploy)) v.push('deploy: firebase deploy --config <generated file> --only … --non-interactive');
  if (/--config(?! firebase\.rules-deploy\.json)/.test(deploy) || /firebase\.json/.test(deploy.replace(/firebase\.rules-deploy\.json/g, ''))) v.push('deploy: the firebase.json of the default branch is never used');
  const gen = stepIndex(deploy, 'task: rules-config');
  const dep = stepIndex(deploy, 'firebase deploy --config');
  const drift = stepIndex(deploy, '--expect-zero --scope');
  if (gen < 0 || dep < gen) v.push('deploy: the config is generated before the deploy');
  if (dep < 0 || drift < dep) v.push('deploy: rules-drift --expect-zero after the deploy');
  if (/GITHUB_ENV/.test(deploy) || /access_token[^\n]*GITHUB_(ENV|OUTPUT)/.test(deploy)) v.push('deploy: the token goes nowhere but the env of the steps');
  const notify = jobOf(t, 'notify');
  if (!/task: rules-notify/.test(notify) || /id-token|\bnpm\b|google-github-actions/.test(notify)) v.push('notify: rules-notify only, no cloud, no npm');
  if (!/^ {4}environment: \$\{\{ inputs\.notify-environment \}\}$/m.test(notify)) v.push('notify: the environment of the notification secrets');
  for (const id of JOBS) for (const u of usesOf(`jobs:\n  ${id}:\n${jobs[id] ?? ''}`)) if (!/^teamwain\/teamwain\/actions\/[a-z-]+@v0$/.test(u) && !/@[0-9a-f]{40}$/.test(u)) v.push(`${id}: ${u} must be pinned to a full SHA`);
  for (const body of runBlocks(text)) if (/\$\{\{/.test(body)) v.push('an expression inside a script (inputs go through env)');
  const secretReads = [...t.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]);
  if (JSON.stringify([...new Set(secretReads)].sort()) !== '["EVENT_HMAC","NOTIFY_BOT_TOKEN","NOTIFY_CHAT_ID"]' || /secrets\./.test([guard, test, diff, approval, deploy].join('\n'))) v.push('secrets: only the notification secrets, only in notify');
  return v;
}

const swap = (a, b) => (t) => t.replace(a, b);
const MUTATIONS = [
  ['dry-run defaults to false', swap("default: 'true'\n    secrets:", "default: 'false'\n    secrets:")],
  ['IN_DRY_RUN not fail closed', swap("inputs.dry-run == 'false' && 'false' || 'true' }}\n  IN_APPROVAL_ENV", "inputs.dry-run != 'true' && 'false' || 'true' }}\n  IN_APPROVAL_ENV")],
  ['a push trigger', swap('on:\n  workflow_call:', 'on:\n  push:\n  workflow_call:')],
  ['a real run without an environment passes the guard', swap('if [ "$IN_DRY_RUN" = false ] && [ -z "$IN_APPROVAL_ENV" ]; then', 'if false; then')],
  ['deploy without the check of the first attempt', swap('if [ "$GITHUB_RUN_ATTEMPT" != "1" ]; then\n            echo "::error::A repeated run (attempt $GITHUB_RUN_ATTEMPT) does not deploy', 'if false; then\n            echo "::error::A repeated run (attempt $GITHUB_RUN_ATTEMPT) does not deploy')],
  ['approval without the check of the first attempt', (t) => t.replace(/(  approval:[\s\S]*?)if \[ "\$GITHUB_RUN_ATTEMPT" != "1" \]; then/, '$1if false; then')],
  ['deploy with always()', swap("!cancelled() && needs.guard.result == 'success' && needs.test.result", "always() && needs.guard.result == 'success' && needs.test.result")],
  ['deploy without the approval result', swap("\n      && inputs.dry-run == 'false' && needs.approval.result == 'success'\n", "\n      && inputs.dry-run == 'false'\n")],
  ['deploy without the result of the diff', swap(" && needs.diff.result == 'success'\n      && inputs.dry-run", "\n      && inputs.dry-run")],
  ['deploy does not wait for the approval', swap('needs: [guard, test, diff, approval]\n    # A real run', 'needs: [guard, test, diff]\n    # A real run')],
  ['the approval environment is gone', (t) => t.replace('    environment: ${{ inputs.approval-environment }}\n', '')],
  ['the approval runs for an empty environment', (t) => t.replace(/(\n  approval:\n[\s\S]*?inputs\.dry-run == 'false' && )inputs\.approval-environment != '' && /, '$1')],
  ['the approval job has a secret', swap('    timeout-minutes: 5\n    permissions:\n      contents: read\n    steps:\n      # FIRST step: nothing else runs outside', '    timeout-minutes: 5\n    permissions:\n      contents: read\n    env:\n      X: ${{ secrets.NOTIFY_BOT_TOKEN }}\n    steps:\n      # FIRST step: nothing else runs outside')],
  ['the approval job asks for id-token', swap('    environment: ${{ inputs.approval-environment }}\n    timeout-minutes: 5\n    permissions:\n      contents: read\n', '    environment: ${{ inputs.approval-environment }}\n    timeout-minutes: 5\n    permissions:\n      contents: read\n      id-token: write\n')],
  ['the diff logs in as the deployer', (t) => t.replace(/(  diff:[\s\S]*?)service_account: \$\{\{ inputs\.reader-sa \}\}/, '$1service_account: ${{ inputs.rules-deployer-sa }}')],
  ['the deploy logs in as the reader', (t) => t.replace(/(  deploy:[\s\S]*?)service_account: \$\{\{ inputs\.rules-deployer-sa \}\}/, '$1service_account: ${{ inputs.reader-sa }}')],
  ['the diff gets a credentials file', (t) => t.replace(/(  diff:[\s\S]*?)create_credentials_file: false/, '$1create_credentials_file: true')],
  ['the diff does not fail on a failed comparison', swap('if [ "$DRIFT_ERROR" = true ]; then', 'if false; then')],
  ['the id-token in the test job', (t) => t.replace(/(  test:[\s\S]*?permissions:\n      contents: read\n)/, '$1      id-token: write\n')],
  ['the id-token in the notify job', (t) => t.replace(/(  notify:[\s\S]*?permissions:\n      contents: read\n)/, '$1      id-token: write\n')],
  ['the deploy with --force', swap('--project "$IN_PROJECT" --non-interactive', '--project "$IN_PROJECT" --non-interactive --force')],
  ['the deploy without the generated config', swap('firebase deploy --config firebase.rules-deploy.json --only', 'firebase deploy --only')],
  ['the deploy takes the firebase.json of the branch', swap('firebase deploy --config firebase.rules-deploy.json --only', 'firebase deploy --config firebase.json --only')],
  ['the config is generated after the deploy', (t) => { const a = /      - name: Generate the firebase config[\s\S]*?task: rules-config\n          args: --out=firebase\.rules-deploy\.json\n\n/.exec(t)[0]; return t.replace(a, '').replace('      - name: Errors from firebase-debug.log', `${a}      - name: Errors from firebase-debug.log`); }],
  ['no check after the deploy', swap('args: --expect-zero --scope', 'args: --scope')],
  ['a free `what`', swap("*) echo \"::error::what: firestore-rules | firestore-indexes | storage-rules | all.\"; exit 1 ;;", '*) only="$IN_WHAT"; scope=all ;;')],
  ['the target without the commit', swap('target=${GITHUB_SHA:0:12}-${IN_WHAT}', 'target=${IN_WHAT}')],
  ['an install in the deploy job', swap('      - name: Diagnostics and a check of the tools\n        run: |\n          node -v; firebase --version', '      - name: Install\n        run: npm ci\n\n      - name: Diagnostics and a check of the tools\n        run: |\n          node -v; firebase --version')],
  ['the token into GITHUB_ENV', swap('          echo "::add-mask::$GCP_ACCESS_TOKEN"\n\n      # POUCENI', '          echo "::add-mask::$GCP_ACCESS_TOKEN"\n          echo "T=$GCP_ACCESS_TOKEN" >> "$GITHUB_ENV"\n\n      # POUCENI')],
  ['an action without a SHA', swap('actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020', 'actions/setup-node@v4')],
  ['an input in a script', swap('echo "firebase deploy --only $IN_ONLY (project $IN_PROJECT)"', 'echo "firebase deploy --only ${{ inputs.what }}"')],
  ['the test job on the deploy runner', swap('runs-on: ${{ fromJSON(inputs.runs-on-test) }}', 'runs-on: ${{ fromJSON(inputs.runs-on-deploy) }}')],
  ['a job without the repository guard', swap("    needs: guard\n    if: ${{ github.event_name == 'workflow_dispatch' && github.repository == inputs.repo && github.event.repository.full_name == github.repository && github.event.repository.fork == false && github.ref", "    needs: guard\n    if: ${{ github.event_name == 'workflow_dispatch' && github.ref")],
  ['an extra job', swap('\n  notify:\n', '\n  extra:\n    runs-on: x\n    permissions:\n      contents: read\n    steps: []\n\n  notify:\n')],
];

describe('deploy rules workflow (T2g4b4)', () => {
  test('deploy-rules.yml splňuje všechny stráže', () => assert.deepEqual(checkRules(TEXT), []));
  for (const [name, mut] of MUTATIONS) {
    test(`protitest rules: ${name}`, () => {
      const m = mut(TEXT);
      assert.notEqual(m, TEXT, 'the mutation did not apply (the shape of the workflow changed?)');
      assert.ok(checkRules(m).length > 0, 'the validator did not catch the mutation');
    });
  }

  test('the jobs of the port are the jobs of the upstream workflow (same ids), the permissions of every job are at most the upstream ones, the approval is not an upstream job body', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(withoutEnvCheck(Object.keys(jobsOf(TEXT))).sort(), Object.keys(jobsOf(UP)).sort());
    const up = effectivePermissions(UP);
    const ours = withoutEnvCheck(effectivePermissions(TEXT));
    const rank = { none: 0, read: 1, write: 2 };
    for (const [job, perms] of Object.entries(ours)) for (const [scope, level] of Object.entries(perms)) assert.ok(rank[level] <= rank[up[job]?.[scope] ?? 'none'], `${job}.${scope}: ${level}`);
    assert.deepEqual(ours.approval, { contents: 'read' }, 'upstream: contents read + id-token write (a cloud login for the approval store); the port needs none');
    assert.ok(!/approval\.mjs|pm-approvals|APPROVALS_SA/.test(stripComments(TEXT)), 'no Telegram approval store, no second service account');
  });

  test('simulation of the conditions: a dry run never reaches the approval or the deploy; a real run needs the environment and the approval; anything unclear is a dry run', () => {
    const guardCtx = { 'github.event_name': 'workflow_dispatch', 'github.repository': 'o/r', 'inputs.repo': 'o/r', ...ownEvent('o/r'), 'github.ref': 'refs/heads/main', 'inputs.default-branch': 'main' };
    const base = { ...guardCtx, 'needs.guard.result': 'success', 'needs.test.result': 'success', 'needs.diff.result': 'success' };
    const approval = ifOf(jobOf(stripComments(TEXT), 'approval'), 4);
    const deploy = ifOf(jobOf(stripComments(TEXT), 'deploy'), 4);
    const real = { ...base, 'inputs.dry-run': 'false', 'inputs.approval-environment': 'rules-deploy' };
    assert.equal(evalIf(approval, real), true);
    assert.equal(evalIf(approval, { ...real, 'inputs.approval-environment': '' }), false, 'no environment, no approval job');
    assert.equal(evalIf(approval, { ...real, 'inputs.dry-run': 'true' }), false);
    assert.equal(evalIf(deploy, { ...real, 'needs.approval.result': 'success' }), true);
    for (const r of ['failure', 'skipped', 'cancelled', '']) assert.equal(evalIf(deploy, { ...real, 'needs.approval.result': r }), false, `approval ${r || '(empty)'}`);
    for (const r of ['failure', 'skipped']) {
      assert.equal(evalIf(deploy, { ...real, 'needs.approval.result': 'success', 'needs.test.result': r }), false, `tests ${r}`);
      assert.equal(evalIf(deploy, { ...real, 'needs.approval.result': 'success', 'needs.diff.result': r }), false, `diff ${r}`);
    }
    for (const dry of ['true', '', 'yes', 'False']) assert.equal(evalIf(deploy, { ...real, 'inputs.dry-run': dry, 'needs.approval.result': 'success' }), false, `dry-run ${dry}`);
    assert.equal(evalIf(deploy, { ...real, 'needs.approval.result': 'success', 'github.ref': 'refs/heads/other' }), false, 'another branch');
    assert.equal(evalIf(deploy, { ...real, 'needs.approval.result': 'success', 'github.repository': 'x/y' }), false, 'another repository');
  });

  test('the diff reads the own flag drift_error from the rules-drift output (not a text of the log) and a failed comparison ends the job red', () => {
    const diff = jobOf(stripComments(TEXT), 'diff');
    assert.match(diff, /task: rules-drift\n\s+args: --scope \$\{\{ needs\.guard\.outputs\.scope \}\} --github-output/);
    assert.match(diff, /DRIFT_ERROR: \$\{\{ steps\.drift\.outputs\.drift_error \}\}/);
    assert.match(diff, /if \[ "\$DRIFT_ERROR" = true \]; then\n(?:.*\n)*?\s+exit 1/);
    assert.doesNotMatch(diff, /grep -q 'se nepovedlo'|nepovedlo/);
    assert.ok(TASKS['rules-drift'].endsWith('rules-drift.mjs'));
  });

  test('every task the workflow names is on the allowlist; the generated config and the summary are the two new tasks', () => {
    const tasks = [...stripComments(TEXT).matchAll(/^\s+task:\s*(\S+)/gm)].map((m) => m[1]);
    for (const t of tasks) assert.ok(Object.hasOwn(TASKS, t), t);
    for (const t of ['rules-drift', 'rules-config', 'filter-debug-log', 'rules-notify']) assert.ok(tasks.includes(t), t);
  });

  test('caller file name starts with deploy- (the WIF condition of the provider names the caller file)', () => {
    assert.match(TPL, /^name: Deploy rules\n/);
    assert.match(read(join(TEMPLATE_DIR, 'README.md')), /`deploy-rules\.yml`/);
    assert.ok(/KEEP THE FILE NAME starting with `deploy-`/.test(TPL));
  });

  test('the caller: dispatch only, a dry run by default, its own concurrency group without cancelling, the three environments / accounts / commands from the config', () => {
    const t = stripComments(TPL);
    assert.deepEqual(triggersOf(TPL), ['workflow_dispatch']);
    assert.match(t, /dry_run:\n(?: {8}.*\n)*? {8}default: true\n/);
    assert.match(t, /concurrency:\n {2}group: rules-deploy\n {2}cancel-in-progress: false/);
    assert.deepEqual(effectivePermissions(TPL), { rules: { contents: 'read', actions: 'read', 'id-token': 'write' } });
    for (const w of ['firestore-rules', 'firestore-indexes', 'storage-rules', 'all']) assert.ok(t.includes(`- ${w}\n`), w);
    for (const p of ['__RULES_APPROVAL_ENVIRONMENT__', '__RULES_DEPLOYER_SA__', '__READER_SA__', '__RULES_TEST_COMMAND__', '__RUNS_ON_GATE__']) assert.ok(t.includes(p), p);
    assert.doesNotMatch(t, /--force|pull_request/);
  });
});

describe('rules tests workflow (T2g4b4)', () => {
  const code = stripComments(TESTS);
  test('contents: read only, no secret, no environment, no cloud identity, no id-token (it runs on pull requests too); actions pinned; the command is an input', () => {
    assert.deepEqual(triggersOf(TESTS), ['workflow_call']);
    assert.deepEqual(effectivePermissions(TESTS), { 'rules-tests': { contents: 'read' } });
    assert.match(code, /^permissions:\n {2}contents: read\n/m);
    assert.doesNotMatch(code, /id-token|secrets\.|environment:|google-github-actions|pull_request_target|GITHUB_ENV.*TOKEN/);
    assert.doesNotMatch(code, /^\s+secrets:/m);
    for (const u of usesOf(TESTS)) assert.match(u, /@[0-9a-f]{40}$/, u);
    assert.match(code, /RULES_TEST_COMMAND: \$\{\{ inputs\.rules-test-command \}\}/);
    assert.match(code, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
    assert.match(code, /Selector\.open\(\)/, 'the sanity check that tells "the emulator does not start" from "the tests fail"');
    assert.match(code, /JDK 21/);
  });
  test('the caller: pull_request and push of the default branch only on the rules paths, a manual run, nothing from the secrets, runs on the gate runner, a newer run cancels an older one', () => {
    const t = stripComments(TPL_TESTS);
    assert.deepEqual(triggersOf(TPL_TESTS), ['pull_request', 'push', 'workflow_dispatch']);
    assert.doesNotMatch(t, /pull_request_target|secrets/);
    for (const p of ["'__RULES_FILE__'", "'__STORAGE_RULES_FILE__'", "'__RULES_TEST_DIR__/**'", "'firebase.json'", "'.github/workflows/rules-tests.yml'"]) assert.ok(t.split(p).length >= 3, `${p} filters both triggers`);
    assert.match(t, /group: rules-tests-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true/);
    assert.match(t, /runs-on: '__RUNS_ON_GATE__'/);
    assert.deepEqual(effectivePermissions(TPL_TESTS), { 'rules-tests': { contents: 'read' } });
  });
  test('the upstream workflow has the same single job and the same permissions', { skip: SKIP_NO_UPSTREAM }, () => {
    const upTests = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[TF]));
    assert.deepEqual(Object.keys(jobsOf(TESTS)), Object.keys(jobsOf(upTests)));
    assert.deepEqual(effectivePermissions(TESTS), effectivePermissions(upTests));
  });
});
