// Review #109: `--flag=NAME=value` must pass ARG_RE (prepare-dotenv / check-functions-env `--line`); smuggling stays refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARG_RE } from '../run-task.mjs';

test('ARG_RE accepts `=` inside a --flag value, nothing else loosened', () => {
  assert.ok(ARG_RE.test('--line=API_URL=https://x.example/a'));
  assert.ok(!ARG_RE.test('NAME=value'), 'bare value with = still refused');
  assert.ok(!ARG_RE.test('-x=1'));
  assert.ok(!ARG_RE.test('--line=a b'));
  assert.ok(!ARG_RE.test('--line=$(id)'));
});
