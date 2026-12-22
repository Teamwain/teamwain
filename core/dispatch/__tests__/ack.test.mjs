// T50d (#529): the instant ack of the hourly chat task (pure decisions + texts) and the clean start of the Dispatcher state.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { AI_FIRST_RUN_STATES, isChatTaskMode } from '../ai-mode.mjs';
import { ackBody, ackDecision, ackMarker, clock, localHour, nextRun, nextRunInWindow, scheduleMinute } from '../ack.mjs';
import { AI_WINDOW_ALWAYS, AI_WINDOW_DAY, hourInWindow, normalizeWindow, windowOfConfig } from '../ai-mode.mjs';
import { decideMode, judgeState } from '../actions-state.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';

const READY = 'prompt:pripraveno';
const issue = (over = {}) => ({ number: 7, author_association: 'OWNER', labels: [{ name: 'teamwain:idea' }], ...over });

describe('ai.mode flag', () => {
  test('only an explicit chat-task switches it on (no ai / routines-api = the old behaviour)', () => {
    assert.equal(isChatTaskMode({ ai: { mode: 'chat-task' } }), true);
    for (const c of [{}, { ai: {} }, { ai: { mode: 'routines-api' } }, null, undefined]) assert.equal(isChatTaskMode(c), false);
    assert.deepEqual([...AI_FIRST_RUN_STATES], ['bezi', 'review', 'slouceno']);
  });
});

describe('ackDecision', () => {
  test('a new issue with the idea label or the ready label: one `intake` key', () => {
    assert.deepEqual(ackDecision({ eventName: 'issues', event: { action: 'opened', issue: issue() }, readyLabel: READY }), { key: 'intake', number: 7 });
    assert.deepEqual(ackDecision({ eventName: 'issues', event: { action: 'opened', issue: issue({ labels: [{ name: READY }] }) }, readyLabel: READY }), { key: 'intake', number: 7 });
    // opened with both labels and the later `labeled` events share ONE key, so the workflow writes ONE comment per issue
    assert.equal(ackDecision({ eventName: 'issues', event: { action: 'labeled', label: { name: READY }, issue: issue() }, readyLabel: READY }).key, 'intake');
  });
  test('other labels, other actions (edited!), pull requests, outsiders: nothing', () => {
    const no = (eventName, event) => assert.equal(ackDecision({ eventName, event, readyLabel: READY }), null, JSON.stringify(event).slice(0, 80));
    no('issues', { action: 'edited', issue: issue() });
    no('issues', { action: 'labeled', label: { name: 'bug' }, issue: issue() });
    no('issues', { action: 'opened', issue: issue({ labels: [{ name: 'bug' }] }) });
    no('issues', { action: 'opened', issue: issue({ author_association: 'NONE' }) });
    no('issues', { action: 'opened', issue: issue({ pull_request: {} }) });
    no('pull_request', { action: 'opened', issue: issue() });
  });
  test('a comment of a person on an issue that waits for an answer: one key per comment; bots, outsiders and other issues are ignored', () => {
    const waiting = issue({ labels: [{ name: 'teamwain:ceka-na-info' }] });
    const c = (over = {}) => ({ id: 99, user: { type: 'User' }, author_association: 'OWNER', ...over });
    assert.deepEqual(ackDecision({ eventName: 'issue_comment', event: { action: 'created', issue: waiting, comment: c() }, readyLabel: READY }), { key: 'comment:99', number: 7 });
    for (const [iss, com] of [[waiting, c({ user: { type: 'Bot' } })], [waiting, c({ author_association: 'NONE' })], [issue(), c()], [waiting, null]]) {
      assert.equal(ackDecision({ eventName: 'issue_comment', event: { action: 'created', issue: iss, comment: com }, readyLabel: READY }), null);
    }
    assert.equal(ackDecision({ eventName: 'issue_comment', event: { action: 'edited', issue: waiting, comment: c() }, readyLabel: READY }), null);
  });
});

