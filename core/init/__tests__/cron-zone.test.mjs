// T74f (#875): the crons of the captain, the deploy window, the summaries, the flake hunt and the canary follow the time zone of the project. The rendered workflows are checked with the REAL guards of the scripts.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { CANARY_HOURS, zoneParts } from '#core/dispatch/canary.mjs';
import { inDayWindow } from '#core/train/day-summary.mjs';
import { inSummaryWindow } from '#core/train/night-summary.mjs';
import { matchSchedule } from '#core/train/window.mjs';
import { DEFAULT_WINDOWS, FLAKE_HUNT_AT, NIGHT_SUMMARY_AT, applyCrons, cronsForZone, zoneOffsets } from '../cron-zone.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { buildPlan } from '../plan.mjs';
import { runSync } from '../sync.mjs';
import { read, tmp } from './helpers.mjs';

const TEMPLATES = join(import.meta.dirname, '..', '..', '..', 'templates');
const template = (f) => readFileSync(join(TEMPLATES, 'workflows', f), 'utf8');
const starter = (f) => JSON.parse(readFileSync(join(TEMPLATES, 'starter', f), 'utf8'));
const FILES = ['captain.yml', 'window.yml', 'day-summary.yml', 'night-summary.yml', 'flake-hunt.yml', 'canary.yml'];
const INSTALLED = { 'captain.yml': 'teamwain-captain.yml', 'window.yml': 'teamwain-window.yml' };
const cronsOf = (text) => (parse(text).on.schedule ?? []).map((s) => s.cron);
const TEMPLATE_CRONS = Object.fromEntries(FILES.map((f) => [f, cronsOf(template(f))]));

const config = (timezone, patch = (c) => c) => parseProjectConfig(patch(starterConfig({ repo: 'acme/demo', owner: 'acme', deploy: 'none', timezone })));
const train = (timezone, windows) => { const t = starter('release-train.json'); return { ...t, timezone, windows: { ...t.windows, ...windows } }; };
/** Template file -> the rendered text, through the same plan `init` / `sync` use. */
function rendered(cfg, releaseTrain) {
  const plan = buildPlan(cfg, { vars: { teamwainDir: '/srv/pin' }, ref: 'v1.2.3', releaseTrain, dispatch: { label: { canary: 'canary' } } });
  assert.deepEqual(plan.errors, []);
  return Object.fromEntries(FILES.map((f) => [f, plan.files.find((x) => x.path === `.github/workflows/${INSTALLED[f] ?? f}`)?.text]));
}
const allCrons = (texts) => Object.fromEntries(FILES.map((f) => [f, cronsOf(texts[f])]));

/** The instants (UTC) of one cron on one day; a list of hours (canary) = more of them. */
const instants = (cron, [y, m, d]) => { const [min, hours] = cron.split(' '); return hours.split(',').map((h) => new Date(Date.UTC(y, m - 1, d, Number(h), Number(min)))); };
/** How many runs of the day each window gets, decided by the guards of the scripts: { 'captain 11:30': 1, ... }. */
function hits(crons, cfg, day) {
  const out = {};
  const count = (key, yes) => { out[key] = (out[key] ?? 0) + (yes ? 1 : 0); };
  for (const [kind, file] of [['captain', 'captain.yml'], ['deploy', 'window.yml']]) {
    for (const target of cfg.windows[kind]) for (const c of crons[file]) for (const at of instants(c, day)) {
      const s = matchSchedule({ schedule: c, createdAt: new Date(at.getTime() + 5 * 60000) }, cfg, kind); // GitHub starts the run 5 minutes late
      count(`${kind} ${target}`, s.go && s.target === target);
    }
  }
  const at = (file, fn) => crons[file].flatMap((c) => instants(c, day)).forEach(fn);
  const night = { timezone: cfg.timezone, nightShift: starter('work-queue.json').nightShift };
  at('day-summary.yml', (t) => count('day summary', inDayWindow(t, cfg.timezone)));
  at('night-summary.yml', (t) => count('night summary', inSummaryWindow(t, night)));
  for (const h of CANARY_HOURS) at('canary.yml', (t) => count(`canary ${h}`, zoneParts(t, cfg.timezone).hour === h));
  at('flake-hunt.yml', (t) => count('flake hunt', [3, 4].includes(zoneParts(t, cfg.timezone).hour)));
  return out;
}
const onlyOnes = (h) => Object.fromEntries(Object.keys(h).map((k) => [k, 1]));

