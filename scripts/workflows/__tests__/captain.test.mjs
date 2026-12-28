// T2g2a: structure of the captain reusable workflows (teamwain-captain, -captain-after, -ship-one, -b-request): explicit events, permissions never above upstream,
// secrets only where upstream reads them, environments from inputs, fail-closed switches, repository guard, run-task coverage of every upstream CLI call.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { TASKS, ARG_RE } from '../run-task.mjs';
import { check } from '../../../core/train/bin/assume-ready-guard.mjs';
import {
  ACTIONS_DIR, CAPTAIN_OMITTED, CAPTAIN_PORTS, REPO, TEMPLATE_DIR, UPSTREAM_WF, WF_DIR, effectivePermissions, jobName, jobsOf, read, runBlocks, stripComments, usesOf, SKIP_NO_UPSTREAM, readUp } from './wf-helpers.mjs';

const wf = (f) => read(join(WF_DIR, f));
const up = (f) => readUp(join(UPSTREAM_WF, CAPTAIN_PORTS[f]));
const files = Object.keys(CAPTAIN_PORTS);
const cmdOnly = stripComments;
/** The `run: |` script of the gate-run action, dedented. */
function extractGateScript() {
  const lines = read(join(ACTIONS_DIR, 'gate-run', 'action.yml')).split('\n');
  const i = lines.findIndex((l) => /^ {6}run: \|$/.test(l));
  return lines.slice(i + 1).map((l) => l.replace(/^ {8}/, '')).join('\n').replace(/^set -eo pipefail\n/, '');
}
const EVENT = /\(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\)/;

/** secret names read by a job block: `${{ secrets.X }}` */
const secretsIn = (block) => [...new Set([...stripComments(block).matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]))].sort();
/** upstream secret name -> name in the port */
const MAP = { RELEASE_APPROVAL_HMAC_KEY: 'APPROVAL_HMAC_KEY', CAPTAIN_WORKFLOWS_TOKEN: 'WORKFLOWS_TOKEN', TELEGRAM_BOT_TOKEN: 'NOTIFY_BOT_TOKEN', TELEGRAM_CHAT_ID: 'NOTIFY_CHAT_ID', FACTORY_EVENT_HMAC: 'EVENT_HMAC', DOCS_VERIFY_TOKEN: 'DOCS_VERIFY_TOKEN' };

describe('captain workflows: jobs and events', () => {
  test('job ids are the upstream job ids, minus the jobs that belong to a later step (none left since T34)', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) {
      const theirs = Object.keys(jobsOf(up(f))).filter((j) => !(CAPTAIN_OMITTED[f] ?? []).includes(j));
      const ours = Object.keys(jobsOf(wf(f)));
      assert.deepEqual(ours.sort(), theirs.sort(), f);
    }
  });
  test('workflow_call only; every job has an explicit event condition and the repository guard (nothing runs for `pull_request` or any other event)', () => {
    for (const f of files) {
      assert.match(stripComments(wf(f)), /^on:\n {2}workflow_call:/m, f);
      assert.doesNotMatch(stripComments(wf(f)), /pull_request_target|\n {2}(push|pull_request|schedule|workflow_dispatch):/, f);
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        const cond = /^ {4}if: (.*)$/m.exec(block)?.[1] ?? '';
        assert.match(cond, EVENT, `${f}/${id}: explicit events (schedule / workflow_dispatch of the caller)`);
        assert.match(cond, /github\.repository == inputs\.repo/, `${f}/${id}: repository guard`);
      }
    }
  });
  test('the teamwain uses: inside the chain all point at the same ref as the actions (one ref everywhere); nested depth stays within the GitHub limit', () => {
    const refs = new Set();
    for (const f of files) for (const u of usesOf(wf(f))) if (u.startsWith('teamwain/teamwain/')) refs.add(u.split('@')[1]);
    assert.deepEqual([...refs], ['v0']);
    const nested = { 'teamwain-lib-captain.yml': ['teamwain-captain-after.yml'], 'teamwain-captain-after.yml': ['teamwain-ship-one.yml', 'teamwain-b-request.yml', 'teamwain-batch.yml', 'teamwain-lib-newfn-request.yml'], 'teamwain-ship-one.yml': [], 'teamwain-b-request.yml': [], 'teamwain-batch.yml': ['teamwain-batch-gate.yml'], 'teamwain-batch-gate.yml': [], 'teamwain-lib-newfn-request.yml': [] };
    const depth = (f) => 1 + Math.max(0, ...nested[f].map(depth));
    for (const f of files) {
      const callees = usesOf(wf(f)).filter((u) => u.includes('/.github/workflows/')).map((u) => u.split('/').pop().split('@')[0]);
      assert.deepEqual([...new Set(callees)].sort(), [...nested[f]].sort(), `${f}: nested calls`);
    }
    assert.ok(depth('teamwain-lib-captain.yml') + 1 <= 10, 'caller + chain depth <= 10 (GitHub limit)');
    const calls = usesOf(wf('teamwain-captain-after.yml')).filter((u) => u.includes('/.github/workflows/')).length;
    assert.ok(calls <= 50, `workflow calls per run (${calls}) <= 50`);
  });
  test('job names are unique over all reusable workflows, never the gate stamp', () => {
    const seen = new Set();
    for (const f of readdirSync(WF_DIR).filter((x) => /^teamwain-/.test(x))) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        const n = jobName(block); assert.ok(n, `${f}/${id} has a name`); assert.notEqual(n, GATE_CONTEXT); assert.ok(!seen.has(n), `duplicate ${n}`); seen.add(n);
      }
    }
  });
});

