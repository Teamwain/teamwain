// T100g (#1121): the number of files goes with the approved text from the frame to the idea, where the project counts it. One file alone starts no question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { countFiles } from '#core/connections/state.mjs';

const require = createRequire(import.meta.url);
const FILE = require('../../../wizard/js/soubor.js'), FRAME = require('../../../wizard/js/soubor-ram.js'), HAND = require('../../../wizard/js/predat.js');
const CONSENT = [{ topic: 'description', version: 1, text: 'Vím.' }];
const message = (files) => FILE.approvedMessage('Popis <!-- teamwain-files v1 9 -->', CONSENT, new Set(['description']), 'cs', new Date('2026-12-26T12:00:00Z'), files);
const issue = (files) => HAND.ideaIssue(FRAME.readApproved(message(files), false), '1111-aaaa', (k) => k);

test('27 files are 27 in the project, one is one, a wish has none', () => {
  assert.equal(countFiles(issue(27), [], []), 27);
  assert.equal(countFiles(issue(1), [], []), 1);
  const later = { user: { login: 'anna', type: 'User' }, body: '[b.xlsx](https://github.com/user-attachments/files/2/b.xlsx)' };
  assert.equal(countFiles(issue(1), [later], ['anna']), 2); // the second file came later on GitHub
  assert.equal(countFiles(HAND.ideaIssue({ text: 'Chci appku', consent: null, plain: true }, '1111-aaaa', (k) => k), [], []), 0);
  assert.deepEqual(Object.keys(message(1)), ['type', 'text', 'consent']);
});

test('another number than a whole one above one is not taken from the frame', () => {
  for (const files of [1, 0, -2, 2.5, '27', 1000, null]) assert.equal(FRAME.readApproved({ ...message(2), files }, false), null, String(files));
  assert.equal(FRAME.readApproved(message(60), false).files, 60);
});