const WINTER = [2026, 1, 15];
const SUMMER = [2026, 7, 15];
const DAYS = [WINTER, [2026, 2, 25], SUMMER, [2026, 10, 15]]; // 25 February = Ramadan in Morocco (another offset for a few weeks)
const ZONES = ['Europe/Prague', 'UTC', 'America/New_York', 'America/Los_Angeles', 'America/St_Johns', 'Asia/Tokyo', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Sydney', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Pacific/Honolulu', 'America/Santiago', 'Africa/Casablanca'];

describe('the bug: the crons of the template are the ones of Prague', () => {
  test('New York and Tokyo miss windows and summaries with them; Prague misses nothing', () => {
    const missed = (zone, day) => Object.entries(hits(TEMPLATE_CRONS, train(zone), day)).filter(([, n]) => n === 0).map(([k]) => k);
    for (const day of [WINTER, SUMMER]) {
      assert.deepEqual(missed('Europe/Prague', day), []);
      assert.deepEqual(missed('America/New_York', day), ['captain 11:30', 'captain 19:30', 'deploy 20:00', 'day summary', 'night summary', 'canary 15', 'flake hunt']);
      assert.deepEqual(missed('Asia/Tokyo', day), ['captain 11:30', 'deploy 12:00', 'day summary', 'night summary', 'canary 9', 'canary 15', 'flake hunt']);
    }
  });
});