describe('captain workflows: permissions', () => {
  test('top level `permissions: {}` as upstream; no write-all / id-token', () => {
    for (const f of files) {
      assert.match(stripComments(wf(f)), /^permissions: \{\}$/m, f);
      assert.doesNotMatch(stripComments(wf(f)), /write-all|read-all|id-token/, f);
    }
  });
  test('permissions of every job equal the upstream ones (never more) - job by job', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) {
      const ours = effectivePermissions(wf(f)); const theirs = effectivePermissions(up(f));
      for (const [job, perms] of Object.entries(ours)) assert.deepEqual(perms, theirs[job], `${f}/${job}`);
    }
  });
  test('the gate job has contents: read only, no environment and no secret; PR code runs nowhere else', () => {
    const gate = jobsOf(wf('teamwain-ship-one.yml')).gate;
    assert.deepEqual(effectivePermissions(wf('teamwain-ship-one.yml')).gate, { contents: 'read' });
    assert.doesNotMatch(gate, /environment:|secrets\.|github\.token|GH_TOKEN/);
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      if (!(['teamwain-ship-one.yml', 'teamwain-batch-gate.yml'].includes(f) && id === 'gate')) assert.doesNotMatch(block, /actions\/gate-run|pull_request\.head|head\.sha/, `${f}/${id}: no PR code`);
    }
  });
});

