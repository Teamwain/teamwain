import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGate, gateJobProblems, isSelfHosted, teamwainPins, verdictJobProblems } from '../checks-gate.mjs';
import { jobsOf } from '../yaml-lite.mjs';
import { readWorkflowDir } from '../facts.mjs';
import { GOOD_GATE, REPO_ROOT, baseFacts, errorIds, ids } from './helpers.mjs';
import { join } from 'node:path';

const withGate = (text, over = {}, cfg) => baseFacts({ teamwainWorkflows: { 'teamwain-ship-one.yml': text }, ...over }, cfg);
const selfHosted = (c) => ({ ...c, runners: { control: 'ubuntu-24.04', gate: ['self-hosted', 'Linux', 'gate'], deploy: 'ubuntu-24.04' }, workflows: { ...c.workflows, gateNode: '/srv/gate-node/bin/node' } });

describe('hosted gate (BRANA-RUNNER)', () => {
  test('a gate job without secrets / token / environment, verdict in another job → no finding', () => {
    assert.deepEqual(checkGate(withGate(GOOD_GATE)), []);
  });
  test('a secret, a token, an environment, a write permission or missing permissions in the gate job are errors', () => {
    const job = (extra) => jobsOf(GOOD_GATE.replace('      - uses: acme/teamwain/actions/gate-run@v0', `${extra}\n      - uses: acme/teamwain/actions/gate-run@v0`))[0];
    assert.match(gateJobProblems(job('      - run: x\n        env: { K: ${{ secrets.NOTIFY_BOT_TOKEN }} }')).join(), /secret/);
    assert.match(gateJobProblems(job('      - run: x\n        env: { GH_TOKEN: ${{ github.token }} }')).join(), /token/);
    assert.match(gateJobProblems({ id: 'g', text: '    runs-on: x\n    environment: prod\n    permissions:\n      contents: read\n' }).join(), /environment/);
    assert.match(gateJobProblems({ id: 'g', text: '    permissions:\n      contents: write\n' }).join(), /above/);
    assert.match(gateJobProblems({ id: 'g', text: '    permissions:\n      contents: read\n      id-token: write\n' }).join(), /above/);
    assert.match(gateJobProblems({ id: 'g', text: '    runs-on: x\n' }).join(), /no `permissions:`/);
    assert.deepEqual(errorIds(checkGate(withGate(GOOD_GATE.replace('      contents: read', '      contents: write')))), ['gate-job-secretless']);
  });
  test('a comment that says "no secret" does not count as a use of one', () => {
    assert.deepEqual(checkGate(withGate(GOOD_GATE.replace('    steps:\n      - uses: acme/teamwain/actions/gate-run@v0', '    steps:\n      # NO secrets.X here, no github.token\n      - uses: acme/teamwain/actions/gate-run@v0'))), []);
  });
  test('the verdict must be taken by another job; a reusable gate is taken by a later job of the caller', () => {
    const alone = GOOD_GATE.slice(0, GOOD_GATE.indexOf('  finish:'));
    assert.deepEqual(errorIds(checkGate(withGate(alone))), ['gate-verdict-job']);
    const caller = 'jobs:\n  gate:\n    uses: ./.github/workflows/teamwain-batch-gate.yml@v0\n  finish:\n    needs: gate\n    runs-on: x\n';
    assert.deepEqual(verdictJobProblems('teamwain-batch-gate.yml', alone, { 'teamwain-batch-gate.yml': alone, 'teamwain-batch.yml': caller }), []);
    assert.equal(verdictJobProblems('teamwain-batch-gate.yml', alone, { 'teamwain-batch-gate.yml': alone }).length, 1);
  });
  test('commands.prepare on a hosted gate is an error; `secrets: inherit` in a caller is an error on any gate', () => {
    assert.deepEqual(errorIds(checkGate(withGate(GOOD_GATE, {}, (c) => ({ ...c, commands: { ...c.commands, prepare: 'npm run gen' } })))), ['gate-prepare-hosted']);
    const f = withGate(GOOD_GATE, { workflows: { 'captain.yml': 'jobs:\n  c:\n    uses: a/b/.github/workflows/x.yml@v0\n    secrets: inherit\n' } });
    assert.deepEqual(errorIds(checkGate(f)), ['gate-secrets-inherit']);
    assert.deepEqual(errorIds(checkGate({ ...f, workflows: { 'c.yml': '# secrets: inherit is wrong\njobs: {}\n' } })), []);
  });
  test('unreadable teamwain workflows are a warning, never a silent pass', () => {
    assert.deepEqual(ids(checkGate(baseFacts())), ['warn:gate-job-secretless']);
  });
});

describe('self-hosted gate', () => {
  test('a separate runner with a root-owned Node: only the reminder about what cannot be checked', () => {
    assert.deepEqual(ids(checkGate(withGate(GOOD_GATE, {}, selfHosted))), ['warn:gate-runner-manual']);
  });
  test('the gate runner equal to control or deploy is an error', () => {
    const same = (key) => (c) => { const s = selfHosted(c); return { ...s, runners: { ...s.runners, [key]: s.runners.gate } }; };
    assert.deepEqual(errorIds(checkGate(withGate(GOOD_GATE, {}, same('control')))), ['gate-runner-separate']);
    assert.deepEqual(errorIds(checkGate(withGate(GOOD_GATE, {}, same('deploy')))), ['gate-runner-separate']);
  });
  test('gate-node: empty, relative or with ".." is an error', () => {
    for (const node of ['', 'bin/node', '/srv/../x/node']) assert.deepEqual(errorIds(checkGate(withGate(GOOD_GATE, {}, (c) => ({ ...selfHosted(c), workflows: { ...c.workflows, gateNode: node } })))), ['gate-node'], node);
  });
  test('a prepare command is allowed on a self-hosted gate', () => {
    assert.deepEqual(errorIds(checkGate(withGate(GOOD_GATE, {}, (c) => ({ ...selfHosted(c), commands: { ...c.commands, prepare: 'npm run gen' } })))), []);
  });
  test('isSelfHosted: a label list or a string, any case', () => {
    assert.ok(isSelfHosted(['Self-Hosted', 'x']) && isSelfHosted('self-hosted'));
    assert.ok(!isSelfHosted('ubuntu-24.04') && !isSelfHosted(undefined));
  });
});

test('the real teamwain workflows pass the gate checks (a regression guard for teamwain itself)', () => {
  const real = readWorkflowDir(join(REPO_ROOT, '.github', 'workflows'));
  assert.ok(Object.keys(real).length > 10);
  assert.deepEqual(errorIds(checkGate(baseFacts({ teamwainWorkflows: real }))), []);
});

test('teamwainPins: repository and ref from the uses lines, comments ignored', () => {
  const pins = teamwainPins({ 'a.yml': 'jobs:\n  x:\n    uses: acme/teamwain/.github/workflows/teamwain-lib-captain.yml@v0.1.0\n    # uses: acme/teamwain/.github/workflows/teamwain-lib-window.yml@main\n  y:\n    uses: actions/checkout@abc\n' });
  assert.deepEqual(pins, [{ file: 'a.yml', slug: 'acme/teamwain', ref: 'v0.1.0' }]);
});