describe('the time promised', () => {
  test('scheduleMinute: a minute 0-59, anything else = null (never a guessed time)', () => {
    assert.equal(scheduleMinute('{"minute": 17}'), 17);
    assert.equal(scheduleMinute('{"minute": 0}'), 0);
    for (const bad of ['{"minute": 60}', '{"minute": -1}', '{"minute": "5"}', '{}', 'not json', '', undefined]) assert.equal(scheduleMinute(bad), null, String(bad));
  });
  test('nextRun is strictly after now: this hour when the minute is still ahead, else the next hour', () => {
    assert.equal(nextRun(new Date('2026-12-17T13:10:30Z'), 17).toISOString(), '2026-12-17T13:17:00.000Z');
    assert.equal(nextRun(new Date('2026-12-17T13:17:00Z'), 17).toISOString(), '2026-12-17T14:17:00.000Z');
    assert.equal(nextRun(new Date('2026-12-17T23:50:00Z'), 5).toISOString(), '2026-12-18T00:05:00.000Z');
  });
  test('clock: the time zone of the project; none / unknown = UTC and says so', () => {
    const d = new Date('2026-12-17T13:17:00Z');
    assert.deepEqual(clock(d, 'Europe/Prague'), { text: '14:17', utc: false });
    assert.deepEqual(clock(d, undefined), { text: '13:17', utc: true });
    assert.deepEqual(clock(d, 'Nowhere/Land'), { text: '13:17', utc: true });
  });
  test('ackBody: marker first, the time, the link to Run now; no schedule file = "within an hour"; all three languages', () => {
    const now = new Date('2026-12-17T13:10:00Z');
    const cs = ackBody({ key: 'intake', now, minute: 17, timeZone: 'Europe/Prague', lang: 'cs' });
    assert.ok(cs.startsWith(`${ackMarker('intake')}\n✓ Přijato. Claude se do toho pustí nejpozději v 14:17.`));
    assert.match(cs, /claude\.ai\/code\/routines/);
    assert.match(ackBody({ key: 'intake', now, minute: 17, lang: 'en' }), /by 13:17 UTC at the latest/);
    assert.match(ackBody({ key: 'intake', now, minute: null, lang: 'cs' }), /do hodiny/);
    assert.match(ackBody({ key: 'intake', now, minute: 17, timeZone: 'Europe/Prague', lang: 'de' }), /um 14:17 los/);
    resetMissing();
    for (const lang of LANGUAGES) ackBody({ key: 'k', now, minute: 5, timeZone: 'UTC', lang });
    assert.deepEqual(missingKeys(), []);
  });
});

