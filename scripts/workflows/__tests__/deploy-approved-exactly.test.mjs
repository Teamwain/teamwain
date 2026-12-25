// T94q (#1008): "nothing more than what was approved" over the real workflow files: the environment is checked before the approval in every deploy workflow, and what is deployed is the commit of the run.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENV_CHECK_JOB, TEMPLATE_DIR, WF_DIR, effectivePermissions, environmentCheckProblems, evalIf, ifOf, jobsOf, ownEvent, permissionsAt, read, stripComments } from './wf-helpers.mjs';

const FILES = readdirSync(WF_DIR).filter((f) => /^teamwain-lib-deploy-.*\.yml$/.test(f));
const short = (f) => f.replace('teamwain-lib-deploy-', '').replace('.yml', '');
const text = Object.fromEntries(FILES.map((f) => [short(f), read(join(WF_DIR, f))]));
/** workflow -> the job that names the approval environment. */
const GATED = { 'admin-fn': 'approval', command: 'deploy', 'hosting-rollback': 'rollback', 'manual-gate': 'approve', 'new-fn': 'approval', rules: 'approval' };
/** Caller files from before T94q do not grant `actions: read` here: the job must not ask for it. */
const INHERITS = ['manual-gate', 'new-fn', 'rules'];
const MOVING = /^ {10}ref: \$\{\{ inputs\.default-branch \}\}$/m;
const refsOf = (t) => [...stripComments(t).matchAll(/^ {10}ref: (.+)$/gm)].map((m) => m[1]);

describe('the approval environment is checked before the approval', () => {
  test('every deploy workflow with an approval environment is in the list, and its check is right', () => {
    const named = Object.keys(text).filter((k) => /^ {4}environment: \$\{\{ inputs\.approval-environment \}\}$/m.test(stripComments(text[k])));
    assert.deepEqual(named.sort(), Object.keys(GATED).sort());
    for (const [k, job] of Object.entries(GATED)) assert.deepEqual(environmentCheckProblems(text[k], job), [], k);
  });
  test('a caller without `actions: read` still starts: the library never asks for a right in the three files whose old callers lack it; the new callers grant it', () => {
    for (const k of Object.keys(GATED)) {
      const own = permissionsAt(stripComments(jobsOf(text[k])[ENV_CHECK_JOB]), 4);
      assert.equal(own === null, INHERITS.includes(k), k);
      const rights = Object.values(effectivePermissions(read(join(TEMPLATE_DIR, `deploy-${k}.yml`)))).find((p) => p.actions);
      assert.ok(['read', 'write'].includes(rights?.actions), `${k}: the caller template grants actions`);
      if (INHERITS.includes(k)) for (const [id, p] of Object.entries(effectivePermissions(text[k]))) assert.ok(!('actions' in p), `${k}/${id}: asks for actions, an old caller would not start`);
    }
  });
  test('a dry run needs no environment (the check is skipped); a real run needs it', () => {
    const ctx = { 'github.event_name': 'workflow_dispatch', 'github.repository': 'o/r', 'inputs.repo': 'o/r', ...ownEvent('o/r'), 'github.ref': 'refs/heads/main', 'inputs.default-branch': 'main', 'inputs.approval-environment': 'e' };
    for (const k of Object.keys(GATED)) {
      const cond = ifOf(jobsOf(stripComments(text[k]))[ENV_CHECK_JOB], 4);
      assert.equal(evalIf(cond, { ...ctx, 'inputs.dry-run': 'false' }), true, k);
      if (k !== 'manual-gate') for (const dry of ['true', '', 'False']) assert.equal(evalIf(cond, { ...ctx, 'inputs.dry-run': dry }), false, `${k}: ${dry}`);
    }
  });
  test('mutations of the check are caught', () => {
    for (const [k, job] of Object.entries(GATED)) {
      const t = text[k];
      const muts = {
        'the gated job does not wait': t.replace(/, environment-check\]/, ']'),
        'the job is gone': t.replace('\n  environment-check:\n', '\n  other:\n'),
        'the task is gone': t.replace('task: environment-check', 'task: web-smoke'),
        'a tolerated failure': t.replace('          task: environment-check\n', "          task: environment-check\n          allow-failure: 'true'\n"),
        'more rights': INHERITS.includes(k) ? t.replace(/(\n {2}environment-check:\n[\s\S]*?)\n {4}steps:\n/, '$1\n    permissions:\n      contents: write\n    steps:\n') : t.replace(/(\n {2}environment-check:\n[\s\S]*?)actions: read/, '$1actions: write'),
        'a checkout of the project': t.replace(/(\n {2}environment-check:\n[\s\S]*?\n {6}- uses: teamwain\/teamwain\/actions\/setup@v0\n)/, '$1\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd\n'),
        'a second command': t.replace(/(\n {2}environment-check:\n[\s\S]*?\n {6}- uses: teamwain\/teamwain\/actions\/setup@v0\n)/, '$1\n      - run: npm ci\n'),
        'a longer guard': t.replace(/(\n {2}environment-check:\n[\s\S]*?\n {10}fi\n)/, '$1          npm run build\n'),
        'a second task': t.replace(/(\n {2}environment-check:\n[\s\S]*?\n {6}- uses: teamwain\/teamwain\/actions\/setup@v0\n)/, '$1\n      - uses: teamwain/teamwain/actions/run-task@v0\n        with:\n          task: web-smoke\n'),
        'another condition': t.replace(/(\n {2}environment-check:\n[\s\S]*?)github\.event_name == 'workflow_dispatch'/, "$1github.event_name == 'push'"),
        'the gated job runs after a failure': t.replace(new RegExp(`(\\n {2}${job}:\\n[\\s\\S]*?if: \\$\\{\\{ )`), '$1always() && '),
      };
      if (INHERITS.includes(k)) muts['a job without its own block'] = t.replace(/(\n {2}guard:\n[\s\S]*?)\n {4}permissions:(?: \{\}|(?:\n {6}[a-z-]+: \w+)+)\n/, '$1\n');
      if (INHERITS.includes(k)) muts['a workflow-level block'] = t.replace('\ndefaults:\n', '\npermissions: {}\n\ndefaults:\n');
      for (const [what, m] of Object.entries(muts)) { assert.notEqual(m, t, `${k}: "${what}" changed nothing`); assert.ok(environmentCheckProblems(m, job).length > 0, `${k}: "${what}" was not caught`); }
    }
  });
});

