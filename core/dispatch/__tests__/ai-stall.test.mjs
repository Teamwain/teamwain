// T53 (#548): the pure decisions of the watcher "Claude did not start" (delay, window, one-time, veto of a fresh lastRun) and the read-only detection over a FAKE api. OFFLINE.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { STALL_GRACE_MIN, detectAiStall, findPending, firstStalled, itemVerdict, parseSchedule, stallBody, stallCardText, stallMarker } from '../ai-stall.mjs';
import { ROUTINES_URL } from '../ack.mjs';

const Z = (s) => Date.parse(`2026-12-17T${s}:00Z`);
const TZ = 'Europe/Prague'; // UTC+1 in December
const sched = (o = {}) => ({ minute: 17, lastRun: null, usagePct: null, usageAt: null, ...o });

describe('parseSchedule', () => {
  test('reads minute, lastRun and the optional usage; a broken file or a nonsense value is null, never a guess', () => {
    assert.deepEqual(parseSchedule('{"minute":17,"lastRun":"2026-12-17T09:17:00Z","usagePct":96.6,"usageAt":"2026-12-17T09:17:00Z"}'), { minute: 17, lastRun: Z('09:17'), usagePct: 97, usageAt: Z('09:17') });
    assert.equal(parseSchedule('{broken'), null);
    assert.equal(parseSchedule(''), null);
    assert.deepEqual(parseSchedule('{"minute":99,"usagePct":250,"lastRun":"x"}'), { minute: null, lastRun: null, usagePct: null, usageAt: null });
  });
});

describe('itemVerdict: the promise of the ack + 20 minutes', () => {
  const since = Z('10:05'); // the promise = 10:17Z (11:17 in Prague)
  test('delay: silent until the promise + grace, then stalled', () => {
    assert.equal(STALL_GRACE_MIN, 20);
    assert.equal(itemVerdict({ since, now: new Date(Z('10:36')), schedule: sched(), timeZone: TZ }).stalled, false);
    const v = itemVerdict({ since, now: new Date(Z('10:37')), schedule: sched(), timeZone: TZ });
    assert.equal(v.stalled, true);
    assert.equal(v.promisedAt, Z('10:17'));
  });
  test('a run after the promise (fresh lastRun) is a veto: the AI is alive', () => {
    assert.equal(itemVerdict({ since, now: new Date(Z('11:00')), schedule: sched({ lastRun: Z('10:18') }), timeZone: TZ }).stalled, false);
    assert.equal(itemVerdict({ since, now: new Date(Z('11:00')), schedule: sched({ lastRun: Z('09:17') }), timeZone: TZ }).stalled, true);
  });
  test('window: nothing is reported outside `ai.window` (the task does not run at night); the promise of a night item is the morning run', () => {
    const win = { from: 7, to: 22 };
    const nightSince = Z('01:05'); // 02:05 in Prague
    assert.equal(itemVerdict({ since: nightSince, now: new Date(Z('02:00')), schedule: sched(), timeZone: TZ, window: win }).stalled, false); // 03:00 Prague, outside
    assert.equal(itemVerdict({ since: nightSince, now: new Date(Z('06:10')), schedule: sched(), timeZone: TZ, window: win }).stalled, false); // promise 07:17 Prague = 06:17Z, grace not over
    const morning = itemVerdict({ since: nightSince, now: new Date(Z('06:40')), schedule: sched(), timeZone: TZ, window: win });
    assert.equal(morning.stalled, true);
    assert.equal(morning.promisedAt, Z('06:17'));
    assert.equal(itemVerdict({ since: Z('20:50'), now: new Date(Z('21:30')), schedule: sched(), timeZone: TZ, window: win }).stalled, false); // 22:30 Prague: outside again
  });
  test('T50h: over midnight (20-6): speaks at 23:00 and 3:00, never at noon', () => {
    const at = (s, now) => itemVerdict({ since: Z(s), now: new Date(Z(now)), schedule: sched(), timeZone: TZ, window: { from: 20, to: 6 } });
    assert.equal(at('19:05', '22:00').stalled, true); // since 20:05, now 23:00 in Prague
    assert.equal(at('00:05', '02:00').stalled, true); // since 1:05, now 3:00
    assert.equal(at('00:05', '11:00').stalled, false); // 12:00
    assert.equal(at('08:05', '11:00').promisedAt, Z('19:17')); // since 9:05: the first time is 20:17
  });
  test('no schedule file: the ack said "within an hour", so the promise is one hour after the start', () => {
    assert.equal(itemVerdict({ since, now: new Date(Z('11:10')), schedule: null, timeZone: TZ }).stalled, false);
    assert.equal(itemVerdict({ since, now: new Date(Z('11:26')), schedule: null, timeZone: TZ }).stalled, true);
  });
});

describe('firstStalled', () => {
  test('the oldest stalled item wins; one that is not late yet is skipped', () => {
    const pending = [{ number: 9, kind: 'idea', since: Z('10:40') }, { number: 7, kind: 'ready', since: Z('10:05') }];
    assert.equal(firstStalled({ pending, now: new Date(Z('10:45')), schedule: sched(), timeZone: TZ }).number, 7);
    assert.equal(firstStalled({ pending: [pending[0]], now: new Date(Z('10:45')), schedule: sched(), timeZone: TZ }), null);
    assert.equal(firstStalled({ pending: [], now: new Date(Z('10:45')), schedule: sched(), timeZone: TZ }), null);
  });
});

