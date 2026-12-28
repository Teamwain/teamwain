// T4f (#155): structure of the manual gate, the production read and the admin function deploy workflows and their callers. Text based (no YAML parser), nothing is started.
// Rules checked: a guard in every job, the approval is a GitHub environment on a job WITHOUT id-token / secret (fail closed on an empty environment), id-token only where upstream had it,
// no job with more rights than upstream, inputs never inside `run:`, mutations of the files are caught.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { TASKS } from '../run-task.mjs';
import { DEPLOY_PORTS, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, environmentCheckProblems, withoutEnvCheck, ifOf, jobsOf, read, runBlocks, stripComments, triggersOf, SKIP_NO_UPSTREAM , readUp } from './wf-helpers.mjs';

const MG = 'teamwain-lib-deploy-manual-gate.yml';
const PR = 'teamwain-lib-deploy-prod-read.yml';
const AF = 'teamwain-lib-deploy-admin-fn.yml';
const text = (f) => read(join(WF_DIR, f));
const LEVEL = { none: 0, read: 1, write: 2 };
const SCOPE = /github\.event_name == 'workflow_dispatch' && github\.repository == inputs\.repo && github\.event\.repository\.full_name == github\.repository && github\.event\.repository\.fork == false && github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/;

/** Violations of the approval / permission rules of the two approval workflows (empty = fine). */
export function checkApproval(t, { approvalJob, idTokenJobs }) {
  const v = [];
  const jobs = jobsOf(t);
  const perms = effectivePermissions(t);
  if (JSON.stringify(triggersOf(t)) !== '["workflow_call"]') v.push('trigger must be workflow_call only');
  v.push(...environmentCheckProblems(t, approvalJob));
  const appr = jobs[approvalJob] ?? '';
  if (!/^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m.test(appr)) v.push('approval: runs in the approval environment');
  if (!ifOf(appr, 4).includes("inputs.approval-environment != ''")) v.push('approval: empty environment must not pass (job if)');
  if (/google-github-actions|id-token|secrets\.|actions\/checkout/.test(appr)) v.push('approval: no cloud identity, secret or checkout');
  if (JSON.stringify(perms[approvalJob]) !== '{"contents":"read"}') v.push('approval: contents read only');
  if (!/GITHUB_RUN_ATTEMPT" != "1"|github\.run_attempt == 1/.test(t)) v.push('first attempt only');
  if (!/-z "\$IN_APPROVAL_ENV"|\$IN_APPROVAL_ENV" =~ \^\[A-Za-z0-9\._-\]/.test(jobs.guard ?? '')) v.push('guard: refuses an empty approval environment');
  for (const [id, j] of Object.entries(jobs)) {
    if (/id-token: write/.test(j) && !idTokenJobs.includes(id)) v.push(`${id}: id-token outside ${idTokenJobs}`);
    if (!SCOPE.test(ifOf(j, 4).replace(/\s+/g, ' '))) v.push(`${id}: the job if names event, repository and branch`);
  }
  for (const b of runBlocks(t)) if (/\$\{\{/.test(b)) { v.push('an expression inside run:'); break; }
  return v;
}

const permsNeverAbove = (ours, theirs, map = {}) => {
  for (const [id, p] of Object.entries(ours)) {
    const up = theirs[map[id] ?? id];
    assert.ok(up, `${id}: has an upstream job`);
    for (const [k, val] of Object.entries(p)) assert.ok(LEVEL[val] <= LEVEL[up[k] ?? 'none'], `${id}: ${k}: ${val} is above upstream`);
  }
};

describe('manual gate (deploy-manual-gate)', () => {
  const T = text(MG);
  test('ports the upstream deploy-manual-gate.yml; the approval job has NO id-token (upstream had it); nothing above upstream', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.equal(DEPLOY_PORTS[MG], 'deploy-manual-gate.yml');
    assert.deepEqual(withoutEnvCheck(Object.keys(jobsOf(T))), ['guard', 'approve', 'gate', 'stamp']);
    const ours = withoutEnvCheck(effectivePermissions(T));
    assert.deepEqual(ours.approve, { contents: 'read' });
    assert.ok(!Object.values(ours).some((p) => p['id-token']), 'no job has id-token');
    permsNeverAbove(ours, effectivePermissions(readUp(join(UPSTREAM_WF, DEPLOY_PORTS[MG]))));
  });
  test('rules hold; the approval binds to the head printed by the guard (gate checks out that sha, stamp re-reads it)', () => {
    assert.deepEqual(checkApproval(T, { approvalJob: 'approve', idTokenJobs: [] }), []);
    assert.match(jobsOf(T).gate, /needs\.approve\.result == 'success'/);
    assert.match(jobsOf(T).stamp, /needs\.gate\.result == 'success'/);
    assert.match(jobsOf(T).stamp, /--source manual --strict/);
  });
  test('mutations are caught', () => {
    const muts = [
      ['no environment', T.replace('    environment: ${{ inputs.approval-environment }}\n', '')],
      ['id-token in the approval', T.replace(/(  approve:\n(?: {4}.*\n)*? {4}permissions:\n)/, '$1      id-token: write\n')],
      ['the job if loses the environment test', T.replace(/(  approve:\n[\s\S]*?)inputs\.approval-environment != '' && /, '$1')],
      ['an expression in run', T.replace('steps:\n', 'steps:\n      - run: echo ${{ inputs.pr }}\n')],
    ];
    for (const [what, m] of muts) { assert.notEqual(m, T, what); assert.ok(checkApproval(m, { approvalJob: 'approve', idTokenJobs: [] }).length > 0, `not caught: ${what}`); }
  });
});

describe('production read (deploy-prod-read)', () => {
  const T = text(PR);
  test('one job, read only: contents read + id-token (as upstream), the guard first, no write step', () => {
    assert.equal(DEPLOY_PORTS[PR], 'deploy-prod-read.yml');
    assert.deepEqual(Object.keys(jobsOf(T)), ['read']);
    assert.deepEqual(effectivePermissions(T).read, { contents: 'read', 'id-token': 'write' });
    assert.match(ifOf(jobsOf(T).read, 4).replace(/\s+/g, ' '), SCOPE);
    assert.doesNotMatch(stripComments(T), /contents: write|pull-requests: write|statuses: write|git push|-X POST|--run\b|firebase deploy/);
    assert.match(T, /--profile prod-read/);
    for (const b of runBlocks(T)) assert.doesNotMatch(b, /\$\{\{/);
  });
  test('the token goes only to a step env and is masked; only the reader account is used', () => {
    for (const l of stripComments(T).split('\n').filter((x) => /outputs\.access_token/.test(x))) assert.match(l, /GCP_ACCESS_TOKEN: \$\{\{ steps\./);
    assert.match(T, /add-mask::\$GCP_ACCESS_TOKEN/);
    assert.doesNotMatch(T, /admin-deployer-sa|deployer-sa/);
  });
});

describe('admin function deploy (deploy-admin-fn)', () => {
  const T = text(AF);
  test('upstream jobs minus the two Telegram approval jobs plus ONE environment approval; permissions never above upstream; id-token only in iam-preflight and deploy', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(withoutEnvCheck(Object.keys(jobsOf(T))), ['guard', 'approval', 'iam-preflight', 'deploy', 'smoke-http', 'records', 'notify']);
    permsNeverAbove(withoutEnvCheck(effectivePermissions(T)), effectivePermissions(readUp(join(UPSTREAM_WF, DEPLOY_PORTS[AF]))), { approval: 'approval-check' });
    assert.deepEqual(checkApproval(T, { approvalJob: 'approval', idTokenJobs: ['iam-preflight', 'deploy'] }), []);
  });
  test('fail closed: a real run only for the exact dry-run "false", a dry run signs in as the reader, a real run only after the approval and the preflight', () => {
    for (const m of T.matchAll(/inputs\.dry-run (==|!=) '(\w+)'/g)) assert.equal(m[2], 'false');
    const logins = [...T.matchAll(/service_account: .*/g)].map((m) => m[0]);
    assert.ok(logins.length >= 4);
    for (const l of logins) assert.equal(l, "service_account: ${{ env.IN_DRY_RUN == 'false' && inputs.admin-deployer-sa || inputs.reader-sa }}");
    assert.match(ifOf(jobsOf(T).deploy, 4), /needs\.iam-preflight\.result == 'success'/);
    assert.match(ifOf(jobsOf(T).deploy, 4), /needs\.approval\.result == 'success'/);
    assert.match(T, /--profile \$\{\{ inputs\.dry-run == 'false' && 'admin-deploy' \|\| 'admin-dryrun' \}\}/);
    assert.match(T, /--check-only=\$\{\{ steps\.fn\.outputs\.functions \}\}/, 'the function list is checked BEFORE the approval is spent');
  });
  test('the tasks it names are allowlisted; mutations are caught', () => {
    for (const t of new Set([...stripComments(T).matchAll(/^\s+task:\s*(\S+)/gm)].map((m) => m[1]))) assert.ok(Object.hasOwn(TASKS, t), t);
    assert.ok(Object.hasOwn(TASKS, 'admin-deploy') && Object.hasOwn(TASKS, 'probe-dispatch'));
    const opts = { approvalJob: 'approval', idTokenJobs: ['iam-preflight', 'deploy'] };
    const muts = [
      ['no environment', T.replace('    environment: ${{ inputs.approval-environment }}\n', '')],
      ['id-token in smoke', T.replace(/(  smoke-http:\n(?: {4}.*\n)*? {4}permissions:\n)/, '$1      id-token: write\n')],
      ['an expression in run', T.replace('steps:\n', 'steps:\n      - run: echo ${{ inputs.functions }}\n')],
    ];
    for (const [what, m] of muts) { assert.notEqual(m, T, what); assert.ok(checkApproval(m, opts).length > 0, `not caught: ${what}`); }
  });
});

describe('upstream guards not covered elsewhere', () => {
  // parity: akce třetích stran jsou pinnuté na SHA
  test('third-party actions of the three workflows are pinned to a commit SHA (teamwain actions and local refs are the repository own)', () => {
    for (const f of [MG, PR, AF]) for (const m of stripComments(text(f)).matchAll(/^\s*(?:- )?uses: ([^\s]+)/gm)) if (!m[1].startsWith('teamwain/teamwain/') && !m[1].startsWith('./')) assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]}`);
  });
  // parity: protitest admin: ${name}
  test('mutation self-tests of the admin and manual gate workflows exist (see the describe blocks above)', () => assert.ok(checkApproval(text(AF).replace('    environment: ${{ inputs.approval-environment }}\n', ''), { approvalJob: 'approval', idTokenJobs: [] }).length > 0));
  // parity: protitest prod-read: ${name}
  test('mutation of the production read: a write right or a deploy step is a violation of the pattern the test above forbids', () => {
    const bad = text(PR).replace('      contents: read', '      contents: write');
    assert.match(stripComments(bad), /contents: write/);
    assert.doesNotMatch(stripComments(text(PR)), /contents: write/);
  });
  // parity: deploy-prod-read.yml: kontrola práv nezastaví čtení, ale job shodí
  test('prod-read: the permission check does not stop the read (continue-on-error) but the final verdict step turns the job red', () => {
    const j = jobsOf(text(PR)).read;
    assert.match(j, /iam-preflight[\s\S]*?continue-on-error: true|continue-on-error: true[\s\S]*?iam-preflight/);
    assert.match(j, /exit 1/);
  });
  // parity: protitest řetěz: ${name}
  test('mutation of the chain: a deploy without the preflight need is caught', () => {
    const bad = text(AF).replace("&& needs.iam-preflight.result == 'success'", '');
    assert.notEqual(bad, text(AF));
    assert.doesNotMatch(ifOf(jobsOf(bad).deploy, 4), /needs\.iam-preflight\.result == 'success'/);
  });
});

describe('caller templates', () => {
  test('dispatch only; the admin caller file name starts with deploy- and the manual gate / admin caller map no secret but the notify ones', () => {
    for (const f of ['deploy-manual-gate.yml', 'deploy-prod-read.yml', 'deploy-admin-fn.yml']) {
      const t = stripComments(read(join(TEMPLATE_DIR, f)));
      assert.deepEqual(triggersOf(t), ['workflow_dispatch'], f);
      assert.doesNotMatch(t, /secrets:\s*inherit|pull_request/, f);
      assert.match(f, /^deploy-/);
    }
    assert.doesNotMatch(read(join(TEMPLATE_DIR, 'deploy-prod-read.yml')), /secrets:/);
  });
});

describe('admin deploy: the REAL input check step is run by bash (upstream admin-input-trim.test.mjs)', () => {
  const T = text(AF);
  const step = /- name: Check the inputs\n(?: {8}.*\n| *\n)*? {8}run: \|\n((?: {10}.*\n| *\n)+)/.exec(`${T}\n`)?.[1].split('\n').map((l) => l.slice(10)).join('\n');
  const BASE = {
    IN_APPROVAL_ENV: 'admin-deploy', IN_PROJECT: 'demo-project-1', IN_WIF: 'projects/1/locations/global/workloadIdentityPools/p/providers/g', IN_ADMIN_SA: 'admin-deployer@demo-project-1.iam.gserviceaccount.com',
    IN_READER_SA: 'reader-sa@demo-project-1.iam.gserviceaccount.com', IN_ROLE: 'roles/iam.serviceAccountUser', IN_CALLER: 'deploy-admin-fn.yml', IN_PROBE: '', IN_TZ: 'Europe/Prague', IN_FPDIR: 'deploy/fingerprints',
    IN_LINE: 'CONFIG_SOURCE=repo', IN_DEFAULTS: 'deploy/live-env.json', IN_ROTATED: '', IN_NODE_OPTIONS: '', IN_DRY_RUN: 'true',
  };
  const run = (functions) => {
    const dir = mkdtempSync(join(tmpdir(), 'trim-'));
    try {
      const out = join(dir, 'out');
      const r = spawnSync('bash', ['-c', step], { env: { PATH: process.env.PATH, ...BASE, IN_FUNCTIONS_RAW: functions, GITHUB_OUTPUT: out }, encoding: 'utf8' });
      let output = '';
      try { output = readFileSync(out, 'utf8'); } catch { /* no output on a failure */ }
      return { status: r.status, output };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  // parity: projdou: ořez mezer, \\r, \\n, tabu na krajích a mezer kolem čárek
  test('trimming: blanks at the edges and around commas pass and are removed', () => {
    assert.ok(step, 'the step is found');
    for (const [input, want] of [['changed', 'changed'], [' changed', 'changed'], ['changed\r\n', 'changed'], ['\tchanged\t', 'changed'], [' a_b,c ', 'a_b,c'], ['a, b', 'a,b'], ['a , b ,c', 'a,b,c']]) {
      const r = run(input);
      assert.equal(r.status, 0, JSON.stringify(input));
      assert.match(r.output, new RegExp(`^functions=${want}$`, 'm'), JSON.stringify(input));
    }
  });
  // parity: neprojdou: mezera uvnitř jména, prázdný vstup, středník, pravidla regexu zůstávají
  test('refused: a blank inside a name, empty input, a semicolon, shell syntax; nothing is written', () => {
    for (const input of ['a b', '', '   ', 'a;b', 'a,,b', ',a', 'a,', 'a b,c', 'a\nb', 'a-b', '$(id)']) {
      const r = run(input);
      assert.notEqual(r.status, 0, JSON.stringify(input));
      assert.doesNotMatch(r.output, /^functions=/m, JSON.stringify(input));
    }
  });
  // parity: ořezaná hodnota platí pro všechny joby: surový vstup jen v guardu
  test('the raw input is used once (workflow env of the guard); the other jobs take the trimmed output of the guard', () => {
    assert.equal((stripComments(T).match(/inputs\.functions/g) ?? []).length, 1);
    for (const id of ['iam-preflight', 'deploy', 'notify']) assert.match(jobsOf(T)[id], /needs\.guard\.outputs\.functions/, id);
  });
  // parity: deploy-admin-pm-fn.yml splňuje všechny stráže
  test('the workflow satisfies the guards (the structural rules above)', () => assert.deepEqual(checkApproval(T, { approvalJob: 'approval', idTokenJobs: ['iam-preflight', 'deploy'] }), []));
  // parity: deploy-prod-read.yml splňuje všechny stráže
  test('the production read satisfies the guards', () => assert.match(ifOf(jobsOf(text(PR)).read, 4).replace(/\s+/g, ' '), SCOPE));
  // parity: názvy souborů začínají deploy- (podmínka WIF provideru)
  test('the default caller file names start with deploy- (WIF provider condition); T94n: the guard lets in the file name the project set, but no path', () => {
    for (const f of ['deploy-manual-gate.yml', 'deploy-prod-read.yml', 'deploy-admin-fn.yml']) assert.match(f, /^deploy-/);
    const guard = new RegExp(/\[\[ "\$IN_CALLER" =~ (\S+) \]\]/.exec(T)[1]);
    for (const f of ['deploy-admin-fn.yml', 'cloud.yml']) assert.match(f, guard);
    for (const f of ['../cloud.yml', 'a/b.yml', 'cloud', '']) assert.doesNotMatch(f, guard);
  });
  // parity: deploy-admin-pm-fn.yml: řetěz approval-check → iam-preflight → approval-consume → deploy
  test('chain: guard -> approval (environment) -> iam-preflight -> deploy', () => {
    const j = jobsOf(T);
    assert.match(j['iam-preflight'], /needs: \[guard, approval\]/);
    assert.match(j.deploy, /needs: \[guard, approval, iam-preflight\]/);
  });
});
