// T94l (#967): what the person reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runs } from './switch-words.mjs';

test('every state has words in every language: what happens, how to go back, what cannot be taken back', async () => {
  for (const lang of ['cs', 'en', 'de']) {
    for (const [name, lines] of await runs(lang)) assert.doesNotMatch(lines.join('\n'), /takeover\.(?!parts)|switch\.|\{\w+\}|undefined|\[object/, `${lang} ${name}`);
  }
  const en = Object.fromEntries(await runs('en'));
  assert.match(en.ready.join('\n'), /old-train\.yml[^]*How to go back:[^]*takeover back merge --yes[^]*cannot be taken back:[^]*merges in the meantime[^]*Nothing has changed yet/);
  assert.match(en.done.join('\n'), /switched on/);
  assert.match(en.notUndone.join('\n'), /could not even be fully returned[^]*TEAMWAIN_MERGE_ENABLED/);
  assert.match(en.backBusy.join('\n'), /still finishing: teamwain-captain\.yml/);
});