describe('texts', () => {
  test('cs / en / de: the reason, the link of Run now, and the last known usage only when it is known', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const plain = stallBody({ schedule: sched(), lang });
      assert.ok(plain.startsWith(stallMarker()));
      assert.ok(plain.includes(ROUTINES_URL));
      assert.doesNotMatch(plain, /stall\.|\{[a-z]+\}/, `${lang}: no raw key or placeholder`);
      assert.doesNotMatch(plain, /97/);
      assert.match(stallBody({ schedule: sched({ usagePct: 97 }), lang }), /97/);
    }
    assert.match(stallBody({ schedule: sched({ usagePct: 97 }), lang: 'cs' }), /Naposledy 97 % týdne — pravděpodobně vyčerpaný limit/);
    assert.match(stallBody({ schedule: sched(), lang: 'cs' }), /vyčerpaný limit předplatného nebo vypnutá úloha/);
  });
  test('the card sentence names the promised time in the zone of the project (or UTC when the zone is unknown)', () => {
    assert.equal(stallCardText({ promisedAt: Z('10:17'), schedule: sched(), timeZone: TZ, lang: 'cs' }), 'AI stojí od 11:17.');
    assert.match(stallCardText({ promisedAt: Z('10:17'), schedule: sched({ usagePct: 97 }), timeZone: 'Nope/Zone', lang: 'en' }), /since 10:17 UTC.*97%/);
  });
});

/** A fake read-only GitHub: answers by path; records every call. */
function fakeApi({ ready = [], idea = [], prs = [], events = {}, comments = {} } = {}) {
  const calls = [];
  const api = async (m, path) => {
    calls.push(`${m} ${path}`);
    if (path.includes('/events')) return events[Number(/issues\/(\d+)\/events/.exec(path)[1])] ?? [];
    if (path.includes('/comments')) return comments[Number(/issues\/(\d+)\/comments/.exec(path)[1])] ?? [];
    if (path.includes('/pulls?')) return prs;
    if (path.includes('labels=prompt%3Apripraveno')) return ready;
    if (path.includes('labels=teamwain%3Aidea')) return idea;
    return [];
  };
  return { api, calls };
}
const labeled = (label, at) => [{ event: 'labeled', label: { name: label }, created_at: at }];

describe('findPending / detectAiStall (read-only)', () => {
  test('a ready issue is waiting since its latest `labeled` event, not since its creation', async () => {
    const { api, calls } = fakeApi({ ready: [{ number: 7 }], events: { 7: [...labeled('prompt:pripraveno', '2026-12-17T08:00:00Z'), ...labeled('prompt:pripraveno', '2026-12-17T10:05:00Z')] } });
    assert.deepEqual(await findPending({ api, repo: 'acme/demo', readyLabel: 'prompt:pripraveno' }), [{ number: 7, kind: 'ready', since: Z('10:05') }]);
    assert.ok(calls.every((c) => c.startsWith('GET ')), 'only reads');
  });
  test('a draft PR with a REPORT and no review after it waits since the REPORT; a reviewed one does not; a PR (not an issue) in the label list is ignored', async () => {
    const report = { body: '## REPORT pro Chat\nhotovo', created_at: '2026-12-17T09:30:00Z' };
    const review = { body: '## RECENZE\n<!-- recenzent:abc -->', created_at: '2026-12-17T09:50:00Z' };
    const open = fakeApi({ prs: [{ number: 12, draft: true }], comments: { 12: [report] }, ready: [{ number: 30, pull_request: {} }] });
    assert.deepEqual(await findPending({ api: open.api, repo: 'acme/demo', readyLabel: 'prompt:pripraveno' }), [{ number: 12, kind: 'report', since: Z('09:30') }]);
    const done = fakeApi({ prs: [{ number: 12, draft: true }], comments: { 12: [report, review] } });
    assert.deepEqual(await findPending({ api: done.api, repo: 'acme/demo', readyLabel: 'prompt:pripraveno' }), []);
    const notDraft = fakeApi({ prs: [{ number: 12, draft: false }], comments: { 12: [report] } });
    assert.deepEqual(await findPending({ api: notDraft.api, repo: 'acme/demo', readyLabel: 'prompt:pripraveno' }), []);
  });
  test('detect: stalled -> the item and the schedule; empty queue or a fresh run -> null', async () => {
    const a = fakeApi({ idea: [{ number: 5 }], events: { 5: labeled('teamwain:idea', '2026-12-17T10:05:00Z') } });
    const base = { api: a.api, repo: 'acme/demo', readyLabel: 'prompt:pripraveno', timeZone: TZ };
    const hit = await detectAiStall({ ...base, scheduleText: '{"minute":17,"usagePct":97}', now: new Date(Z('10:45')) });
    assert.equal(hit.item.number, 5);
    assert.equal(hit.item.kind, 'idea');
    assert.equal(hit.schedule.usagePct, 97);
    assert.equal(await detectAiStall({ ...base, scheduleText: '{"minute":17,"lastRun":"2026-12-17T10:20:00Z"}', now: new Date(Z('10:45')) }), null);
    assert.equal(await detectAiStall({ api: fakeApi().api, repo: 'acme/demo', readyLabel: 'prompt:pripraveno', scheduleText: '{"minute":17}', now: new Date(Z('10:45')), timeZone: TZ }), null);
  });
});