describe('captain workflows: secrets and environments', () => {
  // job -> secrets it may read (the upstream secrets of that job, in port names)
  const ALLOWED = {
    'teamwain-lib-captain.yml': { guard: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'] },
    'teamwain-captain-after.yml': { report: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'] },
    'teamwain-ship-one.yml': {
      verify: ['APPROVAL_HMAC_KEY'], prepare: ['DOCS_VERIFY_TOKEN'], prepare_wf: ['DOCS_VERIFY_TOKEN', 'WORKFLOWS_TOKEN'],
      await_wf: ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'],
    },
    'teamwain-b-request.yml': { request: ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'] },
    // T2g3a: the approval key only in verify; the workflows token only in push_wf and finish (as upstream); the gates read no secret at all.
    'teamwain-batch.yml': {
      verify: ['APPROVAL_HMAC_KEY'], push_wf: ['WORKFLOWS_TOKEN'], finish: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID', 'WORKFLOWS_TOKEN'], report: ['EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID'],
    },
    'teamwain-batch-gate.yml': {},
  };
  test('a secret is read only in the jobs where upstream reads it (the approval HMAC key never in the captain, the gate or the window; the workflows token only in prepare_wf)', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of files) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        assert.deepEqual(secretsIn(block), [...(ALLOWED[f][id] ?? [])].sort(), `${f}/${id}`);
        // the upstream job reads at least what the port reads (mapped names): the port never adds a secret
        const theirs = [...new Set([...stripComments(jobsOf(up(f))[id] ?? '').matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => MAP[m[1]] ?? m[1]))];
        for (const s of secretsIn(block)) assert.ok(theirs.includes(s), `${f}/${id}: upstream does not read ${s} here`);
      }
    }
    const all = files.map((f) => stripComments(wf(f))).join('\n');
    // exactly the jobs of upstream: prepare_wf (ship-one), push_wf and finish (batch); never the captain, the gate or the window
    assert.equal([...all.matchAll(/secrets\.WORKFLOWS_TOKEN/g)].length, 3, 'the workflows token appears in prepare_wf, push_wf and finish only');
  });
  test('secrets reach steps through the env of one step only, never the whole job env, never an expression in run:', () => {
    for (const f of files) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        if (!secretsIn(block).length) continue;
        assert.doesNotMatch(block, /^ {6}env:/m, `${f}/${id}: no job-level env with secrets`);
        assert.doesNotMatch(block, /^ {4}env:/m, `${f}/${id}: no job-level env`);
      }
      for (const body of runBlocks(wf(f))) assert.doesNotMatch(body, /\$\{\{/, f);
    }
  });
  test('environments come from inputs (names.environment / names.notifyEnvironment); jobs with the workflows environment run on GitHub-hosted runners only', () => {
    const want = { 'teamwain-lib-captain.yml/guard': 'notify-environment', 'teamwain-captain-after.yml/report': 'notify-environment', 'teamwain-ship-one.yml/verify': 'workflows-environment', 'teamwain-ship-one.yml/prepare_wf': 'workflows-environment', 'teamwain-ship-one.yml/await_wf': 'workflows-environment', 'teamwain-batch.yml/verify': 'workflows-environment', 'teamwain-batch.yml/push_wf': 'workflows-environment', 'teamwain-batch.yml/finish': 'workflows-environment', 'teamwain-batch.yml/report': 'notify-environment', 'teamwain-b-request.yml/request': 'workflows-environment' };
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const env = /^ {4}environment: (.+)$/m.exec(block)?.[1];
      const key = `${f}/${id}`;
      if (key in want) assert.equal(env, `\${{ inputs.${want[key]} }}`, key); else assert.equal(env, undefined, `${key}: no environment`);
      if (env && want[key] === 'workflows-environment') assert.match(block, /^ {4}runs-on: (?:\$\{\{ fromJSON\(inputs\.runs-on-(?:light|hosted)\) \}\})$/m, `${key}: hosted`);
    }
    const c = read(join(REPO, 'core', 'train', 'names.mjs'));
    assert.match(c, /notifyEnvironment: 'factory-secrets'/);
  });
  test('secrets: inherit only on the captain chain `uses:` jobs where upstream has it; the template maps names (see templates test)', { skip: SKIP_NO_UPSTREAM }, () => {
    for (const f of ['teamwain-lib-captain.yml', 'teamwain-captain-after.yml']) {
      for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
        if (!/^ {4}uses:/m.test(block)) continue;
        assert.match(block, /^ {4}secrets: inherit$/m, `${f}/${id}`);
        assert.match(jobsOf(up(f))[id], /^ {4}secrets: inherit$/m, `${f}/${id}: upstream has inherit here too`);
      }
    }
    for (const f of ['teamwain-ship-one.yml', 'teamwain-b-request.yml', 'teamwain-batch.yml', 'teamwain-batch-gate.yml']) assert.doesNotMatch(stripComments(wf(f)), /secrets: inherit/);
    assert.doesNotMatch(stripComments(read(join(TEMPLATE_DIR, 'captain.yml'))), /inherit/);
  });
});