describe('the rendered crons', () => {
  for (const zone of ZONES) test(`${zone}: exactly one run falls into every window, in winter and in summer`, () => {
    const cfg = train(zone);
    const crons = allCrons(rendered(config(zone), cfg));
    for (const day of DAYS) { const h = hits(crons, cfg, day); assert.deepEqual(h, onlyOnes(h), `${zone} ${day.join('-')}`); assert.equal(Object.keys(h).length, 9); }
  });
  test('own windows of the project get their crons too (half an hour, early morning, close to midnight)', () => {
    for (const zone of ZONES) {
      const cfg = train(zone, { captain: ['05:30', '23:45'], deploy: ['06:15', '12:00', '23:59'] });
      const crons = allCrons(rendered(config(zone), cfg));
      for (const day of DAYS) { const h = hits(crons, cfg, day); assert.deepEqual(h, onlyOnes(h), `${zone} ${day.join('-')}`); }
    }
  });
  test('at most one extra run per window: two crons per captain window and summary, one flake hunt, never more hourly checks than today', () => {
    for (const zone of ZONES) {
      const c = cronsForZone({ timeZone: zone });
      assert.ok(c['captain.yml'].length <= 4 && c['day-summary.yml'].length <= 2 && c['night-summary.yml'].length <= 2, zone);
      assert.equal(c['flake-hunt.yml'].length, 1);
      assert.ok(c['window.yml'].length <= TEMPLATE_CRONS['window.yml'].length, zone);
      for (const f of FILES.filter((x) => x !== 'canary.yml')) for (const x of c[f]) assert.match(x, /^\d{1,2} \d{1,2} \* \* \*$/); // the form the guard understands
    }
  });
  test('Prague with the default windows: the files are byte for byte the ones with the crons of the template', () => {
    assert.deepEqual(cronsForZone({ timeZone: 'Europe/Prague' }), TEMPLATE_CRONS);
    const crons = cronsForZone({ timeZone: 'Europe/Prague' });
    for (const f of FILES) assert.equal(applyCrons(template(f), crons, `workflows/${f}`), template(f), f);
  });
  test('the defaults equal the starter data; the train crons follow the time zone of the release-train data', () => {
    const { captain, deploy } = starter('release-train.json').windows;
    assert.deepEqual({ captain, deploy }, DEFAULT_WINDOWS);
    assert.equal(starter('work-queue.json').nightShift.summary.at, NIGHT_SUMMARY_AT);
    assert.match(FLAKE_HUNT_AT, /^03:/);
    const c = cronsForZone({ timeZone: 'Europe/Prague', releaseTrain: train('Asia/Tokyo') });
    assert.deepEqual([c['captain.yml'], c['night-summary.yml']], [['30 2 * * *', '30 10 * * *'], TEMPLATE_CRONS['night-summary.yml']]);
  });
  test('offsets: a pair with daylight saving time, one without it, an unknown zone = UTC', () => {
    assert.deepEqual(['Europe/Prague', 'Asia/Kolkata', 'Africa/Casablanca', 'Not/AZone'].map(zoneOffsets), [[60, 120], [330], [0, 60], [0]]);
  });
  test('offsets are looked up on every day: a zone that shifts for a single day of the year has both', (t) => {
    const real = Intl.DateTimeFormat;
    for (const day of ['2026-01-02', '2026-04-23', '2026-12-30']) { // no real zone does this now, so the formatter is a fake: UTC, one hour ahead on `day`
      const utc = new real('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
      const m = t.mock.method(Intl, 'DateTimeFormat', function Fake() { return { formatToParts: (at) => utc.formatToParts(new Date(at).toISOString().startsWith(day) ? at + 3600000 : at) }; });
      const got = zoneOffsets('Europe/Prague');
      m.mock.restore();
      assert.deepEqual(got, [0, 60], day);
    }
  });
  test('a window that is not HH:MM is left out, none left = the default windows', () => {
    const captain = (windows) => cronsForZone({ timeZone: 'UTC', releaseTrain: train('UTC', { captain: windows }) })['captain.yml'];
    assert.deepEqual(captain(['10:30', '9:30', '24:00', '12:60', '12:00:00', ' 13:00', 'noon', 1400, null]), ['30 10 * * *']);
    assert.deepEqual(captain(['24:00']), ['30 11 * * *', '30 19 * * *']);
  });
  test('the night summary follows the time zone of the queue data (its guard reads that one), the other crons do not', () => {
    const zone = (workQueue) => cronsForZone({ timeZone: 'Europe/Prague', workQueue });
    assert.deepEqual(zone({ timezone: 'Asia/Tokyo' }), { ...TEMPLATE_CRONS, 'night-summary.yml': ['45 21 * * *'] });
    assert.deepEqual(zone({}), TEMPLATE_CRONS);
  });
  test('the server timer still drops the crons of the captain and the window, the summaries keep theirs', () => {
    const r = rendered(config('Asia/Tokyo', (c) => ({ ...c, server: {}, servers: { releaseTimer: { enabled: true } } })), train('Asia/Tokyo'));
    assert.deepEqual([cronsOf(r['captain.yml']), cronsOf(r['window.yml']), cronsOf(r['day-summary.yml'])], [[], [], ['30 12 * * *']]);
  });
});

describe('init and sync', () => {
  const DAY = '.github/workflows/day-summary.yml';
  const CAPTAIN = '.github/workflows/teamwain-captain.yml';
  const init = (o) => { const dir = tmp(); const r = runInit({ dir, repo: 'acme/demo', owner: 'acme', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...o }); assert.equal(r.code, 0, r.lines.join('\n')); return dir; };
  const sync = (dir, o) => runSync({ dir, ref: 'v1.2.3', lang: 'en', ...o });
  test('init renders the crons of the zone and the first sync --check has nothing to do', () => {
    const dir = init({ timezone: 'America/New_York' });
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), ['30 0 * * *', '30 15 * * *', '30 16 * * *', '30 23 * * *']);
    const r = sync(dir, { check: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
  });
  test('sync follows changed windows; a cron the person edited is reported, never overwritten', () => {
    const dir = init({ timezone: 'Asia/Tokyo' });
    const data = JSON.parse(read(dir, 'deploy/release-train.json'));
    data.windows.captain = ['10:30'];
    writeFileSync(join(dir, 'deploy/release-train.json'), JSON.stringify(data));
    const edited = read(dir, DAY).replace("'30 12 * * *'", "'0 13 * * *'");
    assert.notEqual(edited, read(dir, DAY));
    writeFileSync(join(dir, DAY), edited);
    const r = sync(dir);
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), /conflict: .*day-summary\.yml/i);
    assert.equal(read(dir, DAY), edited);
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), ['30 1 * * *']);
  });
  const TRAIN = 'deploy/release-train.json';
  const QUEUE = 'deploy/work-queue.json';
  const NIGHT = '.github/workflows/night-summary.yml';
  const patch = (dir, path, fn) => { const d = JSON.parse(read(dir, path)); fn(d); writeFileSync(join(dir, path), JSON.stringify(d, null, 2)); };
  const zoneTo = (dir, timezone) => patch(dir, 'teamwain.config.json', (c) => { c.project.timezone = timezone; });
  /** One `sync` is enough: the second look finds nothing to do. */
  const syncedOnce = (dir, o) => { const r = sync(dir, o); assert.equal(r.code, 0, r.lines.join('\n')); const again = sync(dir, { check: true }); assert.equal(again.code, 0, again.lines.join('\n')); };
  const captainOf = (timeZone) => cronsForZone({ timeZone })['captain.yml'];
  test('a changed time zone: ONE sync writes the data and the crons of the new zone', () => {
    for (const [o, from, to] of [[{}, 'UTC', 'America/New_York'], [{ repoRef: 'github.repository' }, 'UTC', 'Europe/Prague'], [{ repoRef: 'github.repository' }, 'Asia/Tokyo', 'America/New_York']]) {
      const dir = init({ ...o, timezone: from });
      zoneTo(dir, to);
      syncedOnce(dir);
      assert.deepEqual([TRAIN, QUEUE].map((f) => JSON.parse(read(dir, f)).timezone), [to, to]);
      assert.deepEqual(cronsOf(read(dir, CAPTAIN)), captainOf(to));
      assert.deepEqual(cronsOf(read(dir, NIGHT)), cronsForZone({ timeZone: to })['night-summary.yml']);
    }
  });
  test('data the person edited stay and decide: the crons follow the zone the guards read', () => {
    const dir = init({ timezone: 'UTC' });
    patch(dir, TRAIN, (d) => { d.windows.captain = ['10:30']; });
    patch(dir, QUEUE, (d) => { d.timezone = 'Asia/Tokyo'; });
    zoneTo(dir, 'America/New_York');
    syncedOnce(dir);
    assert.equal(JSON.parse(read(dir, TRAIN)).timezone, 'UTC');
    assert.deepEqual([CAPTAIN, NIGHT].map((f) => cronsOf(read(dir, f))), [['30 10 * * *'], ['45 21 * * *']]);
  });
  test('own data (manifest `own`) are never rewritten, not even with `--adopt`, and the crons follow them', () => {
    const dir = init({ timezone: 'Asia/Tokyo' });
    patch(dir, TRAIN, (d) => { d.timezone = 'America/New_York'; });
    patch(dir, '.teamwain/manifest.json', (m) => { delete m.files[TRAIN]; m.own = [TRAIN]; });
    syncedOnce(dir);
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), captainOf('America/New_York'));
    syncedOnce(dir, { adopt: [TRAIN] });
    assert.equal(JSON.parse(read(dir, TRAIN)).timezone, 'America/New_York');
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), captainOf('America/New_York'));
  });
  test('a project from the template repository with UTC in the config: a zone set by hand in the train or queue data counts', () => {
    for (const [data, file] of [[TRAIN, CAPTAIN], [QUEUE, NIGHT]]) {
      const dir = init({ repoRef: 'github.repository' });
      patch(dir, data, (d) => { d.timezone = 'America/New_York'; });
      syncedOnce(dir);
      assert.deepEqual(cronsOf(read(dir, file)), cronsForZone({ timeZone: 'America/New_York' })[file === CAPTAIN ? 'captain.yml' : 'night-summary.yml']);
    }
  });
  test('a project from the template repository: init records the crons of the template, the first sync updates them without a conflict; UTC (zone never asked) stays', () => {
    const dir = init({ timezone: 'America/New_York', repoRef: 'github.repository' });
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), TEMPLATE_CRONS['captain.yml']);
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.deepEqual(cronsOf(read(dir, CAPTAIN)), cronsForZone({ timeZone: 'America/New_York' })['captain.yml']);
    for (const timezone of [undefined, 'Europe/Prague']) assert.equal(sync(init({ timezone, repoRef: 'github.repository' }), { check: true }).code, 0);
  });
});
