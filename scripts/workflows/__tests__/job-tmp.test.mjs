// T24n (#816): a job that runs project code (tests / build) and can land on an own server has its own TMPDIR under RUNNER_TEMP, removes it at the end
// and checks free space first. Without it the shared /tmp of a persistent runner fills the disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = join(import.meta.dirname, '..', '..', '..', '.github', 'workflows');
const load = (f) => parse(readFileSync(join(WF, f), 'utf8'), { merge: true });
const [SETUP, CLEAN] = ((steps) => [steps[0], steps.at(-1)])(load('ci.yml').jobs.test.steps);
// `runs-on-deploy` is left out on purpose: those jobs hold a cloud identity, their first step must be the guard and nothing may be written to
// GITHUB_ENV (deploy-*.test.mjs).
const SELF_CAPABLE = /inputs\.(runs-on|runs-on-test|gate-runs-on)\b(?!-)|vars\.CI_RUNS_ON/;
const PROJECT_CODE = /INSTALL_COMMAND|BUILD_COMMAND|TEST_COMMAND|\bnpm (test|run)\b|\b(npx|yarn|pnpm)\b|actions\/gate-run@|"task":"local-checks"/;

const projectCodeJobs = (doc) => Object.entries(doc.jobs ?? {}).filter(([, job]) => SELF_CAPABLE.test(String(job['runs-on'] ?? ''))
  && (job.steps ?? []).some((s) => PROJECT_CODE.test(`${s.uses ?? ''} ${JSON.stringify(s.with ?? {})} ${s.run ?? ''}`)));

/** Ids of jobs with project code on a possibly self-hosted runner that miss the first (TMPDIR) or the last (cleanup) step. */
export function missingJobTmp(file, doc) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return projectCodeJobs(doc).filter(([, job]) => !same(job.steps[0], SETUP) || !same(job.steps.at(-1), CLEAN)).map(([id]) => `${file} › ${id}`);
}

const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f));

test('every job that runs project code on an own server has its own TMPDIR and removes it', () => {
  assert.ok(files.flatMap((f) => projectCodeJobs(load(f))).length >= 14);
  assert.deepEqual(files.flatMap((f) => missingJobTmp(f, load(f))), []);
});

test('the check can fail: a workflow without the TMPDIR step or without the cleanup is found', () => {
  for (const drop of [0, -1]) {
    const doc = load('teamwain-lib-pr-tests.yml');
    doc.jobs['pr-tests'].steps.splice(drop, 1);
    assert.deepEqual(missingJobTmp('x.yml', doc), ['x.yml › pr-tests']);
  }
});

test('GitHub-hosted runners are not touched; the cleanup runs after a failure and cannot fail the job', () => {
  assert.equal(SETUP.if, "runner.environment == 'self-hosted'");
  assert.equal(CLEAN.if, "always() && runner.environment == 'self-hosted'");
  assert.equal(CLEAN['continue-on-error'], true);
});

test('the removed folder comes only from the output of the first step, never from a value the project code can set', () => {
  assert.equal(SETUP.id, 'twtmp');
  assert.deepEqual(CLEAN.env, { JOB_TMP: '${{ steps.twtmp.outputs.dir }}' });
  assert.doesNotMatch(CLEAN.run, /TMPDIR|\$\{\{/);
});

// The socket limit needs a short root whatever TMPDIR runs this test (on an own runner it is already a long per-job folder).
const SHORT = tmpdir().length <= 40 ? tmpdir() : '/tmp';

/** Runs the first step script with a fake `df` (free MB, total and free inodes) that logs the measured folder. `tmp`: TMPDIR of the runner. */
function runSetup({ freeMb = 50000, inodes = 1000000, total = 2000000, deep = '', tmp, df } = {}) {
  const root = mkdtempSync(join(SHORT, 'jt-'));
  const bin = join(root, 'bin'); const temp = join(root, deep, 't'); const own = join(root, 'own'); const log = join(root, 'log');
  for (const d of [bin, temp, own]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'df'), `#!/bin/sh\necho "$2" >> "${log}"\necho head\ncase "$1" in -Pm) echo "d 9 9 ${freeMb} 1% /";; *) echo "d ${total} 9 ${inodes} 1% /";; esac\n`);
  if (df !== undefined) writeFileSync(join(bin, 'df'), df);
  chmodSync(join(bin, 'df'), 0o755);
  const out = join(root, 'out'); const env = join(root, 'env');
  writeFileSync(out, ''); writeFileSync(env, '');
  const TMPDIR = tmp === 'own' ? own : tmp === 'home' ? join(root, 'tmp') : tmp; // `home`: what core/server/simple-runner.mjs writes to .env
  const r = spawnSync('bash', ['-eo', 'pipefail', '-c', SETUP.run], { encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, RUNNER_TEMP: temp, GITHUB_OUTPUT: out, GITHUB_ENV: env, ...(TMPDIR === undefined ? {} : { TMPDIR }) } });
  return { root, temp, own, status: r.status, stdout: r.stdout, env: readFileSync(env, 'utf8'), dir: /^dir=(.*)$/m.exec(readFileSync(out, 'utf8'))?.[1],
    measured: existsSync(log) ? [...new Set(readFileSync(log, 'utf8').trim().split('\n'))] : [] };
}