describe('what is deployed is the commit of the run', () => {
  test('rules and hosting-rollback: no job checks out a moving branch', () => {
    for (const k of ['rules', 'hosting-rollback']) {
      assert.ok(refsOf(text[k]).length > 0, k);
      assert.deepEqual([...new Set(refsOf(text[k]))], ['${{ github.sha }}'], k);
    }
  });
  test('no job with a cloud login or a deploy token checks out a moving branch; only the read-only prod-read does', () => {
    for (const [k, t] of Object.entries(text)) for (const [id, block] of Object.entries(jobsOf(stripComments(t)))) {
      if (k !== 'prod-read' && /id-token: write|secrets\[|inputs\.approval-environment \}\}$/m.test(block)) assert.doesNotMatch(block, MOVING, `${k}/${id}`);
    }
  });
  test('deploy-command: the plan the reviewer reads and the deploy are the same commit', () => {
    const jobs = jobsOf(stripComments(text.command));
    for (const id of ['gate', 'deploy']) assert.deepEqual(refsOf(jobs[id]), ['${{ github.sha }}'], id);
  });

  const step = (k, job) => /- name: The checkout is the approved commit\n([\s\S]*?)\n\n/.exec(jobsOf(text[k])[job])?.[1] ?? '';
  test('the check of the commit stands right after the checkout, before the login', () => {
    for (const [k, job] of [['rules', 'deploy'], ['hosting-rollback', 'rollback']]) {
      const block = stripComments(jobsOf(text[k])[job]);
      const [checkout, check, login] = ['actions/checkout@', 'The checkout is the approved commit', 'google-github-actions/auth@'].map((s) => block.indexOf(s));
      assert.ok(checkout > 0 && check > checkout && login > check, k);
    }
  });
  test('the script itself: the approved commit passes; another checkout or another target stops', () => {
    const dir = mkdtempSync(join(tmpdir(), 'approved-'));
    try {
      const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }).stdout.trim();
      git('init', '-q');
      git('commit', '-q', '--allow-empty', '-m', 'approved');
      const approved = git('rev-parse', 'HEAD');
      const other = 'f'.repeat(40);
      const run = (k, job, env) => {
        const body = /run: \|\n([\s\S]*)/.exec(step(k, job))[1].replace(/^ {10}/gm, '');
        return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', body], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } }).status;
      };
      const target = `${approved.slice(0, 12)}-all`;
      assert.equal(run('rules', 'deploy', { GITHUB_SHA: approved, TARGET: target }), 0);
      assert.equal(run('rules', 'deploy', { GITHUB_SHA: other, TARGET: target }), 1, 'the run is about another commit');
      assert.equal(run('rules', 'deploy', { GITHUB_SHA: approved, TARGET: `${'0'.repeat(12)}-all` }), 1, 'another commit was approved');
      assert.equal(run('rules', 'deploy', { GITHUB_SHA: approved, TARGET: '' }), 1);
      assert.equal(run('hosting-rollback', 'rollback', { GITHUB_SHA: approved }), 0);
      assert.equal(run('hosting-rollback', 'rollback', { GITHUB_SHA: other }), 1);
      git('commit', '-q', '--allow-empty', '-m', 'merged during the wait');
      assert.equal(run('rules', 'deploy', { GITHUB_SHA: approved, TARGET: target }), 1, 'the head moved on');
      assert.equal(run('hosting-rollback', 'rollback', { GITHUB_SHA: approved }), 1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
