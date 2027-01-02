// T74h (#883): `init` in a project that already has its release-train and queue data: the crons follow the time zone and the windows of THOSE data, as the next `sync` does (the scripts read them too).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { cronsForWindows } from '../cron-zone.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { existingData, loadProject } from '../project.mjs';
import { runSync } from '../sync.mjs';
import { read, tmp, tree } from './helpers.mjs';

const TRAIN = 'deploy/release-train.json';
const QUEUE = 'deploy/work-queue.json';
const PRAGUE = 'Europe/Prague';
const FILES = { 'captain.yml': 'teamwain-captain.yml', 'window.yml': 'teamwain-window.yml', 'day-summary.yml': 'day-summary.yml', 'teamwain-nightly.yml': 'teamwain-nightly.yml' };
const put = (dir, f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); };
const init = (dir, o) => runInit({ dir, repo: 'acme/demo', owner: 'acme', teamwainDir: '/srv/pin', ref: 'v1.2.3', ...o });
const ok = (r) => assert.equal(r.code, 0, r.lines.join('\n'));
const check = (dir) => ok(runSync({ dir, ref: 'v1.2.3', lang: 'en', check: true }));
const cronsIn = (dir) => Object.fromEntries(Object.entries(FILES).map(([f, installed]) => [f, parse(read(dir, `.github/workflows/${installed}`)).on.schedule.map((s) => ({ cron: s.cron, timezone: s.timezone ?? 'UTC' }))]));
/** What the workflows must have: the captain, the window and the daily summary in the zone of the train data, the nightly run in the one of the queue data. */
const expected = ({ timeZone, releaseTrain, workQueue }) => {
  const inZone = (crons, timezone) => crons.map((cron) => ({ cron, timezone }));
  const own = cronsForWindows(releaseTrain);
  const zone = releaseTrain?.timezone ?? timeZone;
  return { 'captain.yml': inZone(own['captain.yml'], zone), 'window.yml': inZone(own['window.yml'], zone), 'day-summary.yml': inZone(['30 21 * * *'], zone), 'teamwain-nightly.yml': inZone(['45 6 * * *'], workQueue?.timezone ?? timeZone) };
};
const model = tmp(); // a new project in Prague: its starter data are the data of the projects below
ok(init(model, { timezone: PRAGUE }));
const dataOf = (path, patch = {}) => ({ ...JSON.parse(read(model, path)), ...patch });
/** A project with these two files only; `null` = the file stays out, a text is written as it is. */
const withData = (train, queue) => {
  const dir = tmp();
  for (const [f, d] of [[TRAIN, train], [QUEUE, queue]]) if (d !== null) put(dir, f, typeof d === 'string' ? d : JSON.stringify(d, null, 2));
  return dir;
};

