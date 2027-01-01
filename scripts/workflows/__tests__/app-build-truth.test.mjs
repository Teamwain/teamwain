// T95a (#906): a run of app-build.yml says what came out of it. The shell of the steps is really run (bash, no network), not only read.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse } from 'yaml';
import { TEMPLATE_DIR, read } from './wf-helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEXT = read(join(TEMPLATE_DIR, 'app-build.yml'));

/** Run one step like GitHub does (`shell: bash` = -eo pipefail) in an empty project; `bins` are fake commands. */
function runStep(script, { bins = {}, dirs = [] } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'app-build-truth-'));
  try {
    mkdirSync(join(cwd, '.bin'));
    for (const [name, body] of Object.entries(bins)) { writeFileSync(join(cwd, '.bin', name), `#!/bin/sh\n${body}\n`); chmodSync(join(cwd, '.bin', name), 0o755); }
    for (const d of dirs) mkdirSync(join(cwd, d));
    const summary = join(cwd, 'summary.md');
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      cwd, encoding: 'utf8', env: { PATH: [join(cwd, '.bin'), process.env.PATH].join(delimiter), GITHUB_STEP_SUMMARY: summary, IOS_SIMULATOR: 'iPhone 16' },
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}`, summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '' };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

/** What is wrong with the job `eas` of a workflow text (empty = it admits that nothing was built). */
function easProblems(text) {
  const job = parse(text).jobs.eas;
  const out = [];
  if (job['continue-on-error'] || job.steps.some((s) => s['continue-on-error'])) out.push('the failure is swallowed');
  if (job.steps.some((s) => s.if !== undefined)) out.push('a step can be skipped');
  const results = job.steps.map((s) => runStep(s.run));
  if (results.every((r) => r.code === 0)) out.push('ends as a success');
  if (!results.some((r) => /No app was built/.test(r.summary) && /docs\/expo\.md/.test(r.summary))) out.push('no message with the guide in the run summary');
  if (!results.some((r) => /^::error [^\n]*No app was built/m.test(r.out))) out.push('no error annotation');
  return out;
}

describe('T95a: app-build tells the truth about its result', () => {
  test('eas: the run is red, the summary says that no app was built and links the guide (which exists)', () => {
    assert.deepEqual(easProblems(TEXT), []);
    assert.ok(existsSync(join(ROOT, 'docs', 'expo.md')));
  });

  test('mutations: back to the plain echo, a green exit, a swallowed failure, a skipped step and a missing summary are each caught', () => {
    const step = parse(TEXT).jobs.eas.steps[0];
    const withStep = (s, job = {}) => JSON.stringify({ jobs: { eas: { steps: [s], ...job } } }); // JSON is YAML
    assert.deepEqual(easProblems(withStep(step)), [], 'the harness itself adds no problem');
    assert.ok(easProblems(withStep({ ...step, run: 'echo "Nothing to do, the run stays green."' })).includes('ends as a success'));
    assert.deepEqual(easProblems(withStep({ ...step, run: step.run.replace('exit 1', 'exit 0') })), ['ends as a success']);
    assert.deepEqual(easProblems(withStep(step, { 'continue-on-error': true })), ['the failure is swallowed']);
    assert.deepEqual(easProblems(withStep({ ...step, if: 'false' })), ['a step can be skipped']);
    assert.deepEqual(easProblems(withStep({ ...step, run: step.run.replace('"$GITHUB_STEP_SUMMARY"', '/dev/null') })), ['no message with the guide in the run summary']);
  });

  test('flutter and android: the last step says it is a debug build for trying that Google Play does not accept', () => {
    const { jobs } = parse(TEXT);
    for (const id of ['flutter', 'android']) {
      const r = runStep(jobs[id].steps.filter((s) => s.if === undefined).at(-1).run);
      assert.equal(r.code, 0, r.out);
      assert.match(r.summary, /debug build for Android \(for trying only\)[\s\S]*`apk-debug`[\s\S]*Google Play does not accept it/, id);
    }
  });

  test('ios: without an Xcode project "No app was built", with one "simulator only"; a failed test writes no result', () => {
    const { run } = parse(TEXT).jobs.ios.steps.find((s) => /xcodebuild test/.test(s.run ?? ''));
    const none = runStep(run);
    assert.equal(none.code, 0, none.out);
    assert.match(none.summary, /No app was built \(only the logic was tested\)/);
    assert.match(none.out, /^::warning /m);
    const built = runStep(run, { dirs: ['Demo.xcodeproj'], bins: { xcodebuild: 'exit 0' } });
    assert.equal(built.code, 0, built.out);
    assert.match(built.summary, /iPhone simulator only[\s\S]*no app for a real iPhone/);
    const red = runStep(run, { dirs: ['Demo.xcodeproj'], bins: { xcodebuild: 'exit 65' } });
    assert.notEqual(red.code, 0);
    assert.equal(red.summary, '');
  });
});
