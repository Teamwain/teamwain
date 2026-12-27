// Doctor `runners` check: the hosted allow-list (port of upstream hosted-allowlist.test.mjs). Synthetic workflows + the real ones of this repository.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkRunners } from '../checks-runners.mjs';
import { CHECKS } from '../run.mjs';
import { REPO_ROOT, baseFacts, errorIds } from './helpers.mjs';

const real = Object.fromEntries(readdirSync(join(REPO_ROOT, '.github/workflows')).filter((f) => f.startsWith('teamwain-')).map((f) => [f, readFileSync(join(REPO_ROOT, '.github/workflows', f), 'utf8')]));
const withRunners = (runners, tw = real) => baseFacts({ teamwainWorkflows: tw }, (c) => ({ ...c, runners: { ...c.runners, ...runners } }));
const job = (id, runsOn, extra = '') => `  ${id}:\n    runs-on: ${runsOn}\n${extra}`;
const wf = (...jobs) => `name: x\non:\n  workflow_call:\njobs:\n${jobs.join('')}`;
const LIGHT = '${{ fromJSON(inputs.runs-on-light) }}';
const HOSTED = '${{ fromJSON(inputs.runs-on-hosted) }}';

describe('runners check', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'runners')));
  test('the real workflows of this repository and the default config are clean', () => assert.deepEqual(checkRunners(withRunners({})), []));
  test('runners.light / runners.hosted with a self-hosted or custom label are errors; a hosted list is fine', () => {
    assert.deepEqual(errorIds(checkRunners(withRunners({ light: ['self-hosted', 'Linux'] }))), ['runners-hosted-only']);
    assert.deepEqual(errorIds(checkRunners(withRunners({ hosted: 'my-box' }))), ['runners-hosted-only']);
    assert.deepEqual(errorIds(checkRunners(withRunners({ light: 'ubuntu-24.04', hosted: ['ubuntu-latest'] }))), []);
  });
  test('control / gate / deploy may be self-hosted (the doctor does not touch them here)', () => {
    assert.deepEqual(checkRunners(withRunners({ control: ['self-hosted', 'Linux', 'teamwain-ctl'], gate: ['self-hosted', 'g'], deploy: 'ubuntu-24.04' })), []);
  });
  test('a listed job moved to a control / gate runner is an error (a secret job on a shared server)', () => {
    const tw = { ...real, 'teamwain-lib-ship-workflows.yml': real['teamwain-lib-ship-workflows.yml'].replace(/(  merge:\n(?:.*\n)*?    runs-on: )\$\{\{ fromJSON\(inputs\.runs-on-light\) \}\}/, '$1${{ fromJSON(inputs.runs-on) }}') };
    assert.notEqual(tw['teamwain-lib-ship-workflows.yml'], real['teamwain-lib-ship-workflows.yml'], 'the mutation applied');
    assert.deepEqual(errorIds(checkRunners(withRunners({}, tw))), ['hosted-job-runner']);
  });
  test('a literal label in a listed job is an error as well', () => {
    const tw = { ...real, 'teamwain-lib-brake-train.yml': real['teamwain-lib-brake-train.yml'].replace(HOSTED, 'self-hosted') };
    assert.deepEqual(errorIds(checkRunners(withRunners({}, tw))), ['hosted-job-runner']);
  });
  test('a job on the hosted keys that is not in the allow-list is an error (synthetic)', () => {
    assert.deepEqual(errorIds(checkRunners(withRunners({}, { 'teamwain-new.yml': wf(job('x', HOSTED)) }))), ['hosted-job-unlisted']);
  });
  test('a light job without timeout-minutes or above 15 is an error; with 15 it passes (synthetic, listed job)', () => {
    const tw = (t) => ({ 'teamwain-lib-review-record.yml': wf(job('record', LIGHT, t)) });
    assert.deepEqual(errorIds(checkRunners(withRunners({}, tw('')))), ['light-timeout']);
    assert.deepEqual(errorIds(checkRunners(withRunners({}, tw('    timeout-minutes: 30\n')))), ['light-timeout']);
    assert.deepEqual(errorIds(checkRunners(withRunners({}, tw('    timeout-minutes: 15\n')))), []);
  });
  test('a listed job that no longer exists in the pinned workflow is reported as stale', () => {
    assert.ok(errorIds(checkRunners(withRunners({}, { 'teamwain-lib-review-record.yml': wf(job('other', LIGHT, '    timeout-minutes: 5\n')) }))).includes('hosted-allowlist-stale'));
  });
  test('no pinned workflows readable: only the config part runs (the gate check already warns)', () => assert.deepEqual(checkRunners(withRunners({}, {})), []));
  test('a comment that mentions runs-on does not count', () => {
    const tw = { 'teamwain-lib-review-record.yml': wf('  record:\n    # runs-on: ubuntu-24.04\n    runs-on: ' + LIGHT + '\n    timeout-minutes: 5\n') };
    assert.deepEqual(errorIds(checkRunners(withRunners({}, tw))), []);
  });
});
