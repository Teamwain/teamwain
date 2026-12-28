// T69n1 (#706): the weekly dead-code scan runs on the gate runner (`gate-runs-on`), the report stays hosted; without a server the placeholder is a hosted label.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { workflowValues } from '#core/init/workflows.mjs';
import { configWith } from '../../../core/runners/__tests__/render-helper.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const lib = readFileSync(join(ROOT, '.github', 'workflows', 'teamwain-lib-dead-code.yml'), 'utf8');
const caller = readFileSync(join(ROOT, 'templates', 'workflows', 'dead-code.yml'), 'utf8');
const audit = JSON.parse(readFileSync(join(ROOT, 'templates', 'workflows', 'minutes-audit.json'), 'utf8'));
const HOSTED = '"ubuntu-24.04"';
const jobRunsOn = (job) => new RegExp(`^  ${job}:\\n(?:(?!^  \\w).*\\n)*?    runs-on: (.*)$`, 'm').exec(lib)?.[1];
const inputDefault = (name) => new RegExp(`^ {6}${name}:.*default: '([^']*)'`, 'm').exec(lib)?.[1];

describe('dead-code workflow runners', () => {
  test('job scan reads gate-runs-on, job report keeps runs-on-hosted', () => {
    assert.equal(jobRunsOn('scan'), '${{ fromJSON(inputs.gate-runs-on) }}');
    assert.equal(jobRunsOn('report'), '${{ fromJSON(inputs.runs-on-hosted) }}');
  });
  test('gate-runs-on defaults to the hosted default (an old caller without it runs as before)', () => {
    assert.equal(inputDefault('runs-on-hosted'), HOSTED);
    assert.equal(inputDefault('gate-runs-on'), inputDefault('runs-on-hosted'));
    assert.match(lib, /^ {6}gate-runs-on:.*required: false/m);
  });
  test('the caller passes gate-runs-on through the gate placeholder', () => {
    assert.match(caller, /^ {6}gate-runs-on: '__RUNS_ON_GATE__'$/m);
    assert.match(caller, /^ {6}runs-on-hosted: '__RUNS_ON_HOSTED__'$/m);
  });
  test('a project without a server: __RUNS_ON_GATE__ expands to a hosted label (nobody waits in a queue)', () => {
    const v = workflowValues(configWith(undefined, (c) => { const { servers, ...rest } = c; return rest; }), { ref: 'v0' });
    assert.equal(v.__RUNS_ON_GATE__, HOSTED);
    assert.equal(v.__RUNS_ON_HOSTED__, HOSTED);
  });
  test('minutes audit: the row lists gate and hosted, no open next step', () => {
    const row = audit.find((r) => r.file === 'dead-code.yml');
    assert.deepEqual(row.runsOn, ['__RUNS_ON_GATE__', '__RUNS_ON_HOSTED__']);
    assert.equal(row.next, '');
  });
});
