// T53 (#548, review): the schedule of the watcher: every 2 hours, only in the hours of `ai.window`, UTC, byte-stable all year.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { stallCron, referenceOffsetMin } from '../ai-stall-cron.mjs';
import { AI_WINDOW_DAY, hourInWindow } from '../ai-mode.mjs';
import { localHour } from '../ack.mjs';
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
  test('T50h: 20-6 over midnight = local 20, 22, 0, 2, 4 only', () => {
    assert.equal(stallCron({ window: { from: 20, to: 6 }, timeZone: 'UTC' }), '41 0,2,4,20,22 * * *');
    assert.equal(stallCron({ window: { from: 20, to: 6 }, timeZone: 'Europe/Prague' }), '41 1,3,19,21,23 * * *');
    assert.equal(stallCron({ window: { from: 23, to: 1 }, timeZone: 'UTC' }), '41 23 * * *');
  });
  test('hours wrap over midnight (a zone far east / west), a half-hour zone shifts the minute, an unknown zone = UTC', () => {
    assert.equal(stallCron({ window: { from: 6, to: 12 }, timeZone: 'Pacific/Auckland' }), '41 17,19,21 * * *'); // UTC+13 in January
    assert.equal(stallCron({ window: { from: 8, to: 12 }, timeZone: 'America/Los_Angeles' }), '41 16,18 * * *'); // UTC-8
    assert.equal(stallCron({ window: { from: 8, to: 12 }, timeZone: 'Asia/Kolkata' }), '11 3,5 * * *'); // UTC+5:30
    assert.equal(stallCron({ window: { from: 8, to: 10 }, timeZone: 'Mars/Olympus' }), '41 8 * * *');
  });
  test('T50h: every pair of hours has a run inside in January AND in July (the clock change must not silence a short window)', () => {
    for (const timeZone of ['Europe/Prague', 'America/New_York', 'Australia/Sydney', 'Australia/Lord_Howe']) for (let from = 0; from <= 23; from += 1) for (let to = 1; to <= 24; to += 1) {
      if (from === to) continue;
      const window = { from, to };
      const cron = stallCron({ window, timeZone });
      assert.deepEqual(cronProblems(cron), [], cron);
      const [minute, hours] = cron.split(' ');
      for (const month of [0, 6]) {
        const inside = hours.split(',').filter((h) => hourInWindow(localHour(new Date(Date.UTC(2026, month, 15, Number(h), Number(minute))), timeZone), window));
        assert.ok(inside.length >= 1, `${timeZone} ${from}-${to} month ${month + 1}: ${cron}`);
      }
    }
  });
  test('T50h: only a window that needs it gets the extra run; 7-22 and `always` keep the cron of the reference date', () => {
    assert.equal(stallCron({ window: { from: 8, to: 9 }, timeZone: 'Europe/Prague' }), '41 6,7 * * *');
    assert.equal(stallCron({ window: { from: 8, to: 10 }, timeZone: 'Australia/Sydney' }), '41 21,22 * * *');
    assert.equal(stallCron({ window: { from: 8, to: 10 }, timeZone: 'Europe/Prague' }), '41 7 * * *', '9:41 in summer is still inside');
    assert.equal(stallCron({ window: AI_WINDOW_DAY, timeZone: 'America/New_York' }), '41 0,2,12,14,16,18,20,22 * * *');
    assert.equal(stallCron({ window: AI_WINDOW_DAY, timeZone: 'Australia/Sydney' }), '41 0,2,4,6,8,10,20,22 * * *');
    assert.equal(stallCron({ window: 'always', timeZone: 'Europe/Prague' }), '41 1,3,5,7,9,11,13,15,17,19,21,23 * * *');
  });
  test('the offset comes from a fixed reference date, so the rendering does not change with the clock change', () => {
    assert.equal(referenceOffsetMin('Europe/Prague'), 60);
    assert.equal(referenceOffsetMin('UTC'), 0);
  });
});
