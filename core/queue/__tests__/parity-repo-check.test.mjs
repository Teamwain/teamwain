// Parity port of the part of upstream issue-repo-check.test.mjs that lives in core (the new-file marker in `touches`).
// The repo check itself (checkIssueAgainstRepo, touchExists, CLI --repo) is not in core: see docs/parity-skip/queue.json.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseMeta, validateIssue } from '#core/queue/prompt-issue.mjs';
import { body, cfg } from './parity-helpers.mjs';

describe('touches: existence a značka nového souboru', () => {
  test('parseMeta odstraní + a zapíše newFiles; validateIssue projde', () => {
    const b = body({ meta: { touches: 'scripts/ops/prompt-queue.mjs, +scripts/ops/lib/new.mjs' }, model: 'Sonnet' });
    const { meta } = parseMeta(b, cfg);
    assert.deepEqual(meta.touches, ['scripts/ops/prompt-queue.mjs', 'scripts/ops/lib/new.mjs']);
    assert.deepEqual(meta.newFiles, ['scripts/ops/lib/new.mjs']);
    assert.deepEqual(validateIssue(b, cfg), []);
  });
});
