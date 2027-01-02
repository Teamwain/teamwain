// T4a: every `runs-on` of the reusable workflows and the caller templates is configurable (runners.*), and the hosted-only jobs stay hosted-only.
// Port of upstream scripts/release/__tests__/hosted-allowlist.test.mjs (the upstream repo): the parsers `hostedJobs` / `slimJobs` and their self-tests on SYNTHETIC input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOSTED_JOBS, SLIM_MAX_MINUTES, expectedRunsOn, isHostedOnly } from '#core/runners/hosted-allowlist.mjs';
import { workflowValues } from '#core/init/workflows.mjs';
import { configWith } from '../../../core/runners/__tests__/render-helper.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WF = join(ROOT, '.github', 'workflows');
const TPL = join(ROOT, 'templates', 'workflows');
const read = (dir) => Object.fromEntries(readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
const reusable = () => Object.fromEntries(Object.entries(read(WF)).filter(([f, t]) => f.startsWith('teamwain-') && /^ {2}workflow_call:/m.test(t)));

/** `file › job` -> value of the job-level `runs-on` (one line; a block form is joined). Comment lines are skipped. */
export function runsOnOf(files) {
  const out = {};
  for (const [file, text] of Object.entries(files)) {
    let inJobs = false; let job = null;
    for (const line of text.split('\n')) {
      if (/^\S/.test(line)) { inJobs = /^jobs:/.test(line); job = null; continue; }
      if (!inJobs || /^\s*#/.test(line)) continue;
      const id = line.match(/^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/);
      if (id) { job = id[1]; continue; }
      const ro = line.match(/^ {4}runs-on:\s*(.*?)\s*(#.*)?$/);
      if (ro && job) out[`${file} › ${job}`] = ro[1];
    }
  }
  return out;
}

/** Jobs whose `runs-on` is a literal GitHub-hosted label (the thing T4a removed) or an unknown expression. */
export function literalHosted(files) {
  const known = /^\$\{\{\s*fromJSON\(inputs\.(runs-on|runs-on-deploy|runs-on-test|runs-on-light|runs-on-hosted|gate-runs-on)\)\s*\}\}$|^\$\{\{\s*inputs\.runs-on\s*\}\}$/;
  return Object.entries(runsOnOf(files)).filter(([, v]) => v !== '' && !known.test(v)).map(([k, v]) => `${k} = ${v}`);
}

/** Jobs on the light runner with their own job-level timeout-minutes (null = none). */
export function lightJobs(files) {
  const out = {};
  for (const [file, text] of Object.entries(files)) {
    let inJobs = false; let job = null; let light = false; let timeout = null;
    const flush = () => { if (job && light) out[`${file} › ${job}`] = timeout; };
    for (const line of text.split('\n')) {
      if (/^\S/.test(line)) { flush(); inJobs = /^jobs:/.test(line); job = null; continue; }
      if (!inJobs || /^\s*#/.test(line)) continue;
      const id = line.match(/^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/);
      if (id) { flush(); job = id[1]; light = false; timeout = null; continue; }
      if (/^ {4}runs-on:.*runs-on-light/.test(line)) light = true;
      const t = line.match(/^ {4}timeout-minutes:\s*(\d+)\s*(#.*)?$/);
      if (t) timeout = Number(t[1]);
    }
    flush();
  }
  return out;
}

test('no job of the reusable workflows has a literal runner: every runs-on is an input (runners.*)', () => {
  assert.deepEqual(literalHosted(reusable()), []);
});

test('literalHosted self-test: a literal label, a matrix expression and a foreign input are found; the known inputs and comments are not', () => {
  const wf = ['on: x', 'jobs:', '  a:', '    runs-on: ubuntu-24.04', '  b:', '    runs-on: ${{ matrix.os }}', '  c:', '    # runs-on: ubuntu-slim', '    runs-on: ${{ fromJSON(inputs.runs-on) }}',
    '  d:', '    runs-on: ${{ fromJSON(inputs.runs-on-light) }}', '  e:', '    runs-on: ${{ fromJSON(inputs.other) }}', 'concurrency:', '  group: x'].join('\n');
  assert.deepEqual(literalHosted({ 'x.yml': wf }), ['x.yml › a = ubuntu-24.04', 'x.yml › b = ${{ matrix.os }}', 'x.yml › e = ${{ fromJSON(inputs.other) }}']);
});

test('hosted allow-list: the table and the workflows agree both ways (a job on runs-on-light/hosted is listed; a listed job exists and takes its key)', () => {
  const ro = runsOnOf(reusable());
  const byName = Object.fromEntries(Object.entries(ro).map(([k, v]) => [k.replace(/^teamwain-(?:lib-)?/, ''), v]));
  for (const [id, { key }] of Object.entries(HOSTED_JOBS)) assert.equal(byName[id], expectedRunsOn(key), id);
  const listed = new Set(Object.keys(HOSTED_JOBS));
  const unlisted = Object.entries(byName).filter(([id, v]) => /runs-on-(light|hosted)/.test(v) && !listed.has(id)).map(([id]) => id);
  assert.deepEqual(unlisted, []);
  assert.equal(Object.keys(HOSTED_JOBS).length, 69); // T281: + after-push.yml › after; T144: + office.yml › record; T132: + office.yml › check, work; T45j: + agent-session-google.yml › prepare, claim, publish; T94e1: + takeover-inspect.yml › inspect; T86b3: + approve.yml › check, apply; T94g2: + takeover-compare.yml › compare; T95d1: + mobile-release-trial-tap.yml › look, open, check, answer; T95c4: + mobile-release-reply-tap.yml › request, check, answer, tag, watch; T95c2: + mobile-release-request.yml › request, mobile-release-tap.yml › tap, tag, watch; T74e: + update-automerge.yml › automerge; T31a: + update.yml › prepare, render; T53: + ai-stall.yml › stall; T29: + codex-login.yml › login; T50d: + ack.yml › ack; T38: + dead-code.yml › report (T69n1: scan moved to the gate runner); T12b: + undo.yml › undo; T12c: + update.yml › update; T9h: + setup-check.yml › check; T10g2: + help.yml › help, explain
});

test('light jobs (ubuntu-slim has a 15 min cap) have their own timeout-minutes <= 15; long waits stay on the hosted key', () => {
  const light = lightJobs(reusable());
  assert.ok(Object.keys(light).length >= 15, `expected >= 15 light jobs, found ${Object.keys(light).length}`);
  const bad = Object.entries(light).filter(([, t]) => t === null || t > SLIM_MAX_MINUTES).map(([j, t]) => `${j}: ${t ?? 'none'}`);
  assert.deepEqual(bad, []);
  for (const j of ['ship-one.yml › await_wf', 'batch.yml › finish']) assert.equal(HOSTED_JOBS[j].key, 'hosted', j);
});

test('lightJobs self-test: missing / high timeout found, a step timeout and another job timeout do not count', () => {
  const wf = ['on: x', 'jobs:', '  ok:', '    runs-on: ${{ fromJSON(inputs.runs-on-light) }}', '    timeout-minutes: 15', '    steps:', '      - run: x', '        timeout-minutes: 90',
    '  missing:', '    runs-on: ${{ fromJSON(inputs.runs-on-light) }}', '    steps:', '      - run: x', '        timeout-minutes: 5', '  big:', '    runs-on: ${{ fromJSON(inputs.runs-on-hosted) }}', '    timeout-minutes: 60'].join('\n');
  assert.deepEqual(lightJobs({ 'x.yml': wf }), { 'x.yml › ok': 15, 'x.yml › missing': null });
});

test('every reusable workflow that declares runs-on-light / runs-on-hosted has the former hard-coded runner as the default (no change of behaviour)', () => {
  for (const [file, text] of Object.entries(reusable())) {
    for (const [key, def] of [['light', 'ubuntu-slim'], ['hosted', 'ubuntu-24.04']]) {
      const m = new RegExp(`^ {6}runs-on-${key}:.*default: '"([^"]+)"'`, 'm').exec(text);
      if (m) assert.equal(m[1], def, `${file} runs-on-${key}`);
      if (new RegExp(`inputs\\.runs-on-${key}\\b`).test(text.replace(/^\s*#.*$/gm, ''))) assert.ok(m, `${file}: uses runs-on-${key} without declaring it`);
    }
  }
});

test('the callers pass the keys through: a template calling a workflow with a hosted job passes __RUNS_ON_LIGHT__ / __RUNS_ON_HOSTED__; the captain forwards both to its callees', () => {
  const tpl = read(TPL);
  const rw = reusable();
  for (const [file, whole] of Object.entries(tpl)) for (const text of whole.split(/^(?= {2}[a-z_-]+:\n)/m)) { // job by job: the nightly run calls two workflows
    const callee = /uses: teamwain\/teamwain\/\.github\/workflows\/(teamwain-[a-z-]+\.yml)@/.exec(text)?.[1];
    if (!callee || !rw[callee]) continue;
    for (const [key, ph] of [['light', '__RUNS_ON_LIGHT__'], ['hosted', '__RUNS_ON_HOSTED__']]) {
      const declared = new RegExp(`^ {6}runs-on-${key}:`, 'm').test(rw[callee]);
      assert.equal(text.includes(`runs-on-${key}: '${ph}'`), declared, `${file} -> ${callee}: runs-on-${key}`);
    }
  }
  const after = rw['teamwain-captain-after.yml'];
  for (const callee of ['ship-one', 'batch']) assert.ok(new RegExp(`teamwain-${callee}\\.yml@[\\s\\S]*?runs-on-light: \\$\\{\\{ inputs\\.runs-on-light \\}\\}[\\s\\S]*?runs-on-hosted: \\$\\{\\{ inputs\\.runs-on-hosted \\}\\}`).test(after), callee);
  assert.match(after, /teamwain-b-request\.yml@[\s\S]*?runs-on-light: \$\{\{ inputs\.runs-on-light \}\}/);
});

test('placeholder values: defaults are the former literals; a config value flows into the callers as JSON; a hosted label list is accepted', () => {
  const v = workflowValues(configWith(undefined, (c) => { delete c.servers; return c; }), { ref: 'v0' });
  assert.equal(v.__RUNS_ON_LIGHT__, '"ubuntu-slim"');
  assert.equal(v.__RUNS_ON_HOSTED__, '"ubuntu-24.04"');
  const v2 = workflowValues(configWith(undefined, (c) => { delete c.servers; c.runners = { light: 'ubuntu-24.04', hosted: ['ubuntu-latest'] }; return c; }), { ref: 'v0' });
  assert.equal(v2.__RUNS_ON_LIGHT__, '"ubuntu-24.04"');
  assert.equal(v2.__RUNS_ON_HOSTED__, '["ubuntu-latest"]');
});

test('isHostedOnly: GitHub-hosted labels only (a self-hosted label, a mix, an empty value are not)', () => {
  for (const ok of ['ubuntu-24.04', 'ubuntu-slim', 'macos-14', ['ubuntu-latest'], 'windows-2022']) assert.ok(isHostedOnly(ok), JSON.stringify(ok));
  for (const bad of ['self-hosted', ['self-hosted', 'Linux'], ['ubuntu-24.04', 'self-hosted'], '', [], undefined, 'my-runner']) assert.ok(!isHostedOnly(bad), JSON.stringify(bad));
});

test('the own workflows of this repository (not reusable, not templates) are the documented exceptions: upstream-sync stays GitHub-hosted (it holds a token), ci.yml follows the variable CI_RUNS_ON', () => {
  const own = read(WF);
  // absent in the public snapshot (publish-exclude.txt)
  if (own['teamwain-upstream-sync.yml']) assert.match(own['teamwain-upstream-sync.yml'], /^ {4}runs-on: ubuntu-24\.04\s*$/m);
  assert.match(own['ci.yml'], /runs-on: \$\{\{ fromJSON\(vars\.CI_RUNS_ON \|\| '"ubuntu-24\.04"'\) \}\}/);
});

/** T24i (#738): jobs that publish or hold an identity (`pages: write`, `id-token: write`, `write-all`, `environment:`) and use vars.CI_RUNS_ON, the persistent runner of PR code. A workflow-level grant counts for every job. */
export function privilegedOnCiRunner(files) {
  const grant = /\b(pages|id-token):\s*write\b|\bwrite-all\b/;
  const out = [];
  for (const [file, text] of Object.entries(files)) {
    const [head, jobs = ''] = text.replace(/^\s*#.*$/gm, '').split(/^jobs:.*$/m);
    for (const block of jobs.split(/^(?= {2}[A-Za-z0-9_-]+:\s*(?:#.*)?$)/m)) {
      const id = /^ {2}([A-Za-z0-9_-]+):/.exec(block)?.[1];
      if (id && /\bvars\.CI_RUNS_ON\b/.test(block) && (grant.test(head) || grant.test(block) || /^ {4}environment:/m.test(block))) out.push(`${file} › ${id}`);
    }
  }
  return out;
}

test('T24i: no job with `pages: write`, `id-token: write` or `environment:` runs on vars.CI_RUNS_ON (own workflows and templates)', () => {
  assert.deepEqual(privilegedOnCiRunner(read(WF)), []);
  assert.deepEqual(privilegedOnCiRunner(read(TPL)), []);
});

test('privilegedOnCiRunner self-test: each grant and `environment:` are found (also workflow-level); an unprivileged job and a comment are not', () => {
  const ci = "    runs-on: ${{ fromJSON(vars.CI_RUNS_ON || '\"ubuntu-24.04\"') }}";
  const wf = ['on: x', 'jobs:', '  pages:', ci, '    permissions:', '      pages: write', '  oidc:', ci, '    permissions: { id-token: write }', '  env:', ci, '    environment: prod',
    '  plain:', ci, '    # environment: prod', '    permissions:', '      contents: read', '  hosted:', '    runs-on: ubuntu-24.04', '    environment: prod'].join('\n');
  assert.deepEqual(privilegedOnCiRunner({ 'x.yml': wf }), ['x.yml › pages', 'x.yml › oidc', 'x.yml › env']);
  assert.deepEqual(privilegedOnCiRunner({ 'y.yml': ['permissions:', '  id-token: write', 'jobs:', '  a:', ci].join('\n') }), ['y.yml › a']);
});