describe('T50f (#535): the window of the hourly task', () => {
  const PRAGUE = 'Europe/Prague'; // winter: UTC+1
  test('normalizeWindow / windowOfConfig: "always" or {from < to}; anything else = null, a config without it = always', () => {
    assert.equal(normalizeWindow('always'), 'always');
    assert.deepEqual(normalizeWindow({ from: 7, to: 22 }), { from: 7, to: 22 });
    for (const bad of [null, undefined, 'day', {}, { from: 7 }, { from: 22, to: 7 }, { from: 7, to: 7 }, { from: -1, to: 5 }, { from: 0, to: 25 }, { from: 7.5, to: 9 }]) assert.equal(normalizeWindow(bad), null, JSON.stringify(bad));
    assert.equal(windowOfConfig({}), AI_WINDOW_ALWAYS);
    assert.equal(windowOfConfig({ ai: { mode: 'chat-task', window: { from: 8, to: 18 } } }).to, 18);
    assert.equal(windowOfConfig({ ai: { window: 'nonsense' } }), AI_WINDOW_ALWAYS);
  });
  test('hourInWindow: from <= hour < to (21:xx runs, 22:xx does not)', () => {
    assert.deepEqual(AI_WINDOW_DAY, { from: 7, to: 22 });
    assert.equal(hourInWindow(7, AI_WINDOW_DAY), true);
    assert.equal(hourInWindow(21, AI_WINDOW_DAY), true);
    assert.equal(hourInWindow(22, AI_WINDOW_DAY), false);
    assert.equal(hourInWindow(3, AI_WINDOW_DAY), false);
    assert.equal(hourInWindow(3, 'always'), true);
  });
  test('localHour: the hour in the zone; none / unknown = UTC', () => {
    const d = new Date('2026-12-17T02:16:00Z');
    assert.equal(localHour(d, PRAGUE), 3);
    assert.equal(localHour(d, undefined), 2);
    assert.equal(localHour(d, 'Nowhere/Land'), 2);
  });
  test('created at 3:16 (Prague): the first run of the morning, 7:MM', () => {
    const now = new Date('2026-12-17T02:16:00Z');
    assert.equal(nextRunInWindow(now, 20, PRAGUE, AI_WINDOW_DAY).toISOString(), '2026-12-17T06:20:00.000Z'); // 07:20 Prague
    assert.equal(nextRunInWindow(now, 20, PRAGUE, 'always').toISOString(), '2026-12-17T02:20:00.000Z');
  });
  test('created at 21:50 with minute :24: 22:24 is outside, so 7:24 the next day', () => {
    const now = new Date('2026-12-17T20:50:00Z'); // 21:50 Prague
    assert.equal(nextRunInWindow(now, 24, PRAGUE, AI_WINDOW_DAY).toISOString(), '2026-12-18T06:24:00.000Z');
  });
  test('inside the window nothing changes: 14:10 with :17 = 14:17; 21:10 with :17 = 21:17 (the last run of the day)', () => {
    assert.equal(nextRunInWindow(new Date('2026-12-17T13:10:00Z'), 17, PRAGUE, AI_WINDOW_DAY).toISOString(), '2026-12-17T13:17:00.000Z');
    assert.equal(nextRunInWindow(new Date('2026-12-17T20:10:00Z'), 17, PRAGUE, AI_WINDOW_DAY).toISOString(), '2026-12-17T20:17:00.000Z');
  });
  test('a half-hour zone and a summer clock still land in the window', () => {
    assert.equal(localHour(nextRunInWindow(new Date('2026-12-17T20:00:00Z'), 10, 'Asia/Kolkata', AI_WINDOW_DAY), 'Asia/Kolkata'), 7);
    const summer = nextRunInWindow(new Date('2026-07-01T21:30:00Z'), 5, PRAGUE, AI_WINDOW_DAY); // 23:30 Prague (UTC+2)
    assert.equal(summer.toISOString(), '2026-07-02T05:05:00.000Z'); // 07:05 Prague
  });
  test('ackBody: outside the window = "in the morning at 07:MM (your time)"; inside = the old sentence; UTC fallback says UTC; all three languages', () => {
    const night = new Date('2026-12-17T02:16:00Z');
    const cs = ackBody({ key: 'intake', now: night, minute: 20, timeZone: PRAGUE, lang: 'cs', window: AI_WINDOW_DAY });
    assert.ok(cs.startsWith(`${ackMarker('intake')}\n✓ Přijato. Claude se do toho pustí ráno v 07:20 (tvůj čas).`));
    assert.match(cs, /claude\.ai\/code\/routines/);
    assert.match(ackBody({ key: 'k', now: night, minute: 20, timeZone: PRAGUE, lang: 'en', window: AI_WINDOW_DAY }), /in the morning at 07:20 \(your time\)/);
    assert.match(ackBody({ key: 'k', now: night, minute: 20, timeZone: PRAGUE, lang: 'de', window: AI_WINDOW_DAY }), /morgens um 07:20 los \(deine Zeit\)/);
    assert.match(ackBody({ key: 'k', now: new Date('2026-12-17T00:30:00Z'), minute: 20, lang: 'en', window: AI_WINDOW_DAY }), /at 07:20 \(UTC\)/);
    assert.match(ackBody({ key: 'k', now: new Date('2026-12-17T13:10:00Z'), minute: 17, timeZone: PRAGUE, lang: 'cs', window: AI_WINDOW_DAY }), /nejpozději v 14:17/);
    assert.match(ackBody({ key: 'k', now: night, minute: 20, timeZone: PRAGUE, lang: 'cs' }), /nejpozději v 03:20/, 'no window = round the clock, as before');
    resetMissing();
    for (const lang of LANGUAGES) ackBody({ key: 'k', now: night, minute: 5, timeZone: 'UTC', lang, window: AI_WINDOW_DAY });
    assert.deepEqual(missingKeys(), []);
  });
});

describe('Dispatcher state: the clean start', () => {
  test('the very first run (no cache) is trusted without confirm_state; a lost state later is not', () => {
    const first = decideMode({ configured: 'live', judged: judgeState({ restored: false, marker: null }), cleanStart: true });
    assert.deepEqual([first.mode, first.status], ['live', 'ok']);
    assert.match(first.reason, /clean start/);
    const later = decideMode({ configured: 'live', judged: 'missing', cleanStart: false });
    assert.deepEqual([later.mode, later.status], ['shadow', 'unconfirmed']);
  });
  test('backward compatible: without the argument the behaviour is the old one; a damaged state is never a clean start', () => {
    assert.equal(decideMode({ configured: 'live', judged: 'missing' }).mode, 'shadow');
    for (const judged of ['invalid', 'unclean', 'unconfirmed']) assert.equal(decideMode({ configured: 'live', judged, cleanStart: true }).mode, 'shadow', judged);
    assert.equal(decideMode({ configured: 'shadow', judged: 'missing', cleanStart: true }).mode, 'shadow', 'configured shadow stays shadow');
  });
});
