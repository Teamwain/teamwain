// T2g1: structure of the reusable workflows (.github/workflows/teamwain-*.yml): triggers, permissions (never more than upstream), pinning,
// secrets by name, repository guard, no shell injection. Text-based on purpose (no YAML parser dependency, like the upstream workflow tests).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { JOB_TIMEOUT_MS } from '#core/security/endpoint-probe-limits.mjs';
import { TASKS } from '../run-task.mjs';
import {
  ACTIONS_DIR, APPROVAL_PORTS, CAPTAIN_PORTS, DEPLOY_ADDED, DEPLOY_PORTS, HEALTH_PORTS, ID_TOKEN_WORKFLOWS, PULL_REQUEST_TARGET, REPO, UPSTREAM_WF, upFind, WF_DIR, actionNames, effectivePermissions, jobName, jobsOf, levelOf, read, reusableFiles, runBlocks, stripComments, triggersOf, usesOf, SKIP_NO_UPSTREAM, readUp } from './wf-helpers.mjs';

/** reusable workflow -> upstream workflow it ports (job ids are kept 1:1). */
const PORTS = {
  'teamwain-lib-pr-tests.yml': 'pr-tests.yml',
  // the upstream manual CI is the one `ci-*` workflow of the import (its file name carries the product identity, which must not appear here)
  'teamwain-lib-ci-manual.yml': upFind(/^ci-.+\.ya?ml$/),
  'teamwain-lib-security-probe.yml': 'security-probe.yml',
  'teamwain-lib-fingerprints-check.yml': 'fingerprints-check.yml',
  'teamwain-lib-prompt-label-sync.yml': 'prompt-label-sync.yml',
};
/** T4e: the canary and the branch cleanup (rules: ops-workflows.test.mjs) */
const OPS_PORTS = { 'teamwain-lib-canary.yml': 'canary.yml', 'teamwain-lib-branches-cleanup.yml': 'branches-cleanup.yml' };
const wf = (f) => read(join(WF_DIR, f));
/** the T2g1 files; the captain files (T2g2a) have their own rules in captain.test.mjs, the approval files (T2g2b) in ship.test.mjs */
const T2G1 = Object.keys(PORTS);
const ALL_PORTS = { ...PORTS, ...CAPTAIN_PORTS, ...APPROVAL_PORTS, ...HEALTH_PORTS, ...DEPLOY_PORTS, ...OPS_PORTS };

describe('reusable workflows: set and triggers', () => {
  test('exactly the ported workflows exist (nothing the upstream does not have)', { skip: SKIP_NO_UPSTREAM }, () => {
    assert.deepEqual(reusableFiles(), Object.keys(ALL_PORTS).sort());
    for (const up of Object.values(ALL_PORTS)) assert.ok(existsSync(join(UPSTREAM_WF, up)), `upstream ${up} exists in the import`);
  });
  test('every reusable workflow is workflow_call only (the trigger lives in the caller template)', () => {
    for (const f of reusableFiles()) assert.deepEqual(triggersOf(wf(f)), ['workflow_call'], f);
  });
  test('job ids of the port are the upstream job ids', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const [f, up] of Object.entries(PORTS)) {
      const ours = Object.keys(jobsOf(wf(f)));
      const theirs = Object.keys(jobsOf(readUp(join(UPSTREAM_WF, up))));
      assert.deepEqual(ours.sort(), theirs.sort(), f);
    }
  });
});

