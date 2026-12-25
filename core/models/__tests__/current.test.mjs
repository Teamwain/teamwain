// T81c (#764): the hourly task moves to a newer version of its own model: only the same class, only once per version, at most one notice a day, unknown = nothing.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCurrentModels, newerModel } from '../current.mjs';
import { main } from '#bin/commands/routines.mjs';

const registry = { claude: { opus: { name: 'Opus 6', id: 'claude-opus-6' }, sonnet: { name: 'Sonnet 5.10', id: 'claude-sonnet-5-10' } } };
const now = new Date('2026-12-22T09:05:00Z');
const next = (current, o = {}) => newerModel({ current, registry, now, ...o });
const SONNET = { action: 'change', id: 'claude-sonnet-5-10', name: 'Sonnet 5.10' };

describe('newerModel (T81c)', () => {
  test('an older version of the same class: change (minor compared as a number, a dated id too)', () => {
    for (const id of ['claude-sonnet-5-9', 'claude-sonnet-5', 'claude-sonnet-4-20250514', 'claude-sonnet-4-5-20250929']) assert.deepEqual(next(id), SONNET, id);
  });
  test('a suffix in brackets is not compared', () => {
    assert.deepEqual(next('claude-sonnet-5-9[1m]'), SONNET);
    for (const id of ['claude-sonnet-5-10[1m]', 'claude-sonnet-5-9[1m', 'claude-sonnet-5-9[1m]x']) assert.equal(next(id), null, id);
  });
  test('the person asked only for Sonnet: a newer version of another class is announced, never switched to', () => {
    assert.deepEqual(next('claude-opus-4-1'), { action: 'tell', id: 'claude-opus-6', name: 'Opus 6' });
    const all = { claude: Object.fromEntries(['opus', 'haiku', 'fable', 'sonnet'].map((f) => [f, { name: f, id: `claude-${f}-9` }])) };
    for (const f of Object.keys(all.claude)) assert.equal(newerModel({ current: `claude-${f}-1`, registry: all, now }).action, f === 'sonnet' ? 'change' : 'tell', f);
  });
  test('the same or a newer version: nothing', () => { for (const id of ['claude-sonnet-5-10', 'claude-sonnet-5-11', 'claude-sonnet-6']) assert.equal(next(id), null, id); });
  test('unknown: nothing', () => {
    for (const id of ['sonnet', '', undefined, null, 'claude-3-5-sonnet-20241022', 'gpt-5', 'claude-sonnet-5-9; rm', 'claude-constructor-1']) assert.equal(next(id), null, String(id));
    for (const bad of [undefined, {}, { claude: { sonnet: {} } }]) assert.equal(newerModel({ current: 'claude-sonnet-5', registry: bad, now }), null);
  });
  test('the class never changes: another class gets its own version or nothing', () => {
    assert.equal(next('claude-opus-5-6').id, 'claude-opus-6');
    for (const id of ['claude-haiku-4-5', 'claude-fable-1', 'claude-opus-6']) assert.equal(next(id), null, id);
    const swapped = { claude: { sonnet: registry.claude.opus } };
    assert.equal(newerModel({ current: 'claude-sonnet-5', registry: swapped, now }), null, 'a registry entry of another class');
  });
  test('a second run of the same day: nothing; the same version is never offered twice, a later one is', () => {
    const at = '2026-12-22T08:05:00Z';
    assert.equal(next('claude-sonnet-5-9', { told: { id: 'claude-sonnet-5-10', at } }), null);
    assert.equal(next('claude-sonnet-5-8', { told: { id: 'claude-sonnet-5-9', at } }), null, 'one notice a day');
    assert.equal(next('claude-sonnet-5-9', { told: { id: 'claude-sonnet-5-10', at: '2026-11-01T08:05:00Z' } }), null, 'told weeks ago = silence');
    assert.deepEqual(next('claude-sonnet-5-8', { told: { id: 'claude-sonnet-5-9', at: '2026-12-21T23:59:00Z' } }), SONNET);
  });
});

describe('teamwain routines --model-check (T81c)', () => {
  const call = async (...argv) => { const out = []; const code = await main(argv, { env: {}, write: (s) => out.push(s), registry, now }); return { code, out }; };
  test('one line: change / tell / none, exit 0', async () => {
    assert.deepEqual(await call('--model-check', 'claude-opus-4-1'), { code: 0, out: ['tell claude-opus-6 Opus 6'] });
    assert.deepEqual(await call('--model-check', 'claude-sonnet-5-9'), { code: 0, out: ['change claude-sonnet-5-10 Sonnet 5.10'] });
    assert.deepEqual(await call('--model-check', 'whatever'), { code: 0, out: ['none'] });
    assert.deepEqual(await call('--model-check', 'claude-sonnet-5-9', '--told', 'claude-sonnet-5-10', '--told-at', '2026-12-01T08:00:00Z'), { code: 0, out: ['none'] });
  });
  test('--told without --model-check is a usage error', async () => assert.equal((await call('--told', 'x')).code, 2));
  test('the shipped registry: its own models need no change', async () => {
    for (const { id } of Object.values(loadCurrentModels().claude)) assert.equal(newerModel({ current: id, registry: loadCurrentModels() }), null, id);
  });
});
