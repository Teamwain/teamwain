// Doctor `release-timer` check (T4b): the timer on + a leftover cron in the caller workflows = error. Synthetic facts, no disk, no network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReleaseTimer } from '../checks-timer.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, ids } from './helpers.mjs';

const CRON = "name: x\non:\n  schedule:\n    - cron: '30 9 * * *'\n  workflow_dispatch:\n";
const NOCRON = 'name: x\non:\n  # schedule: removed, the server timer starts it\n  workflow_dispatch:\n';
const facts = (timer, workflows = {}, over = {}) => baseFacts({ workflows, ...over }, (c) => ({ ...c, server: {}, servers: { ...(timer === undefined ? {} : { releaseTimer: timer }) } }));

describe('release-timer check', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'release-timer')));
  test('no section or enabled: false → nothing, even with the crons (today\'s behaviour)', () => {
    assert.deepEqual(checkReleaseTimer(facts(undefined, { 'teamwain-captain.yml': CRON })), []);
    assert.deepEqual(checkReleaseTimer(facts({ enabled: false }, { 'teamwain-captain.yml': CRON, 'teamwain-window.yml': CRON })), []);
  });
  test('enabled + a cron in the captain or the window → error release-timer-cron per file', () => {
    assert.deepEqual(ids(checkReleaseTimer(facts({ enabled: true }, { 'teamwain-captain.yml': CRON, 'teamwain-window.yml': CRON }))), ['error:release-timer-cron', 'error:release-timer-cron']);
    assert.deepEqual(ids(checkReleaseTimer(facts({ enabled: true }, { 'teamwain-captain.yml': NOCRON, 'teamwain-window.yml': CRON }))), ['error:release-timer-cron']);
  });
  test('enabled + workflows without the cron (comments do not count) → clean', () => {
    assert.deepEqual(checkReleaseTimer(facts({ enabled: true }, { 'teamwain-captain.yml': NOCRON, 'teamwain-window.yml': NOCRON })), []);
  });
  test('enabled + windowHours missing an hour of windows.deploy → warning release-timer-hours', () => {
    const rt = { windows: { deploy: ['12:00', '20:00'] } };
    assert.deepEqual(ids(checkReleaseTimer(facts({ enabled: true, windowHours: [12] }, {}, { releaseTrain: rt }))), ['warn:release-timer-hours']);
    assert.deepEqual(checkReleaseTimer(facts({ enabled: true }, {}, { releaseTrain: rt })), []);
  });
  test('a config the timer cannot run with → error release-timer-config', () => {
    assert.deepEqual(ids(checkReleaseTimer(facts({ enabled: true, user: 'teamwain', forbiddenUser: 'teamwain' }))).slice(0, 1), ['error:release-timer-config']);
  });
});
