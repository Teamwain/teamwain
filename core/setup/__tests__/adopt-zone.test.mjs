// T74h (#883): the adoption of a project that already has its release-train and queue data: the crons follow the time zone of those data and `sync --check` has nothing to do afterwards.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { cronsForWindows } from '#core/init/cron-zone.mjs';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { runSetup } from '../run.mjs';

const TRAIN = 'deploy/release-train.json';
const QUEUE = 'deploy/work-queue.json';
const CONFIG = 'teamwain.config.json';
const PRAGUE = 'Europe/Prague';
const FILES = { 'captain.yml': 'teamwain-captain.yml', 'window.yml': 'teamwain-window.yml', 'day-summary.yml': 'day-summary.yml', 'teamwain-nightly.yml': 'teamwain-nightly.yml' };
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-adopt-zone-')));
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const put = (dir, f, data) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof data === 'string' ? data : JSON.stringify(data, null, 2)); };
const cronsIn = (dir) => Object.fromEntries(Object.entries(FILES).map(([f, installed]) => [f, parse(read(dir, `.github/workflows/${installed}`)).on.schedule.map((s) => ({ cron: s.cron, timezone: s.timezone ?? 'UTC' }))]));
/** What the workflows must have: the captain, the window and the daily summary in the zone of the train data, the nightly run in the one of the queue data. */
const expected = ({ timeZone, releaseTrain, workQueue }) => {
  const inZone = (crons, timezone) => crons.map((cron) => ({ cron, timezone }));
  const own = cronsForWindows(releaseTrain);
  const zone = releaseTrain?.timezone ?? timeZone;
  return { 'captain.yml': inZone(own['captain.yml'], zone), 'window.yml': inZone(own['window.yml'], zone), 'day-summary.yml': inZone(['30 21 * * *'], zone), 'teamwain-nightly.yml': inZone(['45 6 * * *'], workQueue?.timezone ?? timeZone) };
};
const model = tmp();
assert.equal(runInit({ dir: model, repo: 'acme/demo', language: 'en', timezone: PRAGUE }).code, 0);
const dataOf = (path, patch = {}) => ({ ...JSON.parse(read(model, path)), ...patch });
const configOf = (timezone, files = {}) => { const c = JSON.parse(read(model, CONFIG)); return { ...c, project: { ...c.project, timezone }, files: { ...c.files, ...files } }; };
/** Adopts a project with the given files (path -> data); */
async function adopt(files) {
  const dir = tmp();
  for (const [f, d] of Object.entries(files)) put(dir, f, d);
  const r = await runSetup({ raw: { repo: 'acme/demo', projectLanguage: 'en' }, dir, checkRepo: () => null, env: {} });
  assert.equal(r.code, 0, r.lines.join('\n'));
  return { dir, lines: r.lines };
}
const check = (dir) => { const r = runSync({ dir, check: true }); assert.equal(r.code, 0, r.lines.join('\n')); };
const OWN = { '.claude/routines/implementator.md': 'mine\n' }; // a file `init` would write: without a config the project is adopted, not installed
const inPrague = { releaseTrain: { timezone: PRAGUE }, workQueue: { timezone: PRAGUE } };

describe('adoption of a project with its own data', () => {
  test('without a config: the data at the paths of the config just made count', async () => {
    const { dir, lines } = await adopt({ ...OWN, [TRAIN]: dataOf(TRAIN), [QUEUE]: dataOf(QUEUE) });
    assert.ok(lines.some((l) => l.includes('yours: .claude/routines/implementator.md')), lines.join('\n'));
    assert.equal(JSON.parse(read(dir, CONFIG)).project.timezone, 'UTC');
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', ...inPrague }));
    check(dir);
  });
  test('with a config in UTC: the time zone of the data wins, the config is not changed', async () => {
    const { dir } = await adopt({ [CONFIG]: configOf('UTC'), [TRAIN]: dataOf(TRAIN), [QUEUE]: dataOf(QUEUE) });
    assert.equal(JSON.parse(read(dir, CONFIG)).project.timezone, 'UTC');
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', ...inPrague }));
    check(dir);
  });
  test('a config in UTC and data without a time zone: UTC', async () => {
    const { dir } = await adopt({ [CONFIG]: configOf('UTC'), [TRAIN]: dataOf(TRAIN, { timezone: undefined }), [QUEUE]: dataOf(QUEUE, { timezone: undefined }) });
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC' }));
    check(dir);
  });
  test('the data files at other paths, each with its own zone', async () => {
    const { dir } = await adopt({ [CONFIG]: configOf('UTC', { releaseTrain: 'ops/train.json', workQueue: 'ops/queue.json' }), 'ops/train.json': dataOf(TRAIN, { timezone: 'Asia/Tokyo' }), 'ops/queue.json': dataOf(QUEUE, { timezone: 'America/New_York' }) });
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', releaseTrain: { timezone: 'Asia/Tokyo' }, workQueue: { timezone: 'America/New_York' } }));
    check(dir);
  });
  test('a config that does not name the data yet: the paths the adoption adds count', async () => {
    const c = configOf('UTC');
    delete c.files.releaseTrain; delete c.files.workQueue;
    const { dir } = await adopt({ [CONFIG]: c, [TRAIN]: dataOf(TRAIN), [QUEUE]: dataOf(QUEUE) });
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', ...inPrague }));
    check(dir);
  });
  test('a damaged queue is left out, the train still counts', async () => {
    for (const extra of [OWN, { [CONFIG]: configOf('UTC') }]) {
      const { dir } = await adopt({ ...extra, [TRAIN]: dataOf(TRAIN), [QUEUE]: '{ not json' });
      assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC', releaseTrain: { timezone: PRAGUE } }));
      assert.equal(read(dir, QUEUE), '{ not json');
      check(dir);
    }
  });
  test('names of the train nobody can use: no config = as if the data were not there, with a config the adoption stops as before', async () => {
    const bad = dataOf(TRAIN, { names: { captainWorkflow: '../x' } });
    const { dir } = await adopt({ ...OWN, [TRAIN]: bad });
    assert.deepEqual(cronsIn(dir), expected({ timeZone: 'UTC' }));
    const other = tmp();
    put(other, CONFIG, configOf('UTC'));
    put(other, TRAIN, bad);
    const r = await runSetup({ raw: { repo: 'acme/demo', projectLanguage: 'en' }, dir: other, checkRepo: () => null, env: {} });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /captainWorkflow is invalid/);
  });
});
