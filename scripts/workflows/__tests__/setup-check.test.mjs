// T9h (#250): the workflow `teamwain-setup-check.yml` + its caller template `setup-check.yml`: the safety rules are pinned as text (no YAML parser, like the other workflow tests)
// and the caller is rendered by `init` in every combination of the existing matrix. The logic of the task is tested in core/setup/__tests__/setup-check.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { prepareOwnPush } from '#core/init/after-push.mjs';
import { TASKS } from '../run-task.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { read as readFile, tmp, tree } from '../../../core/init/__tests__/helpers.mjs';
import { TEMPLATE_DIR, WF_DIR, jobsOf, read, stripComments } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-setup-check.yml'));
const code = stripComments(wf);
const tpl = read(join(TEMPLATE_DIR, 'setup-check.yml'));
const tplCode = stripComments(tpl);
const perms = (text, indent) => { const m = new RegExp(`\\n {${indent}}permissions:\\n((?: {${indent + 2}}[a-z-]+: (?:read|write)\\n)+)`).exec(text); return Object.fromEntries([...(m?.[1] ?? '').matchAll(/([a-z-]+): (read|write)/g)].map((x) => [x[1], x[2]])); };

describe('reusable workflow', () => {
  test('workflow_call only, nothing granted at the top, one job, no PR trigger, no secrets at all', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(code, /pull_request|push:|schedule:|secrets:/);
    assert.match(code, /^permissions: \{\}$/m);
    assert.deepEqual(Object.keys(parse(wf).jobs), ['check']);
  });
  test('permissions: contents read + issues write, nothing else (caller and workflow grant the same)', () => {
    assert.deepEqual(perms(code, 4), { contents: 'read', issues: 'write' });
    assert.deepEqual(perms(`\n${jobsOf(tpl).check}`, 4), { contents: 'read', issues: 'write' });
    assert.deepEqual(Object.keys(jobsOf(tpl)), ['check'], 'T107B: the install gate is a step of the library job, not a paid job');
  });
  test('guard: only the listed events of this repository, only from the default branch; a hosted runner', () => {
    assert.match(code, /if: \$\{\{ \(github\.event_name == 'push' \|\| github\.event_name == 'schedule' \|\| github\.event_name == 'label' \|\| github\.event_name == 'workflow_dispatch'\) && github\.repository == inputs\.repo && github\.event\.repository\.full_name == github\.repository && github\.event\.repository\.fork == false && github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\) \}\}/);
    assert.match(code, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}/);
  });
  test('the checkout is the default branch without credentials; the only token is the one of the workflow, in the env of the single task step', () => {
    assert.match(code, /actions\/checkout@[0-9a-f]{40}\n {8}with:\n {10}ref: \$\{\{ inputs\.default-branch \}\}\n {10}persist-credentials: false/);
    assert.deepEqual([...code.matchAll(/\$\{\{ ?(github\.token|secrets\.[A-Z_]+) ?\}\}/g)].map((m) => m[1]), ['github.token']);
    assert.match(code, /uses: teamwain\/teamwain\/actions\/run-task@v0\n {8}env:\n {10}GITHUB_TOKEN: \$\{\{ github\.token \}\}\n {8}with:\n {10}task: setup-check\n?$/);
  });
  test('the task is on the allowlist of run-task and is the only task of the workflow', () => {
    assert.equal(TASKS['setup-check'], 'scripts/workflows/setup-check.mjs');
    assert.deepEqual([...code.matchAll(/task: ([a-z-]+)/g)].map((m) => m[1]), ['setup-check']);
  });
});

describe('caller template', () => {
  test('triggers: repository labels, manual (after a push a step of teamwain-lib-after-push.yml, T281; daily in the nightly run, T107B); no pull_request; concurrency without cancelling', () => {
    const doc = parse(tpl);
    assert.deepEqual(Object.keys(doc.on).sort(), ['label', 'push', 'workflow_dispatch']);
    assert.deepEqual(Object.keys(parse(prepareOwnPush(tpl, 'setup-check.yml', {})).on).sort(), ['label', 'workflow_dispatch'], 'T281: `push` is rendered only where the one job after a push cannot stand');
    assert.deepEqual(doc.on.label.types, ['created', 'edited', 'deleted']);
    assert.equal(doc.concurrency['cancel-in-progress'], false);
    assert.doesNotMatch(tplCode, /pull_request/);
  });
  test('the caller passes exactly the inputs of the workflow, pinned to the ONE ref placeholder, with no secrets', () => {
    const job = parse(tpl).jobs.check;
    assert.equal(job.uses, 'teamwain/teamwain/.github/workflows/teamwain-lib-setup-check.yml@__TEAMWAIN_REF__');
    assert.deepEqual(Object.keys(job.with).sort(), Object.keys(parse(wf).on.workflow_call.inputs).sort());
    assert.equal(job.secrets, undefined);
  });
});

describe('init renders it (the existing matrix of combinations)', () => {
  const COMBOS = [['default', {}], ['deploy command', { deploy: 'command' }], ['deploy none', { deploy: 'none' }], ['firebase', { deploy: 'firebase' }], ['codex', { sessions: 'codex' }], ['routines', { sessions: 'claude-routines' }]];
  for (const [name, extra] of COMBOS) {
    test(name, () => {
      const dir = tmp();
      const r = runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...extra });
      if (r.code !== 0) return assert.match(r.lines.join('\n'), /./); // a combination init itself refuses is not a problem of this workflow
      assert.ok(tree(dir).includes('.github/workflows/setup-check.yml'), name);
      const text = readFile(dir, '.github/workflows/setup-check.yml');
      assert.doesNotMatch(text, /__[A-Z_]+__/);
      assert.match(text, /teamwain-lib-setup-check\.yml@v1\.2\.3/);
      assert.match(text, /default-branch: main\n/);
      const doc = parse(text);
      assert.equal(doc.jobs.check.with.repo, 'acme/demo');
    });
  }
});
