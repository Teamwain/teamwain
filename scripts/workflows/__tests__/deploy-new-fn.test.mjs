// T2g4b3w (#123): structure of the new-function deploy workflow (teamwain-deploy-new-fn.yml) and its caller template. Port of the upstream guard test new-fn-workflow.test.mjs (the validator `checkNewFn` + a
// mutation self-test), of new-fn-input.test.mjs (the REAL step "Check the inputs" is run by bash) and of the workflow part of iam-preflight.test.mjs. The two upstream Telegram approval jobs are replaced by ONE job
// `approval` (a GitHub environment, fail closed). Text based on purpose (no YAML parser). Nothing here starts a workflow or touches a network: the only process is `bash` over the validation script of one step.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TASKS } from '../run-task.mjs';
import { DEPLOY_ADDED, DEPLOY_OMITTED, DEPLOY_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, environmentCheckProblems, withoutEnvCheck, evalIf, ifOf, jobsOf, read, runBlocks, stripComments, triggersOf, usesOf, SKIP_NO_UPSTREAM , readUp, ownEvent } from './wf-helpers.mjs';

const NF = 'teamwain-lib-deploy-new-fn.yml';
const TEXT = read(join(WF_DIR, NF));
const CODE = stripComments(TEXT);
const UP = readUp(join(UPSTREAM_WF, DEPLOY_PORTS[NF]));
const TPL = stripComments(read(join(TEMPLATE_DIR, 'deploy-new-fn.yml')));
const NF_MAX_FUNCTIONS = 6;

const JOBS = ['guard', 'environment-check', 'approval', 'iam-preflight', 'deploy', 'smoke-http', 'records', 'notify'];
const WANT_PERMS = {
  guard: { contents: 'read', 'pull-requests': 'read', statuses: 'read' }, 'environment-check': {}, approval: { contents: 'read' }, 'iam-preflight': { contents: 'read', 'id-token': 'write' },
  deploy: { contents: 'read', 'id-token': 'write', 'pull-requests': 'read' }, 'smoke-http': { contents: 'read' },
  records: { contents: 'write', 'pull-requests': 'write', statuses: 'write', checks: 'read' }, notify: { contents: 'read' },
};
const GUARD_RE = /\[ "\$GITHUB_REPOSITORY" != "\$GUARD_REPO" \] \|\| \[ "\$GITHUB_REF" != "\$GUARD_REF" \]/;
const SERVICE = "service_account: ${{ env.IN_DRY_RUN == 'false' && inputs.admin-deployer-sa || inputs.reader-sa }}";
const stepsOf = (block) => block.split(/\n {6}- /).slice(1).map((s) => `- ${s}`);
const stepNamed = (block, re) => stepsOf(block).find((s) => re.test(/name: (.*)/.exec(s)?.[1] ?? ''));
const jobOf = (t, id) => jobsOf(t)[id] ?? '';

