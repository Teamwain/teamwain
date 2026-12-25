// Ported from <upstream> scripts/ops/__tests__/token-watch.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the TG-MENE-2 (#1484) describe: routing of a change of the stage (T2z-DOLADENI-PARITA-JMENA).
// Port change: the key is `notifyRouting` (upstream: a key named after the chat service; the channel is the notify adapter), the routing is the data of the project work queue (the sample has none, so the test supplies it),
// the source scan reads the split loop file dispatcher.mjs and the sender is `notify.send` instead of the chat call.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveRouting, stageIsQuiet } from '../start-watch.mjs';
import { wq as sampleWq } from './work-helpers.mjs';

describe('TG-MENE-2: změna stupně', () => {
  const wq = { ...sampleWq, notifyRouting: { watches: 'state-issue', escalateAfterMin: 360 } };
  const src = readFileSync(new URL('../dispatcher.mjs', import.meta.url), 'utf8');
  test('work-queue.json: notifyRouting.watches = state-issue, eskalace 360 min', () => {
    assert.deepEqual(resolveRouting(wq), { stateIssueOnly: true, escalateAfterMin: 360 });
    assert.deepEqual(resolveRouting(sampleWq), { stateIssueOnly: false, escalateAfterMin: 360 }, 'no routing in the data = the notify channel gets everything (fail safe)');
  });
  test('stupeň 🟡 → bez sendTg (řádek do tick.lines), 🔴 → sendTg', () => {
    assert.equal(stageIsQuiet(wq, '🟡'), true);
    assert.equal(stageIsQuiet(wq, '🔴'), false);
    assert.equal(stageIsQuiet(sampleWq, '🟡'), false, 'without the routing nothing is quiet');
    assert.match(src, /stageIsQuiet\(wq, watch\.stage\) && \(tick\.lines\.push\(stageMessage\(watch, \{ timeZone \}\)\), true\)/);
    assert.match(src, /prev\.lastStage !== watch\.stage && !stageQuiet\) \{[\s\S]{0,120}notify\.send\(stageMessage\(watch, \{ timeZone \}\)/);
  });
});
