// T2g4b4 (#106): the REAL guard steps of teamwain-deploy-rules.yml ("Check the inputs", "What to deploy (a strict list)") are taken out of the YAML and run by bash (no copy of the logic in the test; like
// deploy-new-fn-input.test.mjs). The only process started is `bash` over the script of one step; nothing here starts a workflow or touches a network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WF_DIR, jobsOf, read } from './wf-helpers.mjs';

const TEXT = read(join(WF_DIR, 'teamwain-lib-deploy-rules.yml'));
const guard = jobsOf(TEXT).guard;
const steps = guard.split(/\n {6}- /).slice(1).map((s) => `- ${s}`);
function script(re) {
  const step = steps.find((s) => re.test(/name: (.*)/.exec(s)?.[1] ?? ''));
  assert.ok(step, `step ${re}`);
  const lines = step.split('\n');
  const r = lines.findIndex((l) => /^ {8}run: \|$/.test(l));
  assert.ok(r >= 0, 'the step has a run block');
  return lines.slice(r + 1).map((l) => l.slice(10)).join('\n');
}
const CHECK = script(/^Check the inputs$/);
const WHAT = script(/^What to deploy/);
const GOOD = { IN_PROJECT: 'demo-project-1', IN_FIREBASE_TOOLS: '15.4.0', IN_NODE_VERSION: '22', IN_APPROVAL_ENV: 'rules-deploy', IN_DRY_RUN: 'false', IN_WHAT: 'all', GITHUB_SHA: '73a0a5128247aabbccddeeff00112233445566ff' };
function run(code, patch = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rules-input-'));
  const out = join(dir, 'out');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-e', '-c', code], { env: { PATH: process.env.PATH, ...GOOD, ...patch, GITHUB_OUTPUT: out }, encoding: 'utf8' });
  return { code: r.status, output: readFileSync(out, 'utf8'), err: r.stdout + r.stderr };
}

describe('deploy rules workflow: the real guard steps (run by bash)', () => {
  test('valid inputs pass; a dry run without an approval environment passes (only a real run needs it)', () => {
    assert.equal(run(CHECK).code, 0);
    assert.equal(run(CHECK, { IN_DRY_RUN: 'true', IN_APPROVAL_ENV: '' }).code, 0);
  });
  test('fail closed: a REAL run without an approval environment is refused', () => {
    const r = run(CHECK, { IN_DRY_RUN: 'false', IN_APPROVAL_ENV: '' });
    assert.equal(r.code, 1);
    assert.match(r.err, /needs the input approval-environment/);
  });
  test('invalid project id, tool version, node version and environment name are refused (nothing odd reaches a later step)', () => {
    for (const patch of [{ IN_PROJECT: 'Bad_Project' }, { IN_PROJECT: 'a' }, { IN_PROJECT: 'x;y-1234' }, { IN_PROJECT: '' }, { IN_FIREBASE_TOOLS: 'latest' }, { IN_FIREBASE_TOOLS: '15.4' }, { IN_FIREBASE_TOOLS: '15.4.0 && id' },
      { IN_NODE_VERSION: '22; id' }, { IN_NODE_VERSION: '' }, { IN_APPROVAL_ENV: 'a b' }, { IN_APPROVAL_ENV: 'x$(id)' }]) assert.equal(run(CHECK, patch).code, 1, JSON.stringify(patch));
  });
  test('what: exactly the four values; the output carries --only, --scope and the target = 12 characters of the commit + the scope; anything else stops the run', () => {
    const want = { 'firestore-rules': ['firestore:rules', 'rules'], 'firestore-indexes': ['firestore:indexes', 'indexes'], 'storage-rules': ['storage', 'storage'], all: ['firestore:rules,firestore:indexes,storage', 'all'] };
    for (const [what, [only, scope]] of Object.entries(want)) {
      const r = run(WHAT, { IN_WHAT: what });
      assert.equal(r.code, 0, what);
      assert.equal(r.output, `target=73a0a5128247-${what}\nonly=${only}\nscope=${scope}\n`);
    }
    for (const bad of ['', 'ALL', 'all ', 'rules', 'storage', 'firestore-rules,all', 'all;id', '*']) assert.equal(run(WHAT, { IN_WHAT: bad }).code, 1, JSON.stringify(bad));
  });
});
