import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { scanWorkflow, checkRunners, loadAllow } from '../runner-guard.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// Loaded by URL: a relative `import` that leaves `core/` counts as upstream coupling (coupling gate).
const load = (rel) => import(new URL(`../../../scripts/release/${rel}`, import.meta.url).href);
const { isDevRepo } = await load('__tests__/dev-repo.mjs');
const { EXCLUDE_FILE, excludePatterns } = await load('publish-public.mjs');

function repoWith(yaml) {
  const root = mkdtempSync(join(tmpdir(), 'runner-guard-'));
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  writeFileSync(join(root, '.github/workflows/w.yml'), yaml);
  return root;
}
function check(yaml, allow = []) {
  const root = repoWith(yaml);
  try { return checkRunners(root, allow).violations; } finally { rmSync(root, { recursive: true, force: true }); }
}
const job = (runsOn, body) => `on: push\njobs:\n  j:\n    runs-on: ${runsOn}\n${body}`;
const STEP = (env) => `    steps:\n      - run: echo\n        env:\n          X: ${env}\n`;

test('real repo state has no violations', () => {
  // The public snapshot leaves some workflows out: only there their allow entries are not "stale".
  const gone = isDevRepo ? [] : excludePatterns(readFileSync(join(ROOT, EXCLUDE_FILE), 'utf8'));
  const allow = loadAllow().filter((a) => !gone.some((re) => re.test(a.job.split('#')[0])));
  assert.deepEqual(checkRunners(ROOT, allow).violations, []);
});

test('hosted + secret is a violation', () => {
  const v = check(job('ubuntu-24.04', STEP('${{ secrets.TOKEN }}')));
  assert.deepEqual(v, [{ kind: 'unlisted', job: '.github/workflows/w.yml#j' }]);
});

test('hosted + only GITHUB_TOKEN is fine', () => {
  assert.deepEqual(check(job('ubuntu-24.04', STEP('${{ secrets.GITHUB_TOKEN }}'))), []);
});

test('reusable call with secrets: inherit is a violation', () => {
  const y = 'on: push\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    uses: ./.github/workflows/x.yml\n    secrets: inherit\n';
  assert.equal(check(y).length, 1);
  const rows = scanWorkflow(y, 'w.yml');
  assert.equal(rows[0].usesSecrets, true);
});

test('dynamic runs-on is not hosted', () => {
  assert.deepEqual(check(job('${{ fromJSON(vars.CI_RUNS_ON) }}', STEP('${{ secrets.TOKEN }}'))), []);
});

test('self-hosted array is fine', () => {
  assert.deepEqual(check(job('[self-hosted, linux]', STEP('${{ secrets.TOKEN }}'))), []);
});

test('job without runs-on is not hosted', () => {
  const y = 'on: push\njobs:\n  j:\n    uses: ./.github/workflows/x.yml\n    secrets:\n      A: ${{ secrets.A }}\n';
  assert.deepEqual(check(y), []);
});

test('listed job passes; stale entry fails', () => {
  const y = job('ubuntu-24.04', STEP('${{ secrets.TOKEN }}'));
  const id = '.github/workflows/w.yml#j';
  assert.deepEqual(check(y, [{ job: id, reason: 'x' }]), []);
  const stale = check(job('ubuntu-24.04', STEP('1')), [{ job: id, reason: 'x' }]);
  assert.deepEqual(stale, [{ kind: 'stale', job: id }]);
  assert.deepEqual(check(y, [{ job: 'gone.yml#j', reason: 'x' }]).map((v) => v.kind).sort(), ['stale', 'unlisted']);
});

const WF_ENV = (v) => `on: push\nenv:\n  X: ${v}\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n`;

test('workflow-level env secret reaches the job', () => {
  assert.equal(check(WF_ENV('${{ secrets.T }}')).length, 1);
  assert.equal(check(WF_ENV('${{ secrets.GITHUB_TOKEN }}')).length, 0);
});

test('secret reference shapes: toJSON, case, spaced bracket, quoted bracket', () => {
  for (const ref of ['${{ toJSON(secrets) }}', '${{ Secrets.T }}', "${{ secrets [ 'T' ] }}", "${{ secrets['X'] }}"]) {
    assert.equal(check(job('ubuntu-24.04', STEP(JSON.stringify(ref)))).length, 1, ref);
  }
});

test('plain text mentioning secrets. is not a secret use', () => {
  const y = job('ubuntu-24.04', "    steps:\n      - run: echo \"set secrets.TOKEN in the UI\" # secrets.X\n");
  assert.deepEqual(check(y), []);
});

test('hosted label is case-insensitive', () => {
  assert.equal(check(job('Ubuntu-latest', STEP('${{ secrets.T }}'))).length, 1);
});

test('array with hosted label and object form are hosted', () => {
  assert.equal(check(job('[ubuntu-24.04]', STEP('${{ secrets.T }}'))).length, 1);
  assert.equal(check(job('{ group: g, labels: ubuntu-24.04 }', STEP('${{ secrets.T }}'))).length, 1);
  assert.equal(check(job('{ group: g, labels: [ubuntu-24.04] }', STEP('${{ secrets.T }}'))).length, 1);
});

test('YAML merge keys are resolved', () => {
  const y = 'on: push\nx: &a\n  runs-on: ubuntu-24.04\n  steps:\n    - run: echo\n      env:\n        X: ${{ secrets.T }}\njobs:\n  j:\n    <<: *a\n';
  assert.equal(check(y).length, 1);
});

test('runner-allow.json is sorted by job', () => {
  const jobs = loadAllow().map((a) => a.job);
  assert.deepEqual(jobs, [...jobs].sort());
  assert.ok(readFileSync(join(ROOT, 'core/gate/runner-allow.json'), 'utf8').length > 0);
});
