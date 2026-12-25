// T2g4b1 (#103): the behaviour of what the deploy workflow calls that is NOT a CLI of an adapter: the composite actions `deploy-steps` and `deploy-record` (their bash is run for real against a fake `firebase`, `sleep`
// and `node` on the PATH - no network, no cloud, no deploy), the run-task option `stdout-file` and the task `project-command`. Nothing starts a workflow.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as projectCommand, WHICH } from '../project-command.mjs';
import { ACTIONS_DIR, read, runBlocks } from './wf-helpers.mjs';

const actionDir = (n) => join(ACTIONS_DIR, n);
/** the `run:` body of the only bash step of a composite action */
const scriptOf = (n) => runBlocks(read(join(actionDir(n), 'action.yml')))[0];
const tmp = () => mkdtempSync(join(tmpdir(), 'deploy-actions-'));
function bin(dir, name, body) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`); chmodSync(join(dir, name), 0o755); }
/** run a script body like GitHub does for `shell: bash` (bash --noprofile --norc -eo pipefail) */
function run(body, { cwd, env }) {
  return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', body], { cwd, env: { ...env }, encoding: 'utf8' });
}
const BASE_PATH = process.env.PATH;

describe('action deploy-steps (the firebase step loop)', () => {
  const body = scriptOf('deploy-steps');
  function setup({ firebase, steps }) {
    const w = tmp();
    const fake = join(w, 'fakebin');
    bin(fake, 'firebase', firebase);
    bin(fake, 'sleep', 'echo "sleep $1" >> "$LOG"');
    writeFileSync(join(w, 'steps.tsv'), steps);
    const env = { PATH: `${fake}:${BASE_PATH}`, LOG: join(w, 'log.txt'), STEPS_FILE: 'steps.tsv', PROJECT_ID: 'demo-project-1', AUTH_ATTEMPTS: '3', ACTION_ROOT: actionDir('deploy-steps'), GCP_ACCESS_TOKEN: 'tok-not-printed' };
    return { w, env };
  }
  const logOf = (w) => (existsSync(join(w, 'log.txt')) ? readFileSync(join(w, 'log.txt'), 'utf8') : '');
  const STEPS = 'batch\tdefault\tfnA,fnB\tfunctions:default:fnA,functions:default:fnB\nbatch\ttech\tfnC\tfunctions:tech:fnC\n';

  test('every step runs `firebase deploy --config firebase.deploy.<cb>.json --project <id> --non-interactive --only <list>` in order and the deployed names are written per codebase', () => {
    const { w, env } = setup({ firebase: 'echo "firebase $*" >> "$LOG"; echo "=== Deploying to x"', steps: STEPS });
    const r = run(body, { cwd: w, env });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(logOf(w).trim().split('\n'), [
      'firebase deploy --config firebase.deploy.default.json --project demo-project-1 --non-interactive --only functions:default:fnA,functions:default:fnB',
      'firebase deploy --config firebase.deploy.tech.json --project demo-project-1 --non-interactive --only functions:tech:fnC']);
    assert.equal(readFileSync(join(w, 'deployed-default.txt'), 'utf8'), 'fnA\nfnB\n');
    assert.equal(readFileSync(join(w, 'deployed-tech.txt'), 'utf8'), 'fnC\n');
    assert.ok(!(r.stdout + r.stderr).includes('tok-not-printed'), 'the token is never printed');
  });
  test('the first real error is a STOP: the next step does not run, only the deployed ones are listed', () => {
    const { w, env } = setup({ firebase: 'echo "firebase $*" >> "$LOG"; case "$*" in *tech*) echo "Error: HTTP Error: 400, build failed"; exit 1;; esac', steps: `${STEPS}batch\tmail\tfnD\tfunctions:mail:fnD\n` });
    const r = run(body, { cwd: w, env });
    assert.notEqual(r.status, 0);
    assert.equal(logOf(w).trim().split('\n').length, 2, 'default ok, tech failed, mail never started');
    assert.ok(existsSync(join(w, 'deployed-default.txt')) && !existsSync(join(w, 'deployed-tech.txt')) && !existsSync(join(w, 'deployed-mail.txt')));
    assert.match(r.stdout + r.stderr, /Step 2\/3 failed \(attempt 1\/3\)/);
  });
  test('a retry only when firebase failed BEFORE it started to deploy (login), at most AUTH_ATTEMPTS times, 30 s apart', () => {
    const { w, env } = setup({ firebase: 'n=$(cat "$LOG.n" 2>/dev/null || echo 0); echo $((n+1)) > "$LOG.n"; if [ "$n" -lt 1 ]; then echo "Error: Failed to authenticate, have you run firebase login?"; exit 1; fi; echo "=== Deploying to x"', steps: 'batch\tdefault\tfnA\tfunctions:default:fnA\n' });
    const r = run(body, { cwd: w, env });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(logOf(w), /^sleep 30$/m);
    assert.equal(readFileSync(join(w, 'deployed-default.txt'), 'utf8'), 'fnA\n');
    const { w: w2, env: env2 } = setup({ firebase: 'echo "Error: Failed to authenticate, have you run firebase login?"; exit 1', steps: 'batch\tdefault\tfnA\tfunctions:default:fnA\n' });
    const r2 = run(body, { cwd: w2, env: env2 });
    assert.notEqual(r2.status, 0);
    assert.match(r2.stdout + r2.stderr, /attempt 3\/3/);
    // a failure AFTER the deploy started is never retried
    const { w: w3, env: env3 } = setup({ firebase: 'echo x >> "$LOG"; echo "=== Deploying to \'x\'"; echo "Failed to authenticate, have you run firebase login?"; exit 1', steps: 'batch\tdefault\tfnA\tfunctions:default:fnA\n' });
    assert.notEqual(run(body, { cwd: w3, env: env3 }).status, 0);
    assert.equal(logOf(w3).trim().split('\n').length, 1, 'one attempt only');
  });
  test('fails closed: no token, a bad project id, a bad attempts value or a line with a shell character stop BEFORE any firebase call', () => {
    for (const patch of [{ GCP_ACCESS_TOKEN: '' }, { PROJECT_ID: 'Bad_Project' }, { AUTH_ATTEMPTS: '9' }, { STEPS_FILE: '../steps.tsv' }]) {
      const { w, env } = setup({ firebase: 'echo called >> "$LOG"', steps: STEPS });
      const r = run(body, { cwd: w, env: { ...env, ...patch } });
      assert.equal(r.status, 2, JSON.stringify(patch));
      assert.equal(logOf(w), '');
    }
    const { w, env } = setup({ firebase: 'echo called >> "$LOG"', steps: 'batch\tdefault\tfnA;rm -rf x\tfunctions:default:fnA\n' });
    const r = run(body, { cwd: w, env });
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /invalid line 1/);
    assert.equal(logOf(w), '');
  });
  test('the script goes through the run-task allowlist only (no direct script path from the project), expressions are never in the script', () => {
    assert.doesNotMatch(body, /\$\{\{/);
    assert.match(body, /node "\$ACTION_ROOT\/\.\.\/\.\.\/scripts\/workflows\/run-task\.mjs" "\$@"/);
    assert.match(body, /task deploy-auth probe --label "Step-\$i-of-\$total"/);
    assert.match(body, /task smoke --only "\$names" --no-http/);
  });
});

describe('action deploy-record (the fingerprints of the deployed functions)', () => {
  const body = scriptOf('deploy-record');
  function setup(nodeBody) {
    const w = tmp();
    const fake = join(w, 'fakebin');
    bin(fake, 'node', nodeBody);
    return { w, env: { PATH: `${fake}:${BASE_PATH}`, LOG: join(w, 'log.txt'), TIMEZONE: 'Europe/Berlin', ACTION_ROOT: actionDir('deploy-record'), GITHUB_OUTPUT: join(w, 'out.txt') } };
  }
  test('one record call per codebase with the really deployed names; tags in the project time zone; has_records=true', () => {
    const { w, env } = setup('echo "$@" >> "$LOG"');
    writeFileSync(join(w, 'deployed-default.txt'), 'fnA\nfnB\n');
    writeFileSync(join(w, 'deployed-tech.txt'), 'fnC\n');
    const r = run(body, { cwd: w, env });
    assert.equal(r.status, 0, r.stderr);
    const calls = readFileSync(join(w, 'log.txt'), 'utf8').trim().split('\n');
    assert.equal(calls.length, 2);
    assert.match(calls[0], /run-task\.mjs record --codebase=default --only fnA,fnB$/);
    assert.match(calls[1], /run-task\.mjs record --codebase=tech --only fnC$/);
    const tags = readFileSync(join(w, 'deploy-tags.txt'), 'utf8').trim().split('\n');
    assert.equal(tags.length, 2);
    for (const t of tags) assert.match(t, /^deploy\/(default|tech)\/\d{4}-\d{2}-\d{2}-\d{4}$/);
    assert.match(readFileSync(join(w, 'out.txt'), 'utf8'), /has_records=true/);
  });
  test('a failure of one codebase does not stop the others: the output reflects what was recorded and the step ends red afterwards', () => {
    const { w, env } = setup('case "$*" in *--codebase=default*) exit 1;; esac');
    writeFileSync(join(w, 'deployed-default.txt'), 'fnA\n');
    writeFileSync(join(w, 'deployed-tech.txt'), 'fnC\n');
    const r = run(body, { cwd: w, env });
    assert.notEqual(r.status, 0);
    assert.match(readFileSync(join(w, 'out.txt'), 'utf8'), /has_records=true/);
    assert.deepEqual(readFileSync(join(w, 'deploy-tags.txt'), 'utf8').trim().split('\n').map((t) => t.split('/')[1]), ['tech']);
  });
  test('nothing deployed = has_records=false and success; a bad time zone or a bad file name is refused', () => {
    const { w, env } = setup('exit 0');
    assert.equal(run(body, { cwd: w, env }).status, 0);
    assert.match(readFileSync(join(w, 'out.txt'), 'utf8'), /has_records=false/);
    assert.equal(run(body, { cwd: w, env: { ...env, TIMEZONE: 'x; rm -rf y' } }).status, 2);
    writeFileSync(join(w, 'deployed-Bad_Name.txt'), 'fnA\n');
    assert.notEqual(run(body, { cwd: w, env }).status, 0);
  });
});

describe('run-task: stdout-file', () => {
  const act = read(join(ACTIONS_DIR, 'run-task', 'action.yml'));
  const script = runBlocks(act)[0];
  test('the stdout of the task goes to a validated file name in the working directory; the exit code still passes through', () => {
    const w = tmp();
    const fake = join(w, 'fakebin');
    bin(fake, 'node', 'echo "printed by the task"; echo "to the log" >&2; exit ${FAKE_EXIT:-0}');
    const env = { PATH: `${fake}:${BASE_PATH}`, TASK: 'plan', TASK_ARGS: '--live --json', ALLOW_FAILURE: 'true', STDOUT_FILE: 'plan.json', ACTION_ROOT: ACTIONS_DIR + '/run-task', GITHUB_OUTPUT: join(w, 'out.txt'), FAKE_EXIT: '1' };
    const r = run(script, { cwd: w, env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(w, 'plan.json'), 'utf8'), 'printed by the task\n');
    assert.match(r.stderr, /to the log/);
    assert.match(readFileSync(join(w, 'out.txt'), 'utf8'), /code=1/);
    assert.equal(run(script, { cwd: w, env: { ...env, ALLOW_FAILURE: 'false' } }).status, 1, 'without allow-failure the code is the exit code of the step');
  });
  test('an invalid file name (a path, a dot file, an option, a metacharacter) fails closed before anything runs; empty = the stdout stays in the log', () => {
    const w = tmp();
    const fake = join(w, 'fakebin');
    bin(fake, 'node', 'echo ran >> "$LOG"');
    const env = { PATH: `${fake}:${BASE_PATH}`, LOG: join(w, 'log.txt'), TASK: 'plan', TASK_ARGS: '', ALLOW_FAILURE: 'false', ACTION_ROOT: ACTIONS_DIR + '/run-task', GITHUB_OUTPUT: join(w, 'out.txt') };
    for (const bad of ['../x', 'a/b', '.hidden', '-x', 'a b', 'a;b', '$(id)']) {
      const r = run(script, { cwd: w, env: { ...env, STDOUT_FILE: bad } });
      assert.equal(r.status, 2, bad);
    }
    assert.ok(!existsSync(join(w, 'log.txt')));
    assert.equal(run(script, { cwd: w, env: { ...env, STDOUT_FILE: '' } }).status, 0);
    assert.ok(existsSync(join(w, 'log.txt')));
  });
});

describe('task project-command (prepareCommand / checkCommand of the deploy adapter)', () => {
  const CONFIG = (extra) => JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main' }, adapters: { deploy: 'firebase' }, adapterOptions: { 'deploy-firebase': { projectId: 'demo-project-1', ...extra } } });
  function project(extra) { const w = tmp(); writeFileSync(join(w, 'teamwain.config.json'), CONFIG(extra)); return w; }
  const harness = (status = 0, error = null) => { const calls = []; const out = []; const errs = []; return { calls, out, errs, deps: { run: (cmd, args, cwd) => { calls.push({ cmd, args, cwd }); return { status, error }; }, log: (l) => out.push(l), err: (l) => errs.push(l) } }; };

  test('which = prepare | check; the argv of the config runs from the project root without a shell', () => {
    assert.deepEqual(Object.keys(WHICH), ['prepare', 'check']);
    const w = project({ prepareCommand: ['node', 'tools/prep.mjs', '--prepare'], checkCommand: ['node', 'tools/prep.mjs', '--check'] });
    const h = harness();
    assert.equal(projectCommand([`--which=prepare`, `--config=${join(w, 'teamwain.config.json')}`], h.deps), 0);
    assert.deepEqual(h.calls, [{ cmd: 'node', args: ['tools/prep.mjs', '--prepare'], cwd: w }]);
    const h2 = harness();
    assert.equal(projectCommand([`--which=check`, `--config=${join(w, 'teamwain.config.json')}`], h2.deps), 0);
    assert.deepEqual(h2.calls[0].args, ['tools/prep.mjs', '--check']);
  });
  test('not configured = a log line and exit 0 (the step is skipped); nothing is run', () => {
    const w = project({});
    const h = harness();
    assert.equal(projectCommand(['--which=prepare', `--config=${join(w, 'teamwain.config.json')}`], h.deps), 0);
    assert.equal(h.calls.length, 0);
    assert.match(h.out.join('\n'), /not configured - step skipped/);
  });
  test('a failing command is exit 1 (the deploy stops), a start error too; the exit code of the project program is not leaked as the step code', () => {
    const w = project({ prepareCommand: ['node', 'x.mjs'] });
    assert.equal(projectCommand(['--which=prepare', `--config=${join(w, 'teamwain.config.json')}`], harness(3).deps), 1);
    assert.equal(projectCommand(['--which=prepare', `--config=${join(w, 'teamwain.config.json')}`], harness(null, Object.assign(new Error('x'), { code: 'ENOENT' })).deps), 1);
  });
  test('usage: a missing or unknown --which, a broken config, a config with a shell as the program (refused by resolveOptions) = exit 2 and nothing runs', () => {
    const w = project({ prepareCommand: ['sh', '-c', 'echo hi'] });
    for (const argv of [[], ['--which=other'], ['--which=prepare', '--config=/nonexistent/x.json'], ['--which=prepare', `--config=${join(w, 'teamwain.config.json')}`]]) {
      const h = harness();
      assert.equal(projectCommand(argv, h.deps), 2, JSON.stringify(argv));
      assert.equal(h.calls.length, 0);
    }
  });
  test('the script starts no shell and reads no secret; it is the only place the project command is run', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'project-command.mjs'), 'utf8');
    assert.doesNotMatch(src, /shell:\s*true|execSync|exec\(|process\.env\.[A-Z_]*(TOKEN|SECRET)/);
  });
});
