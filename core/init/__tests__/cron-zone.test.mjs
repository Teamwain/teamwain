// T74f (#875), T107B (#1238): the captain, the deploy window, the summaries, the nightly run and the canary run at a local time of the project. The rendered workflows are checked with the REAL guards of the scripts.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { CANARY_HOURS, zoneParts } from '#core/dispatch/canary.mjs';
import { DAY_SUMMARY_AT, inDayWindow } from '#core/train/day-summary.mjs';
import { inSummaryWindow } from '#core/train/night-summary.mjs';
import { decide } from '#core/train/window-guard.mjs';
import { matchSchedule, scheduledAt } from '#core/train/window.mjs';
import { DEFAULT_WINDOWS, NIGHTLY_AT, applyCrons, cronsForWindows, dailyCron, zoneOffsets } from '../cron-zone.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { buildPlan } from '../plan.mjs';
import { runSync } from '../sync.mjs';
import { read, tmp } from './helpers.mjs';

const TEMPLATES = join(import.meta.dirname, '..', '..', '..', 'templates');
const template = (f) => readFileSync(join(TEMPLATES, 'workflows', f), 'utf8');
const starter = (f) => JSON.parse(readFileSync(join(TEMPLATES, 'starter', f), 'utf8'));
const FILES = ['captain.yml', 'window.yml', 'day-summary.yml', 'teamwain-nightly.yml', 'canary.yml'];
const INSTALLED = { 'captain.yml': 'teamwain-captain.yml', 'window.yml': 'teamwain-window.yml' };
/** A schedule without `timezone` runs in UTC (the line is left out for UTC, actionlint refuses the name). */
const scheduleOf = (text) => (parse(text).on.schedule ?? []).map((s) => ({ cron: s.cron, timezone: s.timezone ?? 'UTC' }));
const cronsOf = (text) => scheduleOf(text).map((s) => s.cron);
const zonesOf = (text) => [...new Set(scheduleOf(text).map((s) => s.timezone))];

const config = (timezone, patch = (c) => c) => parseProjectConfig(patch(starterConfig({ repo: 'acme/demo', owner: 'acme', deploy: 'none', timezone })));
const train = (timezone, windows) => { const t = starter('release-train.json'); return { ...t, timezone, windows: { ...t.windows, ...windows } }; };
/** Template file -> the rendered text, through the same plan `init` / `sync` use. */
function rendered(cfg, releaseTrain) {
  const plan = buildPlan(cfg, { vars: { teamwainDir: '/srv/pin' }, ref: 'v1.2.3', releaseTrain, dispatch: { label: { canary: 'canary' } } });
  assert.deepEqual(plan.errors, []);
  return Object.fromEntries(FILES.map((f) => [f, plan.files.find((x) => x.path === `.github/workflows/${INSTALLED[f] ?? f}`)?.text]));
}
/** The instants (UTC) GitHub starts the crons of a rendered file at on one local day; a list of hours (canary) = more of them. */
const starts = (text, [y, m, d]) => scheduleOf(text).flatMap(({ cron, timezone }) => {
  const [min, hours] = cron.split(' ');
  return hours.split(',').map((h) => ({ cron, timezone, at: scheduledAt(`${min} ${h} * * *`, new Date(Date.UTC(y, m - 1, d, 12) + 86400000 / 2), timezone) }));
});
/** How many runs of the day each window gets, decided by the guards of the scripts: { 'captain 11:30': 1, ... }, and how many runs there are at all. */
function hits(texts, cfg, day) {
  const out = {};
  const count = (key, yes) => { out[key] = (out[key] ?? 0) + (yes ? 1 : 0); };
  let runs = 0;
  for (const [kind, file] of [['captain', 'captain.yml'], ['deploy', 'window.yml']]) {
    // the zone the guard gets is the input `schedule-timezone` of the caller, not the one of `on:`
    const scheduleZone = Object.values(parse(texts[file]).jobs)[0].with['schedule-timezone'];
    const list = starts(texts[file], day);
    runs += list.length;
    for (const target of cfg.windows[kind]) for (const { cron, at } of list) {
      const s = matchSchedule({ schedule: cron, scheduleZone, createdAt: new Date(at.getTime() + 5 * 60000) }, cfg, kind); // GitHub starts the run 5 minutes late
      count(`${kind} ${target}`, s.go && s.target === target);
    }
  }
  const each = (file, fn) => starts(texts[file], day).forEach(({ at }) => { runs += 1; fn(at); });
  const night = { timezone: cfg.timezone, nightShift: starter('work-queue.json').nightShift };
  each('day-summary.yml', (t) => count('day summary', inDayWindow(t, cfg.timezone)));
  each('teamwain-nightly.yml', (t) => count('night summary', inSummaryWindow(t, night)));
  for (const h of CANARY_HOURS) starts(texts['canary.yml'], day).forEach(({ at }) => count(`canary ${h}`, zoneParts(at, cfg.timezone).hour === h));
  return { out, runs };
}
const onlyOnes = (h) => Object.fromEntries(Object.keys(h).map((k) => [k, 1]));

