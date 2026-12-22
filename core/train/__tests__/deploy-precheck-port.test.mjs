// Port fixes (review PR #74): a deploy-adapter failure / non-string records prefix must not read as "no records PR" (POUCENI #927).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePrecheck, openRecordsPrs } from '#core/train/deploy-precheck.mjs';

const pulls = [{ number: 9, head: { ref: 'deploy-records/run-1' } }];

test('port: prefix z adapteru — chyba / ne-řetězec = důvod (schválení se nespotřebuje); \'\' = adapter nepíše otisky', async () => {
  for (const prefix of [new Error('adapter boom'), undefined, null, 42]) {
    const r = await evaluatePrecheck({ listOpenPulls: async () => pulls, prefix });
    assert.equal(r.ok, false, String(prefix));
    assert.match(r.reasons.join(), /nelze ověřit otevřená PR s otisky/);
  }
  assert.equal((await evaluatePrecheck({ listOpenPulls: async () => pulls, prefix: '' })).ok, true);
  assert.equal((await evaluatePrecheck({ listOpenPulls: async () => pulls, prefix: 'deploy-records/' })).ok, false);
  assert.throws(() => openRecordsPrs(pulls, undefined));
  assert.deepEqual(openRecordsPrs(pulls, ''), []);
});