describe('reusable workflows: permissions and secrets', () => {
  test('permissions of every job are at most the upstream ones (never more)', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const [f, up] of Object.entries(ALL_PORTS)) {
      const ours = effectivePermissions(wf(f));
      const theirs = effectivePermissions(readUp(join(UPSTREAM_WF, up)));
      for (const [job, perms] of Object.entries(ours)) {
        assert.ok(!('*' in perms), `${f}/${job}: no blanket permissions (read-all / write-all)`);
        const upJob = DEPLOY_ADDED[f]?.[job] ?? job; // a job the port adds (T2g4b3w `approval`) may not exceed the upstream job it replaces
        for (const [scope, level] of Object.entries(perms)) {
          assert.ok(levelOf(level) <= levelOf(theirs[upJob]?.[scope] ?? 'none'), `${f}/${job}: ${scope}: ${level} is more than upstream (${theirs[upJob]?.[scope] ?? 'none'})`);
        }
      }
    }
  });
  test('no secrets: inherit, no pull_request_target (except the two upstream ones, ship.test.mjs), no id-token (except the deploy workflow), no write-all, no workflow-level write', () => {
    for (const f of reusableFiles()) {
      const code = stripComments(wf(f));
      if (T2G1.includes(f)) assert.doesNotMatch(code, /secrets:\s*inherit/, f); // the captain chain keeps `inherit` where upstream has it (captain.test.mjs)
      if (!PULL_REQUEST_TARGET.includes(f)) assert.doesNotMatch(code, /pull_request_target/, f);
      if (!ID_TOKEN_WORKFLOWS.includes(f)) assert.doesNotMatch(code, /id-token/, f); // the deploy workflow asks for it in two jobs only (deploy-functions.test.mjs)
      assert.doesNotMatch(code, /write-all|read-all/, f);
      const top = code.split('\njobs:')[0];
      assert.doesNotMatch(top, /^permissions:\n(?:\s+[a-z-]+: \w+\n)*\s+[a-z-]+: write/m, `${f}: no write at the workflow level`);
    }
  });
  test('secrets are only declared (by name) in the probe workflow and only read there', () => {
    for (const f of T2G1) {
      const code = stripComments(wf(f));
      const reads = [...code.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]);
      if (f === 'teamwain-lib-security-probe.yml') {
        assert.deepEqual([...new Set(reads)].sort(), ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
        for (const n of reads) assert.match(code, new RegExp(`\\n {6}${n}:\\n {8}required: false`), `${n} is declared under workflow_call.secrets`);
      } else {
        assert.deepEqual(reads, [], `${f} reads no secret`);
        assert.doesNotMatch(code, /\n {4}secrets:/, `${f} declares no secret`);
      }
    }
  });
  test('only the probe job uses an environment and its secrets go to one step only', () => {
    for (const f of T2G1) {
      const jobs = jobsOf(wf(f));
      for (const [id, block] of Object.entries(jobs)) {
        const hasEnv = /^ {4}environment:/m.test(block);
        assert.equal(hasEnv, f === 'teamwain-lib-security-probe.yml' && id === 'probe', `${f}/${id}`);
      }
    }
    const probe = jobsOf(wf('teamwain-lib-security-probe.yml')).probe;
    assert.equal([...probe.matchAll(/secrets\.\w+/g)].length, 3, 'the three secrets appear once each, in the probe step env');
    assert.match(probe, /uses: teamwain\/teamwain\/actions\/run-task@[^\n]*\n {8}env:\n {10}TELEGRAM_BOT_TOKEN:/);
  });
});

