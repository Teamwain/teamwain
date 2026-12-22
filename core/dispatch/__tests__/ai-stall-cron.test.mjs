// T53 (#548, review): the schedule of the watcher: every 2 hours, only in the hours of `ai.window`, UTC, byte-stable all year.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { stallCron, referenceOffsetMin } from '../ai-stall-cron.mjs';
import { AI_WINDOW_DAY } from '../ai-mode.mjs';
import { cronProblems } from '../../init/workflows.mjs';

const runsPerDay = (cron) => cron.split(' ')[1].split(',').length;

describe('stallCron', () => {
  test('day window in Prague (UTC+1 at the reference date): local 7, 9 ... 21 = UTC 6, 8 ... 20 at minute 41', () => {
    assert.equal(stallCron({ window: AI_WINDOW_DAY, timeZone: 'Europe/Prague' }), '41 6,8,10,12,14,16,18,20 * * *');
  });
  test('`always` = round the clock every 2 hours; UTC is not shifted', () => {
    assert.equal(stallCron({ window: 'always', timeZone: 'UTC' }), '41 0,2,4,6,8,10,12,14,16,18,20,22 * * *');
  });
  test('the budget: the day window is 8 runs a day (~240 min/month), `always` 12; every result is a valid GitHub cron', () => {
    for (const [window, n] of [[AI_WINDOW_DAY, 8], ['always', 12]]) {
      const cron = stallCron({ window, timeZone: 'Europe/Prague' });
      assert.equal(runsPerDay(cron), n);
      assert.deepEqual(cronProblems(cron), []);
    }
  });
  test('hours wrap over midnight (a zone far east / west), a half-hour zone shifts the minute, an unknown zone = UTC', () => {
    assert.equal(stallCron({ window: { from: 6, to: 12 }, timeZone: 'Pacific/Auckland' }), '41 17,19,21 * * *'); // UTC+13 in January
    assert.equal(stallCron({ window: { from: 8, to: 12 }, timeZone: 'America/Los_Angeles' }), '41 16,18 * * *'); // UTC-8
    assert.equal(stallCron({ window: { from: 8, to: 12 }, timeZone: 'Asia/Kolkata' }), '11 3,5 * * *'); // UTC+5:30
    assert.equal(stallCron({ window: { from: 8, to: 10 }, timeZone: 'Mars/Olympus' }), '41 8 * * *');
  });
  test('the offset comes from a fixed reference date, so the rendering does not change with the clock change', () => {
    assert.equal(referenceOffsetMin('Europe/Prague'), 60);
    assert.equal(referenceOffsetMin('UTC'), 0);
  });
});
