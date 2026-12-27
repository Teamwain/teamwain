// T2g4b0: the run-task allowlist for the deploy workflow (#103). One entry per CLI the deploy / records / rollback jobs call; no arbitrary script.
// No process is started and nothing touches the network: the script runner of `main` is a fake.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, TASKS, main as runTask, resolveTask } from '../run-task.mjs';

const FIREBASE_BIN = 'adapters/deploy-firebase/bin';
const TRAIN_TASKS = { 'rollback-gate': 'core/train/bin/rollback-gate.mjs', 'window-plan': 'core/train/bin/window-plan.mjs', 'after-run': 'core/train/bin/after-run.mjs', 'records-merge': 'core/train/bin/records-merge.mjs' };
// The bins the issue names (plan, deploy-auth, check-*, prepare-dotenv, filter-debug-log, ci-steps, rollback-run, record, smoke) + rules-drift (the thin bin of this step).
const FIREBASE_TASKS = ['plan', 'deploy-auth', 'rules-drift', 'check-functions-env', 'check-live-env', 'check-secrets', 'prepare-dotenv', 'filter-debug-log', 'ci-steps', 'rollback-run', 'record', 'smoke',
  // T2g4b2 (#104): the hosting deploy / rollback workflows
  'hosting-config', 'hosting-rollback',
  // T2g4b3 (#105): the new-function deploy (the workflows are #123)
  'new-fn-deploy', 'scheduler-check', 'iam-preflight', 'admin-notify',
  // T4f (#155): admin function deploy and the probe dispatch
  'admin-deploy', 'probe-dispatch',
  // T2g4b4 (#106): the rules deploy workflow (the generated firebase config, the summary through the notify adapter)
  'rules-config', 'rules-notify'];
// Bins that write fingerprints and that no deploy workflow calls: deliberately NOT allowlisted (add a name here only with a reason in the decision file).
// T2g4b3: the train CLIs of the new-function request / one-run deploy.
const NEWFN_TRAIN_TASKS = { 'newfn-request': 'core/train/bin/newfn-request.mjs', 'newfn-run': 'core/train/bin/newfn-run.mjs' };
// T4g (#171): frozen-snapshot (writes the locked copy - a developer's step, committed through a PR), runtime-sa-inventory (read-only source analysis), iam-rollback-check and invoker-audit
// (READ-ONLY checks of the cloud, run by the owner / `doctor --online` with their own token, never by a workflow).
const NOT_ALLOWLISTED = ['fingerprint', 'fingerprint-baseline', 'rebaseline', 'preflight', 'frozen-snapshot', 'runtime-sa-inventory', 'iam-rollback-check', 'invoker-audit']; // T4e: preflight = a manual local check (no workflow calls it)
const read = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');

