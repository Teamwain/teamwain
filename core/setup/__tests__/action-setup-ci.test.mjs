// T10a (#251): the composite action `actions/setup-ci` — its interface is fixed with #252 (inputs, output, where the code runs from); structural checks, actionlint is run by hand / in CI on a workflow that uses it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const text = readFileSync(new URL('../../../actions/setup-ci/action.yml', import.meta.url), 'utf8');
const action = parse(text);

test('interface: input issue-number (required), github-token (default: the token of the job), output summary', () => {
  assert.equal(action.inputs['issue-number'].required, true);
  assert.equal(action.inputs['github-token'].default, '${{ github.token }}');
  assert.ok(action.inputs['github-token'].required !== true);
  assert.equal(action.outputs.summary.value, '${{ steps.setup.outputs.summary }}');
  assert.equal(action.runs.using, 'composite');
});

test('it runs the code of THIS action (two levels up), with `--ci --from-issue`, and nothing from the inputs lands in the script text', () => {
  const step = action.runs.steps.find((s) => s.id === 'setup');
  assert.equal(step.run, 'node "$GITHUB_ACTION_PATH/../../bin/teamwain.mjs" setup --ci --from-issue "$ISSUE_NUMBER" --dir "$GITHUB_WORKSPACE"');
  assert.ok(!/\$\{\{/.test(step.run), 'no expression in the script');
  assert.equal(step.shell, 'bash');
  assert.equal(step.env.ISSUE_NUMBER, '${{ inputs.issue-number }}');
  assert.equal(step.env.GH_TOKEN, '${{ inputs.github-token }}');
});

test('third-party actions are pinned to a full SHA; the action does not check out another repository or install anything', () => {
  for (const s of action.runs.steps.filter((x) => x.uses)) assert.match(s.uses, /@[0-9a-f]{40}$/, s.uses);
  assert.ok(!/actions\/checkout|npm (ci|install)|curl|wget/.test(JSON.stringify(action.runs)));
});
