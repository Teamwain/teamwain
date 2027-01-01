// T267 (#1604): an edited review is no approval, so no guide may tell an AI to edit a comment
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES } from './sample.mjs';

/** Lines that change a comment that is already there (the text of an issue is another thing: `issues/<N>`). */
const editsComment = (text) => text.split('\n').filter((l) => /issues\/comments\/|\bPATCH\w*\b[^.]{0,40}(?:koment|comment|kommentar)/i.test(l));
describe('no guide edits a review', () => {
  for (const lang of ['cs', 'en', 'de']) {
    const dir = join(TEMPLATES, lang, 'routines');
    test(`${lang}: no guide leads to an edit of a comment, and the reviewer takes only an unedited approval`, () => {
      const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
      assert.ok(files.length >= 10);
      for (const f of files) assert.deepEqual(editsComment(readFileSync(join(dir, f), 'utf8')), [], f);
      const reviewer = readFileSync(join(dir, 'recenzent.md'), 'utf8');
      assert.match(reviewer, /\*\*[^*\n]*`chat-ok`[^*\n]*`updated_at` ≠ `created_at`[^*\n]*\*\*/, 'an edited chat-ok');
      assert.match(reviewer, /review\.approved\}\}…`[^\n]*`updated_at` ≠ `created_at`|schváleno…`[^\n]*`updated_at` ≠ `created_at`/, 'an edited approval');
    });
  }
  test('self-test: the old step of the watch is found', () => {
    assert.equal(editsComment('doplň ji **PATCHem tohoto komentáře** (`gh api -X PATCH repos/<repo>/issues/comments/<id>`').length, 1);
    assert.equal(editsComment('add it by **a PATCH of this comment**').length, 1);
    assert.equal(editsComment('teprve pak PATCH těla; ověř `gh api repos/<repo>/issues/<N>`').length, 0);
  });
});