describe('reusable workflows: pinning, guards, injection', () => {
  test('third-party actions are pinned to a full SHA; teamwain actions all use ONE ref (tag vN or a full SHA)', () => {
    const teamwainRefs = new Set();
    for (const f of reusableFiles()) {
      for (const u of usesOf(wf(f))) {
        const [path, ref] = u.split('@');
        if (path.startsWith('teamwain/teamwain/actions/')) { teamwainRefs.add(ref); assert.ok(actionNames().includes(path.split('/').pop()), `${f}: action ${path} exists`); }
        else if (path.startsWith('teamwain/teamwain/.github/workflows/')) { teamwainRefs.add(ref); assert.ok(reusableFiles().includes(path.split('/').pop()), `${f}: nested workflow ${path} exists`); }
        else assert.match(ref ?? '', /^[0-9a-f]{40}$/, `${f}: ${u} must be pinned to a full SHA`);
      }
    }
    assert.equal(teamwainRefs.size, 1, `one ref for all teamwain actions: ${[...teamwainRefs]}`);
    assert.match([...teamwainRefs][0], /^(v\d+|[0-9a-f]{40})$/);
  });
  test('every job is guarded by project.repo and takes the runner from the caller (runners.* as JSON)', () => {
    for (const f of T2G1) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        if (id === 'issue') continue; // runs only after the guarded probe job (needs)
        assert.match(block, /^ {4}if: .*github\.repository == inputs\.repo/m, `${f}/${id}: repository guard`);
        assert.match(block, /^ {4}runs-on: \$\{\{ fromJSON\(inputs\.runs-on\) \}\}/m, `${f}/${id}: runner from inputs`);
      }
      assert.match(stripComments(wf(f)), /runs-on:\s*\$\{\{ fromJSON\(inputs\.runs-on\) \}\}/, f);
      assert.doesNotMatch(stripComments(wf(f)), /^ {4}runs-on:[ \t]*(?!\$\{\{)\S/m, `${f}: no hard-coded runner label`);
    }
  });
  test('no expression is interpolated into a shell script (inputs and event data go through env)', () => {
    for (const f of reusableFiles()) {
      for (const body of runBlocks(wf(f))) assert.doesNotMatch(body, /\$\{\{/, `${f}: ${body.split('\n')[0]}`);
    }
  });
  test('checkouts keep no credentials; the PR head is checked out only where upstream does', () => {
    for (const f of reusableFiles()) {
      const code = stripComments(wf(f));
      const checkouts = (code.match(/actions\/checkout@/g) ?? []).length;
      assert.equal((code.match(/persist-credentials: false/g) ?? []).length, checkouts, f);
      const head = /github\.event\.pull_request\.head\.sha/.test(code);
      // review-record reads the head SHA of the event through `env` only (never a checkout of it, see ship.test.mjs); upstream does the same
      assert.equal(head, ['teamwain-lib-pr-tests.yml', 'teamwain-lib-fingerprints-check.yml', 'teamwain-lib-review-record.yml'].includes(f), `${f}: head SHA only in PR tests / fingerprints (checkout) and review-record (env, as upstream)`);
    }
  });
  test('Node 22 only; the install / build commands come from inputs through env', () => {
    assert.match(read(join(ACTIONS_DIR, 'setup', 'action.yml')), /node-version: '22'/);
    for (const f of ['teamwain-lib-pr-tests.yml', 'teamwain-lib-ci-manual.yml']) assert.match(wf(f), /INSTALL_COMMAND: \$\{\{ inputs\.install-command \}\}/);
    assert.match(wf('teamwain-lib-fingerprints-check.yml'), /BUILD_COMMAND: \$\{\{ inputs\.build-command \}\}/);
  });
  test('every task named in a workflow is on the run-task allowlist', () => {
    for (const f of reusableFiles()) for (const m of stripComments(wf(f)).matchAll(/^\s+task:\s*(\S+)/gm)) assert.ok(Object.hasOwn(TASKS, m[1]), `${f}: ${m[1]}`);
  });
});

describe('check names (the names a ruleset can require)', () => {
  const docs = read(join(REPO, 'docs', 'workflows.md'));
  test('job names are unique, never the gate stamp, and listed in docs/workflows.md', () => {
    const seen = new Set();
    for (const f of reusableFiles()) {
      for (const block of Object.values(jobsOf(wf(f)))) {
        const name = jobName(block);
        assert.ok(name, `${f}: every job has a name`);
        assert.notEqual(name, GATE_CONTEXT);
        assert.ok(!seen.has(name), `duplicate job name ${name}`);
        seen.add(name);
        assert.ok(docs.includes(`\`${name}\``), `docs/workflows.md lists the job "${name}"`);
      }
    }
  });
  test('the probe job timeout equals the job budget of the probe (JOB_TIMEOUT_MS)', () => {
    const probe = jobsOf(wf('teamwain-lib-security-probe.yml')).probe;
    assert.equal(Number(/timeout-minutes:\s*(\d+)/.exec(probe)[1]) * 60_000, JOB_TIMEOUT_MS);
  });
});

// Tests of the upstream workflow YAML, kept under their upstream names (`// parity:`) and re-pointed at the reusable workflow + caller template.
describe('port of upstream workflow tests (prompt-label-sync)', () => {
  const ls = stripComments(wf('teamwain-lib-prompt-label-sync.yml'));
  const tpl = stripComments(read(join(REPO, 'templates', 'workflows', 'prompt-label-sync.yml')));
  const sweep = jobsOf(wf('teamwain-lib-prompt-label-sync.yml')).sweep;
  const sync = jobsOf(wf('teamwain-lib-prompt-label-sync.yml')).sync;
  // parity: schedule neděle + workflow_dispatch s dry_run ano/ne (výchozí ano), jen potřebná oprávnění, checkout masteru
  test('workflow_dispatch s dry_run ano/ne (výchozí ano), jen potřebná oprávnění, checkout masteru', () => {
    assert.doesNotMatch(tpl, /schedule:/, 'T107B: neděli hlídá noční úloha (core/ops/nightly-plan.mjs)');
    assert.match(tpl, /workflow_dispatch:\n {4}inputs:\n {6}dry_run:[\s\S]*options: \['yes', 'no'\]\n {8}default: 'yes'/);
    assert.doesNotMatch(ls + tpl, /pull_request_target/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-prompt-label-sync.yml')).sweep, { contents: 'write', issues: 'write', 'pull-requests': 'read' });
    assert.match(sweep, /ref: \$\{\{ inputs\.default-branch \}\}/);
    assert.match(sweep, /task: repo-sweep/);
    assert.doesNotMatch(sweep, /task: label-sync/);
    assert.doesNotMatch(sweep, /\$\{\{\s*github\.event\.(pull_request|issue)/);
  });
  // parity: schedule je nanečisto, dokud vars.UKLID_SWEEP_OSTRE != ano
  test('schedule je nanečisto, dokud vars.UKLID_SWEEP_OSTRE != ano', () => {
    assert.match(read(join(REPO, 'templates', 'workflows', 'teamwain-nightly.yml')), /sweep-live: \$\{\{ vars\.__SWEEP_LIVE_VARIABLE__ == 'yes' && 'true' \|\| 'false' \}\}/);
    assert.match(read(join(REPO, '.github', 'workflows', 'teamwain-lib-nightly.yml')), /DRY_RUN: \$\{\{ inputs\.sweep-live == 'true' && [^\n]* && 'false' \|\| 'true' \}\}/);
    assert.match(read(join(REPO, 'scripts', 'workflows', 'repo-sweep.mjs')), /env\.DRY_RUN !== 'false'/); // review PR #82: fail closed
  });
  // parity: pull_request closed na master, jen merged, jen issues: write, bez kódu z PR
  test('pull_request closed na master, jen merged, jen issues: write, bez kódu z PR', () => {
    assert.match(tpl, /\non:\n {2}pull_request:\n {4}types: \[closed\]\n {4}branches: \[__DEFAULT_BRANCH__\]\n {2}workflow_dispatch:/);
    assert.doesNotMatch(ls + tpl, /pull_request_target/);
    assert.match(ls, /github\.event\.pull_request\.merged == true/);
    assert.match(ls, /permissions: \{\}/);
    assert.deepEqual(effectivePermissions(wf('teamwain-lib-prompt-label-sync.yml')).sync, { contents: 'read', issues: 'write' });
    assert.doesNotMatch(sync, /pull-requests: write|contents: write|id-token/);
    assert.doesNotMatch(ls, /pull-requests: write|id-token/);
    assert.match(sync, /ref: \$\{\{ inputs\.default-branch \}\}/, 'checkout of the default branch only');
    assert.doesNotMatch(ls, /pull_request\.head|head\.sha|head\.ref/, 'no PR head');
    assert.doesNotMatch(ls, /\$\{\{\s*github\.event\.pull_request\.(body|title)/, 'PR text is never put into steps (the script reads the event from a file)');
    assert.match(ls, /persist-credentials: false/);
  });
});

describe('package.json scripts (T2d1/T2d2 left them for this step)', () => {
  const scripts = JSON.parse(read(join(REPO, 'package.json'))).scripts;
  test('the security gates, the self-check and the two CI gates of this step have an npm script that points at an existing file', () => {
    for (const name of ['secret-scan', 'endpoint-scan', 'endpoint-probe', 'deps-audit', 'semgrep-run', 'workflow-diff-guard', 'self-check', 'registry-check', 'verify-records']) {
      const m = /^node (\S+\.mjs)$/.exec(scripts[name] ?? '');
      assert.ok(m, `${name} is a plain node call`);
      assert.ok(existsSync(join(REPO, m[1])), `${name}: ${m[1]} exists`);
    }
  });
});