const WINTER = [2026, 1, 15];
const SUMMER = [2026, 7, 15];
const DAYS = [WINTER, [2026, 2, 25], SUMMER, [2026, 10, 15]]; // 25 February = Ramadan in Morocco (another offset for a few weeks)
const ZONES = ['Europe/Prague', 'UTC', 'America/New_York', 'America/Los_Angeles', 'America/St_Johns', 'Asia/Tokyo', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Sydney', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Pacific/Honolulu', 'America/Santiago', 'Africa/Casablanca'];

describe('the rendered crons', () => {
  for (const zone of ZONES) test(`${zone}: exactly one run falls into every window, in winter and in summer, and none starts for nothing`, () => {
    const cfg = train(zone);
    const texts = rendered(config(zone), cfg);
    for (const day of DAYS) {
      const { out, runs } = hits(texts, cfg, day);
      assert.deepEqual(out, onlyOnes(out), `${zone} ${day.join('-')}`);
      assert.equal(Object.keys(out).length, 8);
      assert.equal(runs, 6, '2 captain + 2 window + 2 summaries');
    }
  });
  test('own windows of the project get their crons too (half an hour, early morning, close to midnight)', () => {
    for (const zone of ZONES) {
      const cfg = train(zone, { captain: ['05:30', '23:45'], deploy: ['06:15', '12:00', '23:59'] });
      const texts = rendered(config(zone), cfg);
      for (const day of DAYS) { const { out } = hits(texts, cfg, day); assert.deepEqual(out, onlyOnes(out), `${zone} ${day.join('-')}`); }
    }
  });
  test('the templates carry the default windows and the times of the starter data', () => {
    const { captain, deploy } = starter('release-train.json').windows;
    assert.deepEqual({ captain, deploy }, DEFAULT_WINDOWS);
    assert.equal(starter('work-queue.json').nightShift.summary.at, NIGHTLY_AT);
    const crons = cronsForWindows();
    for (const f of ['captain.yml', 'window.yml']) { assert.deepEqual(cronsOf(template(f)), crons[f]); assert.equal(applyCrons(template(f), crons, `workflows/${f}`), template(f), f); }
    assert.deepEqual([cronsOf(template('teamwain-nightly.yml')), cronsOf(template('day-summary.yml'))], [[dailyCron(NIGHTLY_AT)], [dailyCron(DAY_SUMMARY_AT)]]);
    assert.equal(cronsOf(template('canary.yml'))[0].split(' ')[1], CANARY_HOURS.join(','));
  });
  test('every schedule has the zone its guard reads: the train data, the queue data, the project', () => {
    const plan = buildPlan(config('Europe/Prague'), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1.2.3', releaseTrain: train('Asia/Tokyo'), workQueue: { timezone: 'America/New_York' }, dispatch: { label: { canary: 'canary' } } });
    const zone = (f) => zonesOf(plan.files.find((x) => x.path === `.github/workflows/${INSTALLED[f] ?? f}`).text);
    assert.deepEqual(FILES.map(zone), [['Asia/Tokyo'], ['Asia/Tokyo'], ['Asia/Tokyo'], ['America/New_York'], ['Europe/Prague']]);
  });
  test('UTC has no `timezone:` line, the guard still gets its name', () => {
    const r = rendered(config('UTC'), train('UTC'));
    for (const f of FILES) assert.ok(parse(r[f]).on.schedule.every((s) => !('timezone' in s)), f);
    assert.match(r['captain.yml'], /schedule-timezone: 'UTC'/);
  });
  test('a zone nobody knows = UTC in the workflow', () => {
    const r = rendered(config('Europe/Prague'), train('Mars/Olympus'));
    assert.deepEqual([zonesOf(r['captain.yml']), zonesOf(r['teamwain-nightly.yml'])], [['UTC'], ['Europe/Prague']]);
  });
  test('a window that is not HH:MM is left out, none left = the default windows, a double one counts once', () => {
    const captain = (windows) => cronsForWindows(train('UTC', { captain: windows }))['captain.yml'];
    assert.deepEqual(captain(['10:30', '9:30', '24:00', '12:60', '12:00:00', ' 13:00', 'noon', 1400, null, '10:30']), ['30 10 * * *']);
    assert.deepEqual(captain(['24:00']), ['30 11 * * *', '30 19 * * *']);
  });
  test('the server timer still drops the crons of the captain and the window, the summaries keep theirs', () => {
    const r = rendered(config('Asia/Tokyo', (c) => ({ ...c, server: {}, servers: { releaseTimer: { enabled: true } } })), train('Asia/Tokyo'));
    assert.deepEqual([cronsOf(r['captain.yml']), cronsOf(r['window.yml']), cronsOf(r['day-summary.yml'])], [[], [], ['30 21 * * *']]);
  });
});

describe('the guard: `github.event.schedule` is only a text', () => {
  const cfg = train('Europe/Prague');
  const at = (iso) => new Date(iso);
  const go = (schedule, scheduleZone, createdAt) => decide({ kind: 'captain', event: 'schedule', enabled: true, schedule, scheduleZone, createdAt: at(createdAt) }, cfg);
  test('the old form (a pair of UTC crons, no zone) works as before, in winter and in summer', () => {
    assert.deepEqual([go('30 9 * * *', undefined, '2026-07-15T09:35:00Z').go, go('30 10 * * *', '', '2026-07-15T10:35:00Z').go], [true, false]);
    assert.deepEqual([go('30 9 * * *', '', '2026-01-15T09:35:00Z').go, go('30 10 * * *', undefined, '2026-01-15T10:35:00Z').go], [false, true]);
  });
  test('the same text means another time with and without the zone; it is never guessed by the clock', () => {
    assert.equal(go('30 11 * * *', 'Europe/Prague', '2026-01-15T10:35:00Z').go, true);
    assert.equal(go('30 11 * * *', undefined, '2026-01-15T11:35:00Z').go, false, '11:30 UTC = 12:30 in Prague');
    assert.equal(go('30 11 * * *', 'UTC', '2026-01-15T11:35:00Z').go, false);
  });
  test('late by hours = skipped with a warning, times that are not in the data = quietly nothing and the reason names `teamwain sync`', () => {
    const late = go('30 11 * * *', 'Europe/Prague', '2026-01-15T13:00:00Z');
    assert.deepEqual([late.go, late.late], [false, true]);
    const moved = go('30 8 * * *', 'Europe/Prague', '2026-01-15T07:35:00Z');
    assert.deepEqual([moved.go, moved.late], [false, false]);
    assert.match(moved.reason, /teamwain sync/);
  });
  test('a zone nobody knows starts nothing and warns', () => {
    const r = go('30 11 * * *', 'Mars/Olympus', '2026-01-15T10:35:00Z');
    assert.deepEqual([r.go, r.late], [false, true]);
  });
  test('scheduledAt: the last occurrence before the run, over midnight and over the change of the time', () => {
    const iso = (cron, ref, zone) => scheduledAt(cron, at(ref), zone).toISOString();
    assert.equal(iso('30 23 * * *', '2026-07-15T21:40:00Z', 'Europe/Prague'), '2026-07-15T21:30:00.000Z');
    assert.equal(iso('30 23 * * *', '2026-07-15T21:10:00Z', 'Europe/Prague'), '2026-07-14T21:30:00.000Z');
    assert.equal(iso('30 11 * * *', '2026-03-29T10:00:00Z', 'Europe/Prague'), '2026-03-29T09:30:00.000Z', 'the day the summer time starts');
    assert.equal(iso('30 11 * * *', '2026-10-25T11:00:00Z', 'Europe/Prague'), '2026-10-25T10:30:00.000Z', 'the day it ends');
    assert.equal(iso('30 2 * * *', '2026-10-25T00:31:00Z', 'Europe/Prague'), '2026-10-25T00:30:00.000Z', 'a time that comes twice = the first one');
    assert.equal(iso('30 2 * * *', '2026-03-29T02:00:00Z', 'Europe/Prague'), '2026-03-29T01:30:00.000Z', 'a time that is missing = an hour later');
    assert.equal(iso('30 9 * * *', '2026-01-15T09:35:00Z'), '2026-01-15T09:30:00.000Z', 'without a zone: UTC');
    assert.equal(scheduledAt('*/5 * * * *', at('2026-01-15T09:35:00Z'), 'UTC'), null);
  });
});

describe('offsets (the hours of ai-stall.yml are still counted in UTC)', () => {
  test('a pair with daylight saving time, one without it, an unknown zone = UTC', () => {
    assert.deepEqual(['Europe/Prague', 'Asia/Kolkata', 'Africa/Casablanca', 'Not/AZone'].map(zoneOffsets), [[60, 120], [330], [0, 60], [0]]);
  });
  test('they are looked up on every day: a zone that shifts for a single day of the year has both', (t) => {
    const real = Intl.DateTimeFormat;
    for (const day of ['2026-01-02', '2026-04-23', '2026-12-30']) { // no real zone does this now, so the formatter is a fake: UTC, one hour ahead on `day`
      const utc = new real('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
      const m = t.mock.method(Intl, 'DateTimeFormat', function Fake() { return { formatToParts: (at) => utc.formatToParts(new Date(at).toISOString().startsWith(day) ? at + 3600000 : at) }; });
      const got = zoneOffsets('Europe/Prague');
      m.mock.restore();
      assert.deepEqual(got, [0, 60], day);
    }
  });
});

describe('init and sync', () => {
  const DAY = '.github/workflows/day-summary.yml';
  const CAPTAIN = '.github/workflows/teamwain-captain.yml';
  const init = (o) => { const dir = tmp(); const r = runInit({ dir, repo: 'acme/demo', owner: 'acme', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...o }); assert.equal(r.code, 0, r.lines.join('\n')); return dir; };
  const sync = (dir, o) => runSync({ dir, ref: 'v1.2.3', lang: 'en', ...o });
  test('init renders the crons of the zone and the first sync --check has nothing to do', () => {
    const dir = init({ timezone: 'America/New_York' });
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), ['30 11 * * *', '30 19 * * *']);
    assert.deepEqual(zonesOf(read(dir, CAPTAIN)), ['America/New_York']);
    const r = sync(dir, { check: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
  });
  test('sync follows changed windows; a cron the person edited is reported, never overwritten', () => {
    const dir = init({ timezone: 'Asia/Tokyo' });
    const data = JSON.parse(read(dir, 'deploy/release-train.json'));
    data.windows.captain = ['10:30'];
    writeFileSync(join(dir, 'deploy/release-train.json'), JSON.stringify(data));
    const edited = read(dir, DAY).replace("'30 21 * * *'", "'0 13 * * *'");
    assert.notEqual(edited, read(dir, DAY));
    writeFileSync(join(dir, DAY), edited);
    const r = sync(dir);
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), /conflict: .*day-summary\.yml/i);
    assert.equal(read(dir, DAY), edited);
    assert.deepEqual(scheduleOf(read(dir, CAPTAIN)), [{ cron: '30 10 * * *', timezone: 'Asia/Tokyo' }]);
  });
  test('T107B: a `nightly.yml` of the project itself is not ours: no conflict, it stays, and the night is installed beside it', () => {
    const OWN = '.github/workflows/nightly.yml';
    const dir = init({ timezone: 'Asia/Tokyo' });
    const text = "name: Nightly build\non:\n  schedule:\n    - cron: '0 1 * * *'\n";
    writeFileSync(join(dir, OWN), text);
    // as before 0.9.0: the nightly run is not there yet
    rmSync(join(dir, NIGHT));
    patch(dir, '.teamwain/manifest.json', (m) => { delete m.files[NIGHT]; });
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(read(dir, OWN), text);
    assert.deepEqual(scheduleOf(read(dir, NIGHT)), [{ cron: '45 6 * * *', timezone: 'Asia/Tokyo' }]);
  });
  const TRAIN = 'deploy/release-train.json';
  const QUEUE = 'deploy/work-queue.json';
  const NIGHT = '.github/workflows/teamwain-nightly.yml';
  const patch = (dir, path, fn) => { const d = JSON.parse(read(dir, path)); fn(d); writeFileSync(join(dir, path), JSON.stringify(d, null, 2)); };
  const zoneTo = (dir, timezone) => patch(dir, 'teamwain.config.json', (c) => { c.project.timezone = timezone; });
  /** One `sync` is enough: the second look finds nothing to do. */
  const syncedOnce = (dir, o) => { const r = sync(dir, o); assert.equal(r.code, 0, r.lines.join('\n')); const again = sync(dir, { check: true }); assert.equal(again.code, 0, again.lines.join('\n')); };
  const zoneIn = (dir, file) => zonesOf(read(dir, file));
  test('a changed time zone: ONE sync writes the data and the new zone of the workflows', () => {
    for (const [o, from, to] of [[{}, 'UTC', 'America/New_York'], [{ repoRef: 'github.repository' }, 'UTC', 'Europe/Prague'], [{ repoRef: 'github.repository' }, 'Asia/Tokyo', 'America/New_York']]) {
      const dir = init({ ...o, timezone: from });
      zoneTo(dir, to);
      syncedOnce(dir);
      assert.deepEqual([TRAIN, QUEUE].map((f) => JSON.parse(read(dir, f)).timezone), [to, to]);
      assert.deepEqual([zoneIn(dir, CAPTAIN), zoneIn(dir, NIGHT)], [[to], [to]]);
    }
  });
  test('data the person edited stay and decide: the crons follow the zone the guards read', () => {
    const dir = init({ timezone: 'UTC' });
    patch(dir, TRAIN, (d) => { d.windows.captain = ['10:30']; });
    patch(dir, QUEUE, (d) => { d.timezone = 'Asia/Tokyo'; });
    zoneTo(dir, 'America/New_York');
    syncedOnce(dir);
    assert.equal(JSON.parse(read(dir, TRAIN)).timezone, 'UTC');
    assert.deepEqual([CAPTAIN, NIGHT].map((f) => scheduleOf(read(dir, f))), [[{ cron: '30 10 * * *', timezone: 'UTC' }], [{ cron: '45 6 * * *', timezone: 'Asia/Tokyo' }]]);
  });
  test('own data (manifest `own`) are never rewritten, not even with `--adopt`, and the crons follow them', () => {
    const dir = init({ timezone: 'Asia/Tokyo' });
    patch(dir, TRAIN, (d) => { d.timezone = 'America/New_York'; });
    patch(dir, '.teamwain/manifest.json', (m) => { delete m.files[TRAIN]; m.own = [TRAIN]; });
    syncedOnce(dir);
    assert.deepEqual(zoneIn(dir, CAPTAIN), ['America/New_York']);
    syncedOnce(dir, { adopt: [TRAIN] });
    assert.equal(JSON.parse(read(dir, TRAIN)).timezone, 'America/New_York');
    assert.deepEqual(zoneIn(dir, CAPTAIN), ['America/New_York']);
  });
  test('a project from the template repository with UTC in the config: a zone set by hand in the train or queue data counts', () => {
    for (const [data, file] of [[TRAIN, CAPTAIN], [QUEUE, NIGHT]]) {
      const dir = init({ repoRef: 'github.repository' });
      patch(dir, data, (d) => { d.timezone = 'America/New_York'; });
      syncedOnce(dir);
      assert.deepEqual(zoneIn(dir, file), ['America/New_York']);
    }
  });
  test('a project from the template repository with UTC everywhere: a window moved in the data gets its cron with the next sync (T247, #1558)', () => {
    const dir = init({ repoRef: 'github.repository' });
    patch(dir, TRAIN, (d) => { d.windows = { ...d.windows, captain: ['08:30', '14:30'], deploy: ['09:00', '15:00'] }; });
    syncedOnce(dir);
    assert.deepEqual([CAPTAIN, '.github/workflows/teamwain-window.yml'].map((f) => cronsOf(read(dir, f))), [['30 8 * * *', '30 14 * * *'], ['0 9 * * *', '0 15 * * *']]);
  });
  test('a project from the template repository: init records what the template has (its windows in UTC), the first sync updates it without a conflict; UTC (zone never asked) stays', () => {
    const dir = init({ timezone: 'America/New_York', repoRef: 'github.repository' });
    assert.deepEqual(scheduleOf(read(dir, CAPTAIN)), cronsOf(template('captain.yml')).map((cron) => ({ cron, timezone: 'UTC' })));
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.deepEqual(zoneIn(dir, CAPTAIN), ['America/New_York']);
    assert.equal(sync(init({ repoRef: 'github.repository' }), { check: true }).code, 0);
    syncedOnce(init({ timezone: 'Europe/Prague', repoRef: 'github.repository' }));
  });
});