describe('run-task: deploy tasks (T2g4b0)', () => {
  test('the train CLIs (rollback-gate, window-plan, after-run, records-merge) are allowlisted with their bin', () => {
    for (const [name, rel] of Object.entries(TRAIN_TASKS)) assert.equal(TASKS[name], rel, name);
  });

  test('the new-function train CLIs (newfn-request, newfn-run) are allowlisted with their bin and are runnable entries', () => {
    for (const [name, rel] of Object.entries(NEWFN_TRAIN_TASKS)) {
      assert.equal(TASKS[name], rel, name);
      assert.ok(/runBin\(|process\.argv\[1\]/.test(read(rel)), `${name} has no entry point`);
    }
  });

  test('every bin of adapters/deploy-firebase is allowlisted under its own file name, or listed as deliberately not (no silent third state)', () => {
    const bins = readdirSync(join(REPO_ROOT, FIREBASE_BIN)).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort();
    for (const b of bins) {
      const allowed = Object.hasOwn(TASKS, b);
      const not = NOT_ALLOWLISTED.includes(b);
      assert.ok(allowed !== not, `${b}: must be exactly one of allowlisted / NOT_ALLOWLISTED`);
      if (allowed) assert.equal(TASKS[b], `${FIREBASE_BIN}/${b}.mjs`, b);
    }
    for (const t of FIREBASE_TASKS) assert.ok(bins.includes(t), `bin ${t} exists`);
    assert.deepEqual(bins.filter((b) => Object.hasOwn(TASKS, b)).sort(), [...FIREBASE_TASKS].sort(), 'the allowlisted bins are exactly the ones the issue names');
    // verify-records already has its task (the script of scripts/workflows), the other bins are not tasks.
    assert.equal(TASKS['verify-records'], 'scripts/workflows/verify-records.mjs');
  });

  test('left out on purpose: approval, frozen-gate / deploy-velky-den, aif-window and every other word that is not a ported CLI; no task points outside the three code roots', () => {
    for (const t of ['approval', 'approval-check', 'approval-consume', 'frozen-gate', 'deploy-velky-den', 'aif-window', 'vendor-core', 'fast-deploy', 'unbind-secrets', 'bash', 'node', 'gcloud', 'firebase']) {
      assert.equal(Object.hasOwn(TASKS, t), false, t);
      assert.equal(resolveTask(t, []).ok, false, t);
    }
    for (const [name, rel] of Object.entries(TASKS)) assert.match(rel, /^(core|adapters\/deploy-firebase|adapters\/deploy-command|adapters\/deploy-pages|scripts\/workflows)\/[A-Za-z0-9_./-]+\.mjs$/, name);
    assert.ok(!Object.values(TASKS).some((r) => /approval|frozen|velky|aif-window/i.test(r.replace('core/train/bin/captain-approval', '').replace('core/train/bin/captain-b-approval', '').replace('core/approval/bin/environment-check', ''))), 'no approval / frozen / aif script behind a deploy task');
  });

  test('every deploy task is a runnable entry (an entry-point guard or runBin), so `node <script> <args>` really does something', () => {
    for (const name of [...Object.keys(TRAIN_TASKS), ...FIREBASE_TASKS]) {
      const src = read(TASKS[name]);
      assert.ok(/process\.argv\[1\]/.test(src) || /runBin\(/.test(src), `${name} has no entry point`);
    }
  });

  test('each task runs its script without a shell with the validated arguments; unknown flags values with shell characters are refused (nothing runs)', () => {
    for (const name of [...Object.keys(TRAIN_TASKS), ...FIREBASE_TASKS]) {
      let seen;
      assert.equal(runTask([name, '--config', 'teamwain.config.json', '--only=a,b'], { run: (script, args) => { seen = { script, args }; return 0; } }), 0, name);
      assert.equal(seen.script, join(REPO_ROOT, TASKS[name]), name);
      assert.deepEqual(seen.args, ['--config', 'teamwain.config.json', '--only=a,b']);
      for (const bad of ['--only=a;b', '--only=$(id)', '--only=a b', '--config=../x.json', '`id`', '-rf']) {
        const ran = [];
        assert.equal(runTask([name, bad], { run: (...a) => ran.push(a), err: () => {} }), 2, `${name} ${bad}`);
        assert.deepEqual(ran, []);
      }
    }
  });

  test('the exit code of the script is returned unchanged (plan: 1 = frozen / registry, 2 = missing baseline); a killed script is never "ok"', () => {
    for (const code of [0, 1, 2]) assert.equal(runTask(['plan', '--json'], { run: () => code }), code);
    assert.equal(runTask(['deploy-auth', 'classify', 'firebase.log'], { run: () => null }), 2);
  });

  test('the action declares the outputs the deploy tasks write (a composite action passes ONLY declared outputs to its caller)', () => {
    const action = read('actions/run-task/action.yml');
    for (const o of ['rollback', 'drill', 'only', 'count', 'manual', 'alert', 'warning', 'deferred', 'deferred_steps', 'drift', 'drift_error', 'merge', 'pr_url']) {
      assert.match(action, new RegExp(`\\n {2}${o}:\\n {4}description: [^\\n]*\\n {4}value: \\$\\{\\{ steps\\.run\\.outputs\\.${o} \\}\\}`), o);
    }
  });
});
