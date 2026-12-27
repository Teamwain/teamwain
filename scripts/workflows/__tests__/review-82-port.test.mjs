// Port fixes from the review of PR #82 (Opus attacker): fail-closed dry run, explicit events, records prefix, one-line args.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDryRun } from '../repo-sweep.mjs';
import { WF_DIR, read } from './wf-helpers.mjs';
import { join } from 'node:path';

test('port: úklid zapisuje jen při DRY_RUN=false; yes, prázdné, True = dry-run', () => {
  for (const v of ['yes', '', 'True', 'true', undefined]) assert.equal(isDryRun([], v === undefined ? {} : { DRY_RUN: v }), true, String(v));
  assert.equal(isDryRun([], { DRY_RUN: 'false' }), false);
  assert.equal(isDryRun(['--dry-run'], { DRY_RUN: 'false' }), true);
});

test('port: joby reusable workflows mají výslovně povolené události', () => {
  const wf = (f) => read(join(WF_DIR, f));
  assert.match(wf('teamwain-lib-prompt-label-sync.yml'), /\(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\) && github\.repository == inputs\.repo/);
  assert.match(wf('teamwain-lib-pr-tests.yml'), /if: \$\{\{ \(github\.event_name == 'pull_request' \|\| github\.event_name == 'workflow_dispatch'\) && github\.repository == inputs\.repo/); // T12b2: the dispatch of the revert PR
  assert.match(wf('teamwain-lib-fingerprints-check.yml'), /if: \$\{\{ github\.event_name == 'pull_request' && github\.repository == inputs\.repo && github\.event\.repository\.full_name == github\.repository && github\.event\.repository\.fork == false && inputs\.records-branch-prefix != ''/);
});

test('port: run-task odmítne víceřádkové args (read -a by zahodil další řádky)', () => {
  assert.match(read(join(WF_DIR, '..', '..', 'actions', 'run-task', 'action.yml')), /\*\$'\\n'\*\) echo "::error::run-task: args must be one line"; exit 2;;/);
});