describe('init in a project with its own data', () => {
  test('Prague in the data, no time zone given: every window fits, the config keeps UTC, sync --check has nothing to do', () => {
    const dir = withData(dataOf(TRAIN), dataOf(QUEUE));
    ok(init(dir));
    assert.equal(JSON.parse(read(dir, 'teamwain.config.json')).project.timezone, 'UTC');
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', releaseTrain: { timezone: PRAGUE }, workQueue: { timezone: PRAGUE } }));
    assert.deepEqual(cronsIn(dir)['captain.yml'][0], { cron: '30 11 * * *', timezone: PRAGUE });
    assert.deepEqual(cronsIn(dir)['teamwain-nightly.yml'], [{ cron: '45 6 * * *', timezone: PRAGUE }]);
    check(dir);
  });
  test('each file counts on its own: own windows of the train, another zone of the queue, one of them missing', () => {
    const windows = { ...dataOf(TRAIN).windows, captain: ['10:30'] };
    for (const [train, queue] of [[{ timezone: 'Asia/Tokyo', windows }, { timezone: 'America/New_York' }], [{ timezone: 'Asia/Tokyo' }, null], [null, { timezone: 'Asia/Tokyo' }]]) {
      const dir = withData(train && dataOf(TRAIN, train), queue && dataOf(QUEUE, queue));
      ok(init(dir));
      assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', releaseTrain: train ?? undefined, workQueue: queue ?? undefined }));
      check(dir);
    }
  });
  test('data without a time zone: the one of the config decides', () => {
    const dir = withData(dataOf(TRAIN, { timezone: undefined }), dataOf(QUEUE, { timezone: undefined }));
    ok(init(dir));
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC' }));
    check(dir);
  });
  test('a damaged queue: it is left out, the train still counts', () => {
    for (const text of ['{ not json', '', 'null']) {
      const dir = withData(dataOf(TRAIN), text);
      ok(init(dir));
      assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', releaseTrain: { timezone: PRAGUE } }), JSON.stringify(text));
      assert.equal(read(dir, QUEUE), text);
      check(dir);
    }
  });
  test('damaged train data (no JSON, names nobody can use): init works as if they were not there', () => {
    for (const text of ['{ not json', JSON.stringify(dataOf(TRAIN, { names: { captainWorkflow: '../x' } }))]) {
      const dir = withData(text, dataOf(QUEUE));
      ok(init(dir));
      assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', workQueue: { timezone: PRAGUE } }));
      assert.equal(read(dir, TRAIN), text);
    }
  });
  test('a project from the template repository: its data came with the template, init records the crons of the template and the first sync updates them', () => {
    const dir = withData(dataOf(TRAIN, { timezone: 'Asia/Tokyo' }), dataOf(QUEUE, { timezone: 'Asia/Tokyo' }));
    ok(init(dir, { timezone: 'Asia/Tokyo', repoRef: 'github.repository' }));
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC' }));
    ok(runSync({ dir, ref: 'v1.2.3', lang: 'en' }));
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'Asia/Tokyo' }));
    check(dir);
  });
  test('Prague in the config and in the data: every workflow is byte for byte the one of a new project in Prague', () => {
    const dir = withData(dataOf(TRAIN), dataOf(QUEUE));
    ok(init(dir, { timezone: PRAGUE }));
    const workflows = tree(model).filter((f) => f.startsWith('.github/workflows/'));
    assert.ok(workflows.length > 10);
    for (const f of workflows) assert.equal(read(dir, f), read(model, f), f);
  });
});

describe('existingData', () => {
  const config = (files) => { const c = starterConfig({ repo: 'acme/demo', owner: 'acme', deploy: 'none' }); return parseProjectConfig({ ...c, files: { ...c.files, ...files } }); };
  test('reads the paths of the given config, which does not have to be on the disk', () => {
    const dir = tmp();
    put(dir, 'ops/train.json', '{"timezone":"Asia/Tokyo"}');
    put(dir, 'ops/queue.json', '{"timezone":"Asia/Seoul"}');
    assert.deepEqual(existingData(dir, config({ releaseTrain: 'ops/train.json', workQueue: 'ops/queue.json' })), { releaseTrain: { timezone: 'Asia/Tokyo' }, workQueue: { timezone: 'Asia/Seoul' } });
    assert.deepEqual(existingData(dir, config()), { releaseTrain: undefined, workQueue: undefined });
  });
  test('a path outside the project or behind a link is never read', () => {
    const dir = tmp();
    const outside = tmp();
    put(outside, 'q.json', '{"timezone":"Asia/Tokyo"}');
    symlinkSync(join(outside, 'q.json'), join(dir, 'q.json'));
    for (const workQueue of ['q.json', '../q.json', join(outside, 'q.json')]) assert.equal(existingData(dir, { files: { workQueue } }).workQueue, undefined, workQueue);
  });
  test('sync reads a damaged queue the same way (left out, no error)', () => {
    const dir = tmp();
    ok(init(dir));
    writeFileSync(join(dir, QUEUE), '{ not json');
    assert.equal(loadProject(dir).workQueue, undefined);
    assert.equal(JSON.parse(readFileSync(join(dir, TRAIN), 'utf8')).timezone, loadProject(dir).releaseTrain.timezone);
  });
});