/** The violations of the rules of the workflow (an empty list = the file is fine). Every mutation of the file must give at least one (self-test below). */
export function checkNewFn(text) {
  const v = [];
  const t = stripComments(text);
  const jobs = jobsOf(text);
  if (JSON.stringify(triggersOf(text)) !== '["workflow_call"]') v.push('the trigger must be workflow_call only');
  v.push(...environmentCheckProblems(text, 'approval'));
  if (!/^ {6}dry-run:\n(?: {8}.*\n)*? {8}default: 'true'\n/m.test(t)) v.push("dry-run must default to 'true'");
  for (const n of Object.keys(jobs)) if (!JOBS.includes(n)) v.push(`unexpected job ${n}`);
  const ours = effectivePermissions(text);
  for (const id of JOBS) {
    const j = jobs[id];
    if (!j) { v.push(`missing job ${id}`); continue; }
    if (JSON.stringify(ours[id]) !== JSON.stringify(WANT_PERMS[id])) v.push(`${id}: permissions ${JSON.stringify(ours[id])} differ from the expected ones`);
    if (/id-token: write/.test(j)) {
      if (!['iam-preflight', 'deploy'].includes(id)) v.push(`${id}: id-token outside the jobs that log in`);
      if (!/- name: Guard \(default branch of this repository only\)/.test(stepsOf(j)[0] ?? '') || !GUARD_RE.test(stepsOf(j)[0])) v.push(`${id}: a job with id-token starts with the guard`);
      if (/git (push|commit|tag|checkout -b)|-X POST|contents: write|pull-requests: write/.test(j)) v.push(`${id}: a job with id-token writes neither git nor the API`);
    }
    if (/contents: write/.test(j) && (/id-token/.test(j) || /\bnpm\b|\bnpx\b|firebase |google-github-actions/.test(j))) v.push(`${id}: a writing job has no id-token, npm, firebase or login`);
    if (!['iam-preflight', 'deploy'].includes(id) && /google-github-actions\/auth@/.test(j)) v.push(`${id}: login outside iam-preflight / deploy`);
  }
  const guard = jobs.guard ?? '';
  if (!GUARD_RE.test(stepsOf(guard)[0] ?? '')) v.push('guard: the first step is the guard of the repository and the branch');
  if (!/\^\[A-Za-z0-9_\]\+\(,\[A-Za-z0-9_\]\+\)\{0,5\}\$/.test(guard)) v.push('guard: the strict check of `function` (a name or at most 6 names)');
  if (!/if \[ "\$IN_DRY_RUN" = false \] && \[ -z "\$IN_APPROVAL_ENV" \]; then/.test(guard)) v.push('guard: a real run without the approval environment must fail (fail closed)');
  if (!/args: --verify-request --function=\$\{\{ steps\.fn\.outputs\.fn \}\} --list-hash=\$\{\{ steps\.fn\.outputs\.hash \}\} --request-sha=\$\{\{ steps\.fn\.outputs\.sha \}\}/.test(guard)) v.push('guard: the list is verified against the request before the approval');
  if (!/fetch-depth: 0/.test(guard)) v.push('guard: the verification of the list needs the full history');
  const appr = jobs.approval ?? '';
  if (!/^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m.test(appr)) v.push('approval: the job runs in the approval environment');
  if (!/^ {4}needs: \[guard, environment-check\]$/m.test(appr)) v.push('approval: needs the guard and the check of the environment');
  for (const part of ["inputs.dry-run == 'false'", "inputs.approval-environment != ''"]) if (!ifOf(appr, 4).includes(part)) v.push(`approval: the condition lacks ${part}`);
  if (/google-github-actions|id-token|secrets\.|actions\/checkout/.test(appr)) v.push('approval: no cloud identity, no secret, no checkout');
  const pre = jobs['iam-preflight'] ?? '';
  if (!/--profile \$\{\{ inputs\.dry-run == 'false' && 'new-fn-deploy' \|\| 'admin-dryrun' \}\}/.test(pre)) v.push('iam-preflight: a real run checks the profile new-fn-deploy');
  if (!/GITHUB_RUN_ATTEMPT" != "1"/.test(pre)) v.push('iam-preflight: the first attempt only');
  for (const [id, j] of [['iam-preflight', pre], ['deploy', jobs.deploy ?? '']]) {
    const logins = (j.match(/service_account: .*/g) ?? []).map((l) => l.trim());
    if (!logins.length || logins.some((l) => l !== SERVICE)) v.push(`${id}: a login is the reader unless IN_DRY_RUN is exactly 'false'`);
    if (!/^ {4}needs: \[guard, approval, iam-preflight\]$|^ {4}needs: \[guard, approval\]$/m.test(j)) v.push(`${id}: needs the guard and the approval`);
    if (!/needs\.approval\.result == 'success'/.test(ifOf(j, 4).replace(/\s+/g, ' ')) || !/needs\.approval\.result == 'skipped'/.test(ifOf(j, 4))) v.push(`${id}: a real run only after the approval, a dry run only without it`);
  }
  const dep = jobs.deploy ?? '';
  if (!/needs\.iam-preflight\.result == 'success'/.test(ifOf(dep, 4))) v.push('deploy: only after a successful preflight');
  if (!/GITHUB_RUN_ATTEMPT" != "1"/.test(dep)) v.push('deploy: the first attempt only');
  if (!/args: --plan plan\.json --function \$\{\{ needs\.guard\.outputs\.fn \}\} --workflow=\$\{\{ inputs\.caller-workflow \}\} --run/.test(dep)) v.push('deploy: the real step new-fn-deploy --run is missing');
  if (!/args: --verify-list \$\{\{ runner\.temp \}\}\/records-in\/\$\{\{ inputs\.build-migrated-file \}\} --deployed/.test(jobs.records ?? '')) v.push('records: the build-account list is verified');
  for (const body of runBlocks(text)) if (/\$\{\{/.test(body)) { v.push('an expression in run: - inputs go through env'); break; }
  return v;
}

describe('new-fn deploy workflow: the rules of upstream new-fn-workflow.test.mjs', () => {
  // parity: deploy-new-fn.yml: název začíná deploy- (WIF pouští jen workflow_ref .github/workflows/deploy-*)
  test('the caller file is named deploy-*.yml (the WIF condition checks the workflow_ref of the caller); the port maps to the upstream deploy-new-fn.yml', () => {
    assert.match(TPL, /^name: Deploy new function$/m);
    assert.match(TEXT, /default: deploy-new-fn\.yml/);
    assert.equal(DEPLOY_PORTS[NF], 'deploy-new-fn.yml');
    assert.match(read(join(TEMPLATE_DIR, 'README.md')), /deploy-new-fn\.yml/);
  });
  // parity: deploy-new-fn.yml splňuje všechna pravidla (least privilege po jobech, schválení, dry-run pod pm-reader)
  test('the file satisfies every rule (least privilege per job, the approval, a dry run as the reader)', () => {
    assert.deepEqual(checkNewFn(TEXT), []);
  });
  // parity: sebetest validátoru: každá mutace workflow aspoň jedno porušení
  test('self-test of the validator: every mutation of the workflow gives at least one violation', () => {
    const mutate = (a, b) => { assert.ok(TEXT.includes(a), `fixture: missing "${a}"`); return TEXT.replace(a, b); };
    const muts = [
      ['a push trigger', mutate('on:\n  workflow_call:', 'on:\n  push:\n  workflow_call:')],
      ['dry-run defaults to false', mutate("        default: 'true'\n    secrets:", "        default: 'false'\n    secrets:")],
      ['a guard of another branch in a job with id-token', mutate('if [ "$GITHUB_REPOSITORY" != "$GUARD_REPO" ] || [ "$GITHUB_REF" != "$GUARD_REF" ]; then\n            echo "::error::Deploy is', 'if [ "$GITHUB_REPOSITORY" != "$GUARD_REPO" ]; then\n            echo "::error::Deploy is')],
      ['a dry run as the admin deployer', mutate("env.IN_DRY_RUN == 'false' && inputs.admin-deployer-sa || inputs.reader-sa }}\n          project_id: ${{ inputs.project-id }}\n          token_format: access_token\n          create_credentials_file: false", 'inputs.admin-deployer-sa }}\n          project_id: ${{ inputs.project-id }}\n          token_format: access_token\n          create_credentials_file: false')],
      ['no approval job environment', mutate('    environment: ${{ inputs.approval-environment }}\n', '')],
      ['the approval does not need the guard', mutate('    name: Approval of the environment\n    needs: [guard, environment-check]\n', '    name: Approval of the environment\n')],
      ['the approval without the real-run condition', TEXT.replace(/(\n  approval:\n[\s\S]*?if: \$\{\{ )inputs\.dry-run == 'false' && /, '$1')],
      ['the approval with a secret', mutate('    env:\n      IN_FUNCTION: ${{ needs.guard.outputs.fn }}\n    steps:\n      # FIRST step: nothing else runs outside the default branch of this repository.', '    env:\n      IN_FUNCTION: ${{ needs.guard.outputs.fn }}\n      X: ${{ secrets.NOTIFY_BOT_TOKEN }}\n    steps:\n      # FIRST step: nothing else runs outside the default branch of this repository.')],
      ['the deploy without the preflight', mutate("      && needs.iam-preflight.result == 'success'\n", '')],
      ['the deploy without the approval result', mutate("      && ((inputs.dry-run == 'false' && needs.approval.result == 'success')\n      || (inputs.dry-run != 'false' && needs.approval.result == 'skipped'))\n      && github.event_name == 'workflow_dispatch' && github.repository == inputs.repo && github.event.repository.full_name == github.repository && github.event.repository.fork == false && github.ref == format('refs/heads/{0}', inputs.default-branch) }}\n    runs-on: ${{ fromJSON(inputs.runs-on-deploy) }}", "\n      && github.event_name == 'workflow_dispatch' && github.repository == inputs.repo && github.event.repository.full_name == github.repository && github.event.repository.fork == false && github.ref == format('refs/heads/{0}', inputs.default-branch) }}\n    runs-on: ${{ fromJSON(inputs.runs-on-deploy) }}")],
      ['no verification of the list', mutate('args: --verify-request', 'args: --probe')],
      ['a looser input', mutate('^[A-Za-z0-9_]+(,[A-Za-z0-9_]+){0,5}$', '^[A-Za-z0-9_,]+$')],
      ['more than 6 names (guard regex)', mutate('(,[A-Za-z0-9_]+){0,5}$ ]] || fail "function', '(,[A-Za-z0-9_]+){0,9}$ ]] || fail "function')],
      ['a real run without the environment is allowed', mutate('[ -z "$IN_APPROVAL_ENV" ]', '[ -z "$IN_NOTHING" ]')],
      ['a preflight of another profile', mutate("'new-fn-deploy' || 'admin-dryrun'", "'admin-dryrun' || 'admin-dryrun'")],
      ['a preflight without the first-attempt rule', mutate('if [ "$GITHUB_RUN_ATTEMPT" != "1" ]; then\n            echo "::error::A repeated run (attempt $GITHUB_RUN_ATTEMPT) gets no deployer token', 'if false; then\n            echo "::error::A repeated run (attempt $GITHUB_RUN_ATTEMPT) gets no deployer token')],
      ['a deploy that may repeat', mutate('if [ "$GITHUB_RUN_ATTEMPT" != "1" ]; then\n            echo "::error::A repeated run (attempt $GITHUB_RUN_ATTEMPT) does not deploy', 'if false; then\n            echo "::error::A repeated run (attempt $GITHUB_RUN_ATTEMPT) does not deploy')],
      ['no real step', mutate('--workflow=${{ inputs.caller-workflow }} --run', '--workflow=${{ inputs.caller-workflow }}')],
      ['records with id-token', mutate('      contents: write\n      pull-requests: write\n', '      contents: write\n      id-token: write\n      pull-requests: write\n')],
      ['smoke with the login', mutate('  smoke-http:\n    name: HTTP smoke of the new functions\n    needs: deploy\n', '  smoke-http:\n    name: HTTP smoke of the new functions\n    needs: deploy\n    # x\n').replace('    permissions:\n      contents: read\n    steps:\n      # actions/checkout v5.0.1 - scripts and data only (no npm, no build)\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd\n        with:\n          persist-credentials: false\n\n      - uses: teamwain/teamwain/actions/setup@v0\n\n      - name: Smoke (HTTP only)', '    permissions:\n      contents: read\n      id-token: write\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd\n\n      - uses: teamwain/teamwain/actions/setup@v0\n\n      - name: Smoke (HTTP only)')],
      ['the list of the build accounts is not verified', mutate('--verify-list ${{ runner.temp }}', '--probe ${{ runner.temp }}')],
      ['an input in run:', mutate('node -v; npm -v;', 'echo ${{ inputs.function }}; node -v; npm -v;')],
      ['an extra job', `${TEXT}\n  extra:\n    runs-on: x\n    steps: []\n`],
      ['a missing job', mutate('  smoke-http:\n', '  smoke-http-renamed:\n')],
    ];
    for (const [what, text] of muts) { assert.notEqual(text, TEXT, `mutation "${what}" changed nothing`); assert.ok(checkNewFn(text).length > 0, `the mutation "${what}" was not caught`); }
  });
  // parity: FIREBASE_SKIP_INFORMATIONAL_IAM jen v kroku Nasazení po krocích
  test('FIREBASE_SKIP_INFORMATIONAL_IAM only in the env of the real deploy step (never the job, never a dry run)', () => {
    const SKIP = 'FIREBASE_SKIP_INFORMATIONAL_IAM';
    const check = (t) => {
      const step = stepNamed(jobOf(t, 'deploy'), /Deploy by steps/) ?? '';
      const env = /\n {8}env:\n((?: {10}.*\n?)+)/.exec(step);
      const v = [];
      if (!env || !new RegExp(`^ {10}${SKIP}: 'true'\\s*$`, 'm').test(env[1])) v.push('missing in the step env');
      if (stripComments(t).split('\n').filter((l) => l.includes(SKIP)).length !== step.split('\n').filter((l) => l.includes(SKIP)).length) v.push('also outside the step');
      return v;
    };
    assert.deepEqual(check(TEXT), []);
    assert.match(stepNamed(jobOf(TEXT, 'deploy'), /Deploy by steps/), /if: inputs\.dry-run == 'false'/);
    const line = new RegExp(`^ {10}(#.*\\n {10})?${SKIP}: 'true'\\n`, 'm');
    const stripped = TEXT.replace(line, '');
    assert.notEqual(stripped, TEXT);
    const moved = stripped.replace(/(\n {2}deploy:\n(?: {4}.*\n|\n)*? {4}env:\n)/, `$1      ${SKIP}: 'true'\n`);
    assert.notEqual(moved, stripped);
    assert.ok(check(moved).length > 0, 'the job level is a violation');
    assert.ok(check(TEXT.replace(`${SKIP}: 'true'`, `${SKIP}: 'false'`)).length > 0, "'false' is a violation");
    assert.ok(check(stripped).length > 0, 'a missing variable is a violation');
  });
  // parity: skripty, které workflow volá, existují
  test('every task the workflow names is on the allowlist and its script exists in the port', () => {
    const used = [...CODE.matchAll(/^\s+task:\s*(\S+)/gm)].map((m) => m[1]);
    for (const t of used) assert.ok(Object.hasOwn(TASKS, t), `${t} is on the allowlist`);
    for (const t of ['new-fn-deploy', 'deploy-precheck', 'iam-preflight', 'check-live-env', 'smoke', 'verify-records', 'records-merge', 'admin-notify', 'plan', 'check-functions-env', 'prepare-dotenv', 'scheduler-check']) assert.ok(used.includes(t), t);
    for (const t of new Set(used)) assert.ok(read(join(WF_DIR, '..', '..', TASKS[t])).length > 0, `${t}: the script exists`);
  });
});

describe('new-fn deploy workflow: structure against upstream, approval, guards', () => {
  test('the jobs are the upstream jobs minus the two Telegram approval jobs, plus the ONE job `approval` (added); permissions never exceed upstream', { skip: SKIP_NO_UPSTREAM }, () => {
    const jobs = Object.keys(jobsOf(TEXT));
    assert.deepEqual(jobs.sort(), [...JOBS].sort());
    assert.deepEqual(withoutEnvCheck(jobs).filter((j) => !jobsOf(UP)[j]).sort(), Object.keys(DEPLOY_ADDED[NF]));
    assert.deepEqual(Object.keys(jobsOf(UP)).filter((j) => !jobsOf(TEXT)[j]).sort(), [...DEPLOY_OMITTED[NF]].sort());
    const ours = effectivePermissions(TEXT);
    const theirs = effectivePermissions(UP);
    for (const id of withoutEnvCheck(JOBS)) {
      const up = theirs[DEPLOY_ADDED[NF][id] ?? id];
      assert.deepEqual(ours[id], WANT_PERMS[id], id);
      for (const [k, val] of Object.entries(ours[id])) assert.ok(up[k] === val || (val === 'read' && up[k] === 'write'), `${id}: ${k} is at most what upstream grants`);
    }
    assert.deepEqual(ours.approval, { contents: 'read' }, 'the approval job replaces the upstream jobs with id-token: it has none');
  });
  test('id-token and the login only in iam-preflight and deploy; only deploy asks for the credentials file; the token goes only to step env', () => {
    for (const [id, block] of Object.entries(jobsOf(TEXT))) {
      assert.equal(/id-token: write/.test(block), ['iam-preflight', 'deploy'].includes(id), `${id}: id-token`);
      assert.equal(/google-github-actions\/auth@/.test(block), ['iam-preflight', 'deploy'].includes(id), `${id}: login`);
    }
    assert.match(stepNamed(jobOf(TEXT, 'iam-preflight'), /Login/), /create_credentials_file: false/);
    assert.equal((jobOf(TEXT, 'deploy').match(/google-github-actions\/auth@/g) ?? []).length, 3, 'three attempts as upstream');
    assert.equal((CODE.match(/run: sleep 20/g) ?? []).length, 2);
    assert.doesNotMatch(CODE, /GITHUB_ENV/);
    for (const line of CODE.split('\n').filter((l) => /outputs\.access_token/.test(l))) assert.match(line, /^ {10}GCP_ACCESS_TOKEN: \$\{\{ steps\.auth/, line);
    for (const body of runBlocks(TEXT)) assert.doesNotMatch(body, /access_token|GCP_ACCESS_TOKEN=/, body.split('\n')[0]);
    assert.doesNotMatch(/\n {4}outputs:\n((?: {6}.*\n)+)/.exec(`\n${jobOf(TEXT, 'deploy')}\n`)?.[1] ?? '', /access_token|TOKEN/);
    assert.ok(CODE.indexOf('add-mask::$GCP_ACCESS_TOKEN') > CODE.indexOf('attempt 3') && CODE.indexOf('add-mask::$GCP_ACCESS_TOKEN') < CODE.indexOf('task: plan'));
  });
  test('the guards: the first step of every job with a cloud identity or a write right; every job names the event, the repository and the branch', () => {
    for (const id of ['iam-preflight', 'deploy', 'records', 'notify', 'approval']) assert.match(stepsOf(jobOf(TEXT, id))[0], GUARD_RE, `${id}: the first-step guard`);
    for (const [id, block] of Object.entries(jobsOf(TEXT))) {
      const cond = ifOf(block, 4);
      assert.match(cond, /github\.repository == inputs\.repo/, id);
      assert.match(cond, /github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/, id);
    }
    assert.match(stepsOf(jobOf(TEXT, 'guard'))[0], GUARD_RE);
    assert.match(CODE, /^ {2}GUARD_REF: refs\/heads\/\$\{\{ inputs\.default-branch \}\}$/m);
  });
  test('fail closed: a real run only for the exact dry-run "false"; no other comparison; the approval runs only for a real run with an environment', () => {
    assert.match(CODE, /IN_DRY_RUN: \$\{\{ inputs\.dry-run == 'false' && 'false' \|\| 'true' \}\}/);
    for (const m of CODE.matchAll(/inputs\.dry-run (==|!=) '(\w+)'/g)) assert.equal(m[2], 'false');
    assert.match(CODE, /dry-run:\n {8}description: .*\n {8}type: string\n {8}required: false\n {8}default: 'true'/);
    for (const id of ['iam-preflight', 'deploy']) for (const m of jobOf(TEXT, id).matchAll(/service_account: .*/g)) assert.equal(m[0], SERVICE, id);
  });
  test('the conditions evaluated over the real YAML: a real run needs the approval AND the preflight; a dry run needs the approval to be skipped; a foreign repository / branch / event runs nothing', () => {
    const ctx = { 'github.event_name': 'workflow_dispatch', 'github.repository': 'acme/demo', 'github.ref': 'refs/heads/main', 'inputs.repo': 'acme/demo', ...ownEvent('acme/demo'), 'inputs.default-branch': 'main', 'inputs.dry-run': 'false', 'inputs.approval-environment': 'new-function-deploy', 'needs.guard.result': 'success', 'needs.approval.result': 'success', 'needs.iam-preflight.result': 'success' };
    const run = (id, patch) => evalIf(ifOf(jobOf(TEXT, id), 4), { ...ctx, ...patch });
    for (const id of ['approval', 'iam-preflight', 'deploy']) {
      assert.equal(run(id, {}), true, `${id}: a real run`);
      for (const bad of [{ 'github.ref': 'refs/heads/other' }, { 'github.repository': 'evil/fork' }, { 'github.event_name': 'push' }]) assert.equal(run(id, bad), false, `${id}: ${JSON.stringify(bad)}`);
    }
    for (const id of ['iam-preflight', 'deploy']) {
      for (const bad of [{ 'needs.approval.result': 'failure' }, { 'needs.approval.result': 'skipped' }, { 'needs.approval.result': 'cancelled' }, { 'needs.guard.result': 'failure' }]) assert.equal(run(id, bad), false, `${id}: ${JSON.stringify(bad)}`);
      assert.equal(run(id, { 'inputs.dry-run': 'true', 'needs.approval.result': 'skipped' }), true, `${id}: a dry run without the approval`);
      assert.equal(run(id, { 'inputs.dry-run': '', 'needs.approval.result': 'skipped' }), true, `${id}: anything but 'false' is a dry run`);
      assert.equal(run(id, { 'inputs.dry-run': 'true', 'needs.approval.result': 'success' }), false, `${id}: a dry run never takes an approved run`);
    }
    assert.equal(run('deploy', { 'needs.iam-preflight.result': 'failure' }), false, 'no deploy after a failed preflight');
    assert.equal(run('approval', { 'inputs.approval-environment': '' }), false, 'no approval environment = the approval job does not run, so a real run stops (and the guard refuses it earlier)');
    assert.equal(run('approval', { 'inputs.dry-run': 'true' }), false);
    assert.equal(run('approval', { 'inputs.dry-run': '' }), false);
    const smoke = (patch) => evalIf(ifOf(jobOf(TEXT, 'smoke-http'), 4), { ...ctx, 'needs.deploy.outputs.deployed': 'a', ...patch });
    assert.equal(smoke({}), true);
    assert.equal(smoke({ 'needs.deploy.outputs.deployed': '' }), false);
    assert.equal(smoke({ 'inputs.dry-run': 'true' }), false);
    assert.equal(evalIf(ifOf(jobOf(TEXT, 'records'), 4), { ...ctx, 'needs.deploy.outputs.has_records': 'true' }), true);
    assert.equal(evalIf(ifOf(jobOf(TEXT, 'records'), 4), { ...ctx, 'needs.deploy.outputs.has_records': '' }), false);
  });
  test('the approval environment fails closed: the job holds no secret and no right; the environment is the only gate; a repeated run gets no approval', () => {
    const a = jobOf(TEXT, 'approval');
    assert.match(a, /^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m);
    assert.doesNotMatch(a, /secrets\.|id-token|google-github-actions|actions\/checkout|run-task|-X POST|curl/);
    assert.match(a, /GITHUB_RUN_ATTEMPT" != "1"/);
    assert.match(stepNamed(jobOf(TEXT, 'guard'), /Guard/), /if \[ "\$IN_DRY_RUN" = false \] && \[ -z "\$IN_APPROVAL_ENV" \]; then\n {12}echo "::error::A real run needs the input approval-environment/);
    assert.match(jobOf(TEXT, 'deploy'), /needs: \[guard, approval, iam-preflight\]/);
    assert.match(TPL, /approval-environment: '__NEWFN_APPROVAL_ENVIRONMENT__'/);
    assert.doesNotMatch(CODE, /approval\.mjs|ops_approvals|APPROVALS_SA|deploy-new-fn <|approval-consume|approval-check/);
  });
  test('the approval HMAC key and the Telegram approval are not here; the secrets are the notification ones, only in the job `notify`', () => {
    assert.doesNotMatch(CODE, /secrets:\s*inherit|APPROVAL_HMAC/);
    assert.deepEqual([...new Set([...CODE.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]))].sort(), ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
    for (const m of CODE.matchAll(/\$\{\{\s*secrets\.\w+/g)) assert.ok(jobOf(TEXT, 'notify').includes(m[0]));
    for (const [id, block] of Object.entries(jobsOf(TEXT))) assert.equal(/^ {4}environment:/m.test(block), ['approval', 'notify'].includes(id), `${id}: environment`);
  });
  test('runners come from inputs (deploy runner for deploy and records, control runner for the rest); no literal label; timeouts and the one-ref rule', () => {
    for (const id of ['deploy', 'records']) assert.match(jobOf(TEXT, id), /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on-deploy\) \}\}$/m, id);
    for (const id of ['guard', 'approval', 'iam-preflight', 'smoke-http', 'notify']) assert.match(jobOf(TEXT, id), /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}$/m, id);
    assert.doesNotMatch(CODE, /^ {4}runs-on:[ \t]*(?!\$\{\{)\S/m);
    const refs = new Set();
    for (const u of usesOf(TEXT)) { const [p, ref] = u.split('@'); if (p.startsWith('teamwain/teamwain/')) refs.add(ref); else assert.match(ref, /^[0-9a-f]{40}$/, u); }
    assert.deepEqual([...refs], ['v0']);
    assert.equal((CODE.match(/actions\/checkout@/g) ?? []).length, (CODE.match(/persist-credentials: false/g) ?? []).length);
    for (const [id, min] of Object.entries({ guard: 5, approval: 5, 'iam-preflight': 5, deploy: 150, 'smoke-http': 10, records: 15, notify: 5 })) assert.equal(Number(/^ {4}timeout-minutes: (\d+)/m.exec(jobOf(TEXT, id))[1]), min, id);
  });
  test('no product constant: no project, region, runner, branch, secret, repository or account name of the first user', () => {
    const FORBIDDEN = /partner-?mood|pm-arm64|pm-deploy|pm-ctl|pm-approvals|pm-reader|pm-admin|pm-fn-|europe-west|Europe\/Prague|FilHerCZ\/(?!teamwain)|factory-secrets|captain-workflows|\bmaster\b|ASTRO_|CTL_RUNS_ON|APPROVALS_SA|WIF_PROVIDER:|DEPLOYER_SA:|\bADMIN_DEPLOYER_SA\b|\bREADER_SA\b|376ec/i;
    for (const [label, text] of [['workflow', CODE], ['template', TPL]]) assert.doesNotMatch(text, FORBIDDEN, label);
  });
});

describe('new-fn deploy workflow: inputs, expressions and the caller template', () => {
  const inputNames = (code) => [...(/\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${code}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):$/gm)].map((m) => m[1]);
  test('no expression in `run:`; the expressions in `args:` are validated inputs or step outputs of the guard; no input reaches git, curl or a shell', () => {
    for (const body of runBlocks(TEXT)) { assert.doesNotMatch(body, /\$\{\{/, body.split('\n')[0]); assert.doesNotMatch(body, /github\.event\./, body.split('\n')[0]); }
    assert.doesNotMatch(CODE, /github\.event\.(inputs|pull_request|issue|comment)/);
    const allowed = /^(steps\.fn\.outputs\.(fn|hash|sha)|needs\.guard\.outputs\.fn|needs\.deploy\.outputs\.deployed|inputs\.(caller-workflow|live-env-defaults|dotenv-line|rotated-secrets|admin-deployer-sa|reader-sa|act-as-role|build-migrated-file)|inputs\.dry-run == 'false' && 'new-fn-deploy' \|\| 'admin-dryrun'|runner\.temp|github\.sha)$/;
    for (const e of [...CODE.matchAll(/^ {10}args: (.*)$/gm)].flatMap((m) => [...m[1].matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map((x) => x[1]))) assert.match(e, allowed, `args expression ${e}`);
    const check = stepNamed(jobOf(TEXT, 'guard'), /Check the inputs/);
    for (const v of ['IN_LIST_HASH', 'IN_REQUEST_SHA', 'IN_APPROVAL_ENV', 'IN_PROJECT', 'IN_WIF', 'IN_ADMIN_SA', 'IN_READER_SA', 'IN_ROLE', 'IN_CALLER', 'IN_TZ', 'IN_FPDIR', 'IN_BUILD_LIST', 'IN_LINE', 'IN_DEFAULTS', 'IN_ROTATED', 'IN_NODE_OPTIONS']) assert.match(check, new RegExp(`"\\$${v}" =~`), `${v} is validated`);
    assert.match(check, /\[\[ "\$fn" =~ |\[\[ "\$fn" =~/);
    assert.match(stepNamed(jobOf(TEXT, 'deploy'), /Install dependencies/), /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
  });
  test('the caller template: every `with:` key is an input of the reusable workflow, the required ones are given; the dry run defaults to true; the run-name tail and the group are as newfn-run expects', () => {
    const names = inputNames(CODE);
    const given = [...(/\n {4}with:\n((?: {6}.*\n)+)/.exec(`\n${TPL}\n`)?.[1] ?? '').matchAll(/^ {6}([a-z-]+):/gm)].map((m) => m[1]);
    for (const k of given) assert.ok(names.includes(k), `unknown input ${k}`);
    const block = /\n {4}inputs:\n((?: {6,}.*\n|\n)+)/.exec(`\n${CODE}\n`)[1];
    for (const n of names) if (new RegExp(`^ {6}${n}:\\n(?: {8,}.*\\n)*? {8}required: true`, 'm').test(block)) assert.ok(given.includes(n), `required input ${n} is given`);
    assert.deepEqual(triggersOf(TPL), ['workflow_dispatch']);
    assert.match(TPL, /dry_run:\n {8}description: .*\n {8}type: boolean\n {8}required: true\n {8}default: true/);
    assert.match(TPL, /dry-run: \$\{\{ format\('\{0\}', inputs\.dry_run\) \}\}/);
    assert.match(TPL, /^run-name: .* fn=\$\{\{ inputs\.function \}\}$/m, 'newfn-run recognises the run by the tail fn=<list>');
    assert.match(TPL, /\(\$\{\{ inputs\.dry_run && 'dry-run' \|\| 'deploy' \}\}\) fn=/);
    assert.equal(/^concurrency:\n {2}group: (\S+)/m.exec(TPL)?.[1], 'deploy');
    assert.doesNotMatch(CODE, /^concurrency:/m, 'a group in the callee AND the caller would block the run');
    assert.match(TPL, /^permissions: \{\}$/m);
    assert.deepEqual(effectivePermissions(`jobs:\n${TPL.split('\njobs:\n')[1] ? `${TPL.split('\njobs:\n')[1].replace(/^/gm, '')}` : ''}`)['new-fn'], { contents: 'write', 'id-token': 'write', 'pull-requests': 'write', statuses: 'write', checks: 'read', actions: 'read' }, 'the caller grants exactly the union of the jobs');
  });
});