describe('captain workflows: switches fail closed, runners, run-task coverage', () => {
  test('dry run: live only for schedule or the exact value false; assume_ready only with a dry run', () => {
    const c = wf('teamwain-lib-captain.yml');
    assert.match(c, /if \[ "\$EVENT" = schedule \] \|\| \[ "\$DRY_INPUT" = false \]; then echo "dry=false"/);
    assert.match(c, /if \[ "\$EVENT" != schedule \] && \[ "\$DRY_INPUT" != false \]; then echo "busy=false"/);
    assert.doesNotMatch(c, /DRY_INPUT" = true/);
    assert.deepEqual([check({ EVENT: 'workflow_dispatch', ASSUME: 'true', DRY_RUN: 'false' }).ok, check({ EVENT: 'workflow_dispatch', ASSUME: 'true', DRY_RUN: 'yes' }).ok, check({ EVENT: 'workflow_dispatch', ASSUME: 'true', DRY_RUN: '' }).ok], [false, false, false]);
    assert.deepEqual([check({ EVENT: 'workflow_dispatch', ASSUME: 'true', DRY_RUN: 'true' }).ok, check({ EVENT: 'workflow_dispatch', ASSUME: 'false', DRY_RUN: 'false' }).ok, check({ EVENT: 'schedule', ASSUME: 'true', DRY_RUN: 'false' }).ok], [true, true, true]);
    assert.match(c, /name: assume_ready safeguard[\s\S]*task: assume-ready-guard/);
    assert.match(c, /ASSUME: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.assume-ready \|\| 'false' \}\}/);
    assert.match(c, /inputs\.assume-ready == 'true' && '--assume-ready'/);
  });
  test('the watched workflows (window, ship-workflows) and the captain file name come from inputs, not from literals; they are validated', () => {
    const c = stripComments(wf('teamwain-lib-captain.yml'));
    assert.doesNotMatch(c, /release-window|release-ship-workflows|release-captain|teamwain-window|teamwain-lib-ship-workflows\.yml\b(?!.*inputs)/);
    assert.match(c, /WATCHED: \$\{\{ inputs\.window-workflow \}\} \$\{\{ inputs\.ship-workflows \}\}/);
    assert.match(c, /case "\$WATCHED" in \*\[!A-Za-z0-9\._\\ -\]\*\|' '\*\)/);
    assert.match(c, /WORKFLOW_FILE_INPUT: \$\{\{ inputs\.captain-workflow \}\}/);
  });
  test('no concurrency / run-name in the reusable files (the caller owns them: the same group in caller and callee would block the run); the plan never turns the batch mode on', () => {
    for (const f of files) assert.doesNotMatch(stripComments(wf(f)), /^concurrency:|^run-name:|\n {4}concurrency:/m, f);
    assert.match(read(join(TEMPLATE_DIR, 'captain.yml')), /concurrency:\n {2}group: release-train\n {2}cancel-in-progress: false/);
    // T2g3a: the plan switches the batch mode on only from the exact value of the repository variable (batch.test.mjs pins the wiring); the new-function request is switched on by its own variable (newfn-train.test.mjs)
    assert.match(stripComments(wf('teamwain-lib-captain.yml')), /vars\.CAPTAIN_BATCH == 'true' && '--batch' \|\| ''/);
    assert.doesNotMatch(stripComments(wf('teamwain-captain-after.yml')), /release-newfn/);
  });
  test('runners: control jobs take runners.control, the gate takes runners.gate; the only literal labels are the GitHub-hosted jobs with an environment', () => {
    for (const f of files) for (const [id, block] of Object.entries(jobsOf(wf(f)))) {
      const r = /^ {4}runs-on: (.+)$/m.exec(block)?.[1];
      if (!r) continue;
      const gate = ['teamwain-ship-one.yml', 'teamwain-batch-gate.yml'].includes(f) && id === 'gate';
      if (/^\$\{\{ fromJSON\(inputs\.(runs-on|gate-runs-on)\) \}\}$/.test(r)) assert.equal(r.includes('gate-runs-on'), gate, `${f}/${id}`);
      else assert.ok(/environment:|prepare\b/.test(block) || id === 'prepare', `${f}/${id}: literal runner only for hosted jobs of PR/secret handling`);
    }
  });
  test('every upstream `node scripts/release/X` call has a run-task task, every task named in the chain exists, every argument fits the run-task allowlist shape', { skip: SKIP_NO_UPSTREAM }, () => {
    const cli = { 'assume-ready-guard': 'assume-ready-guard', 'window-guard': 'window-guard', 'captain-plan': 'captain-plan', 'captain-workflows': 'captain-workflows', 'captain-review': 'captain-review', 'captain-prepare': 'captain-prepare', 'gate-classify': 'gate-classify', 'gate-stamp': 'gate-stamp', 'captain-finish': 'captain-finish', 'wf-veto-verify': 'wf-veto-verify', 'captain-approval': 'captain-approval', 'captain-b-approval': 'captain-b-approval', 'captain-report': 'captain-report', 'after-merge': 'after-merge', 'batch-prepare': 'batch-prepare', 'batch-push-wf': 'batch-push-wf', 'batch-decide': 'batch-decide', 'batch-finish': 'batch-finish', 'batch-report': 'batch-report' };
    const called = new Set();
    for (const f of files) for (const m of stripComments(up(f)).matchAll(/node scripts\/release\/([a-z-]+)\.mjs/g)) called.add(m[1]);
    for (const c of called) { assert.ok(cli[c], `upstream calls ${c}: add it to this map`); assert.ok(Object.hasOwn(TASKS, cli[c]), `task ${cli[c]}`); }
    const named = new Set();
    for (const f of files) for (const m of stripComments(wf(f)).matchAll(/^\s+task:\s*(\S+)/gm)) named.add(m[1]);
    for (const c of called) assert.ok(named.has(cli[c]), `the port calls ${cli[c]}`);
    for (const t of named) assert.ok(Object.hasOwn(TASKS, t), t);
    for (const f of files) for (const m of stripComments(wf(f)).matchAll(/^\s+args:\s*(.+)$/gm)) {
      const sample = m[1].replace(/\$\{\{.*?\}\}/g, 'x1').split(/\s+/).filter(Boolean);
      for (const a of sample) assert.match(a, ARG_RE, `${f}: ${a}`);
    }
  });
  test('actions in the chain exist (gate-run is the one new action) and the gate-run action keeps the digest, the root-owned Node and the cleaned shell', () => {
    assert.ok(readdirSync(ACTIONS_DIR).includes('gate-run'));
    const a = read(join(ACTIONS_DIR, 'gate-run', 'action.yml'));
    assert.match(a, /\[ "\$\(gate_digest\)" = "\$SUM" \]/);
    assert.match(a, /exit 5/);
    assert.match(a, /RUNNER_ENVIRONMENT:-\}" = github-hosted/);
    assert.match(a, /shell: \/usr\/bin\/env -u BASH_ENV -u ENV -u NODE_OPTIONS -u LD_PRELOAD -u LD_LIBRARY_PATH bash --noprofile --norc -eo pipefail \{0\}/);
    assert.ok(a.indexOf('INSTALL_COMMAND" ]') < a.indexOf('"$(gate_digest)" = "$SUM"'), 'the digest is verified AFTER the install / prepare commands');
    assert.ok(a.indexOf('mktemp -d') < a.indexOf('INSTALL_COMMAND" ]'), 'the trusted copy is made BEFORE any PR-controlled step');
  });

  // Review of PR #84 (round 2). O1: the checks list must come from the trusted project data, never from the PR checkout.
  // parity: (e) workflowy: runner z masteru (mktemp, otisk, node) před cache; --prepare, ověření otisku a runner v check:full (poslední krok)
  // parity: (f) uzávěr importů runneru (a v merge-pr.sh i gate-stamp.mjs) leží celý v cestách, které git archive vytahuje
  test('O1: gate-run takes config and checks list from the default branch (trusted-project, inside the digest) and runs the checks in the PR tree', () => {
    const a = cmdOnly(read(join(ACTIONS_DIR, 'gate-run', 'action.yml')));
    assert.match(a, /run-task\.mjs" trusted-project --ref "refs\/remotes\/origin\/\$DEFAULT_BRANCH" --dest "\$TRUSTED\/project"/);
    assert.match(a, /TEAMWAIN_PROJECT_ROOT="\$TRUSTED\/project" "\$NODE" "\$TRUSTED\/scripts\/workflows\/run-task\.mjs" local-checks .*"\$\{flags\[@\]\}"/);
    assert.match(a, /flags=\(--full --gate --root "\$PWD" /);
    assert.doesNotMatch(a, /TEAMWAIN_PROJECT_ROOT="\$PWD"/, 'the PR checkout is never the project data of the gate');
    assert.ok(a.indexOf('trusted-project --ref') < a.indexOf('SUM=$(gate_digest)'), 'the project data are unpacked before the digest is taken');
    assert.ok(a.indexOf('trusted-project --ref') < a.indexOf('INSTALL_COMMAND" ]'), 'and before any PR-controlled step');
    // closure of the trusted copy: the whole directories the runner and its `#core` / `#adapters` imports live in
    assert.match(a, /tar -cf - core adapters schemas scripts\/workflows package\.json/);
    assert.match(read(join(WF_DIR, 'teamwain-ship-one.yml')), /gate-run@v0\n\s+with:\n\s+default-branch: \$\{\{ inputs\.default-branch \}\}/);
  });
  // O2: Node and sudo on a GitHub-hosted runner.
  test('O2: the digest covers the Node binary; prepare-command on a GitHub-hosted runner is an error', () => {
    const a = cmdOnly(read(join(ACTIONS_DIR, 'gate-run', 'action.yml')));
    assert.match(a, /gate_digest\(\) \{ \{ trusted_digest "\$TRUSTED"; sha256sum -- "\$\(\/usr\/bin\/readlink -f -- "\$NODE"\)"; \}/);
    const hosted = a.slice(a.indexOf('= github-hosted'), a.indexOf('else\n          echo "::error::a self-hosted'));
    assert.match(hosted, /\[ -z "\$PREPARE_COMMAND" \] \|\| \{ echo "::error::prepare-command is not allowed on a GitHub-hosted runner[^}]*exit 1; \}/);
    assert.ok(hosted.indexOf('PREPARE_COMMAND') < hosted.indexOf('NODE="$(command -v node)"'), 'refused before the PATH Node is taken');
  });
  test('O2 behaviour: on a GitHub-hosted runner prepare-command fails (exit 1) before it runs; a self-hosted runner without node-path still fails closed', () => {
    const script = extractGateScript();
    const run = (env) => spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    const tmp = mkdtempSync(join(tmpdir(), 'gate-run-o2-'));
    try {
      const marker = join(tmp, 'ran');
      const base = { RUNNER_TEMP: tmp, ACTION_ROOT: join(ACTIONS_DIR, 'gate-run'), DEFAULT_BRANCH: 'main', GATE_KIND: 'code', INSTALL_COMMAND: '', NODE_PATH_INPUT: '' };
      const hosted = run({ ...base, RUNNER_ENVIRONMENT: 'github-hosted', PREPARE_COMMAND: `touch ${marker}` });
      assert.equal(hosted.status, 1, hosted.stdout + hosted.stderr);
      assert.match(hosted.stdout, /prepare-command is not allowed on a GitHub-hosted runner/);
      assert.ok(!existsSync(marker), 'prepare-command did not run');
      const selfHosted = run({ ...base, RUNNER_ENVIRONMENT: 'self-hosted', PREPARE_COMMAND: '' });
      assert.equal(selfHosted.status, 1, selfHosted.stdout + selfHosted.stderr);
      assert.match(selfHosted.stdout, /needs node-path/);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
});

// Port fix (review PR #84, round 2): a tag named `origin/<default>` would shadow the short ref (git prefers refs/tags) — upstream archives refs/remotes/origin/master.
test('round 2: gate-run takes the trusted project data from the fully qualified refs/remotes/origin/<default>', () => {
  const src = read(join(ACTIONS_DIR, 'gate-run', 'action.yml'));
  assert.match(src, /trusted-project --ref "refs\/remotes\/origin\/\$DEFAULT_BRANCH"/);
  assert.doesNotMatch(src, /--ref "origin\//);
});