/** Runs the cleanup script the way the runner does (`bash -e`). */
const runClean = (dir, path = process.env.PATH) => spawnSync('bash', ['-eo', 'pipefail', '-c', CLEAN.run], { encoding: 'utf8', env: { PATH: path, JOB_TMP: dir } });

/** Calls `body` with a `run` whose folders are removed afterwards. */
function withRuns(body) {
  const made = [];
  try {
    body((o) => { const r = runSetup(o); made.push(r.root); return r; });
  } finally {
    for (const d of made) rmSync(d, { recursive: true, force: true });
  }
}

const posix = { skip: process.platform === 'win32' };

test('an empty TMPDIR, the shared /tmp or ~/tmp of the install script: a job folder under RUNNER_TEMP, its disk is measured', posix, () => withRuns((run) => {
  for (const tmp of [undefined, '', '/tmp', '/tmp/', 'home']) {
    const r = run({ tmp });
    assert.equal(r.status, 0);
    assert.equal(r.env, `TMPDIR=${r.dir}\n`);
    assert.ok(r.dir.startsWith(`${r.temp}/t`) && existsSync(r.dir));
    assert.equal(statSync(r.dir).mode & 0o777, 0o711, 'another user can pass through, not list');
    assert.deepEqual(r.measured, [r.temp]);
    assert.doesNotMatch(r.stdout, /::(warning|error)::/);
  }
}));

test('a runner with its own TMPDIR keeps it: no new folder, its disk is measured, no warning about a long path', posix, () => withRuns((run) => {
  const r = run({ tmp: 'own', deep: 'x'.repeat(80) });
  assert.deepEqual([r.status, r.env, r.dir, r.stdout], [0, '', undefined, '']);
  assert.deepEqual(r.measured, [r.own]);
}));

test('a long RUNNER_TEMP keeps the TMPDIR of the runner with a warning and measures /tmp', posix, () => withRuns((run) => {
  const r = run({ deep: 'x'.repeat(80) });
  assert.deepEqual([r.status, r.env, r.dir], [0, '', undefined]);
  assert.match(r.stdout, /::warning::RUNNER_TEMP is too long/);
  assert.deepEqual(r.measured, ['/tmp']);
}));

test('little space only warns; a really full disk or no inodes stops the job with a sentence', posix, () => withRuns((run) => {
  for (const little of [{ freeMb: 1500 }, { freeMb: 200 }, { inodes: 50000 }, { inodes: 5000 }]) {
    const r = run(little);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /::warning::The disk of this runner is almost full/);
    assert.equal(r.env, `TMPDIR=${r.dir}\n`);
  }
  for (const full of [{ freeMb: 199 }, { inodes: 4999 }]) {
    const r = run(full);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error::The disk of this runner is full/);
    assert.equal(r.env, '');
  }
  assert.equal(run({ total: 0, inodes: 0 }).status, 0, 'a file system without an inode limit');
}));

test('free space that cannot be read never stops the job', posix, () => withRuns((run) => {
  for (const df of ['#!/bin/sh\nexit 1\n', '#!/bin/sh\necho head\necho "d - - - - /"\n']) {
    const r = run({ df });
    assert.equal(r.status, 0);
    assert.doesNotMatch(r.stdout, /::error::/);
    assert.equal(r.env, `TMPDIR=${r.dir}\n`);
  }
}));

test('the cleanup removes the folder, also a read-only one and also when chmod fails', posix, () => withRuns((run) => {
  const locked = run();
  writeFileSync(join(locked.dir, 'f'), 'x'); chmodSync(locked.dir, 0o500);
  assert.equal(runClean(locked.dir).status, 0);
  assert.ok(!existsSync(locked.dir));
  // A file of another user in the folder: chmod exits non-zero.
  const foreign = run();
  writeFileSync(join(foreign.root, 'bin', 'chmod'), `#!/bin/sh\necho "$@" > "${join(foreign.root, 'chmod.log')}"\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(foreign.dir, 'f'), 'x');
  assert.equal(runClean(foreign.dir, `${join(foreign.root, 'bin')}:${process.env.PATH}`).status, 0);
  assert.ok(!existsSync(foreign.dir));
  // Asserted on the call: a root user removes a read-only folder even without chmod.
  assert.equal(readFileSync(join(foreign.root, 'chmod.log'), 'utf8'), `-R u+rwX -- ${foreign.dir}\n`);
}));

test('the cleanup leaves a symlink and its target alone', posix, () => withRuns((run) => {
  const r = run();
  writeFileSync(join(r.own, 'keep'), 'x'); chmodSync(join(r.own, 'keep'), 0o400);
  const link = join(r.temp, 'link');
  symlinkSync(r.own, link);
  assert.equal(runClean(link).status, 0);
  assert.ok(lstatSync(link).isSymbolicLink() && existsSync(join(r.own, 'keep')));
}));
