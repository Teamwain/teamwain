// Doctor `train-crons` (T107B, #1238): a window changed in the data starts nothing until `teamwain sync`. Synthetic facts; no disk, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTrainCrons } from '../checks-train-crons.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, ids } from './helpers.mjs';

const file = (crons, zone) => `on:\n  schedule:\n${crons.map((c) => `    - cron: '${c}'\n`).join('')}  workflow_dispatch:\n${zone ? `jobs:\n  a:\n    with:\n      schedule-timezone: '${zone}'\n` : ''}`;
const train = { timezone: 'Europe/Prague', windows: { captain: ['11:30', '19:30'], deploy: ['12:00', '20:00'] } };
const facts = (workflows, releaseTrain = train, patch = (c) => c) => ({ ...baseFacts({ workflows }, patch), releaseTrain });
const WINDOW = file(['0 12 * * *', '0 20 * * *'], 'Europe/Prague');

test('the workflows fit the data = nothing; part of the offline checks', () => {
  assert.ok(CHECKS.some(([id]) => id === 'train-crons'));
  assert.deepEqual(checkTrainCrons(facts({ 'teamwain-window.yml': WINDOW, 'teamwain-captain.yml': file(['30 19 * * *', '30 11 * * *'], 'Europe/Prague') })), []);
});
test('a moved window or another zone = a warning that names the file and `teamwain sync`', () => {
  for (const data of [{ ...train, windows: { ...train.windows, deploy: ['10:00', '20:00'] } }, { ...train, timezone: 'Asia/Tokyo' }]) {
    const out = checkTrainCrons(facts({ 'teamwain-window.yml': WINDOW }, data));
    assert.deepEqual(ids(out), ['warn:train-crons']);
    assert.match(JSON.stringify(out), /teamwain-window\.yml.*teamwain sync/);
  }
});
test('the older form (UTC, every hour), no data and the server timer are not judged', () => {
  assert.deepEqual(checkTrainCrons(facts({ 'teamwain-window.yml': file(['0 6 * * *', '0 7 * * *']) })), []);
  assert.deepEqual(checkTrainCrons(facts({ 'teamwain-window.yml': WINDOW }, null)), []);
  assert.deepEqual(checkTrainCrons(facts({ 'teamwain-window.yml': WINDOW }, { ...train, timezone: 'Asia/Tokyo' }, (c) => ({ ...c, servers: { releaseTimer: { enabled: true } } }))), []);
});
