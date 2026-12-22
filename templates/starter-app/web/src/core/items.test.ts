// Tests of src/core: run with `npm test` (Node's built-in runner, no extra dependency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItem, countOpen, MAX_TEXT, removeItem, toggleItem } from './items.ts';
import { loadItems, parseItems, saveItems, STORAGE_KEY } from './storage.ts';
import type { KeyValueStore } from './storage.ts';

const fake = (): KeyValueStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } };
};

test('addItem trims, ignores blank text and caps the length', () => {
  assert.deepEqual(addItem([], '  milk ', 'a'), [{ id: 'a', text: 'milk', done: false }]);
  assert.deepEqual(addItem([], '   ', 'a'), []);
  assert.equal(addItem([], 'x'.repeat(MAX_TEXT + 50), 'a')[0].text.length, MAX_TEXT);
});

test('toggle, remove and count do not change their input', () => {
  const items = addItem(addItem([], 'a', '1'), 'b', '2');
  const toggled = toggleItem(items, '1');
  assert.equal(items[0].done, false);
  assert.equal(toggled[0].done, true);
  assert.equal(countOpen(toggled), 1);
  assert.deepEqual(removeItem(toggled, '1').map((i) => i.id), ['2']);
});

test('storage round trip; broken or foreign data gives an empty list', () => {
  const store = fake();
  const items = addItem([], 'milk', '1');
  assert.equal(saveItems(store, items), true);
  assert.deepEqual(loadItems(store), items);
  assert.deepEqual(parseItems('not json'), []);
  assert.deepEqual(parseItems('{"a":1}'), []);
  assert.deepEqual(parseItems(JSON.stringify([{ id: 1 }, null, { id: 'x', text: 't', done: false }])), [{ id: 'x', text: 't', done: false }]);
  assert.equal(store.map.has(STORAGE_KEY), true);
});

test('saveItems reports a refusing store instead of throwing', () => {
  assert.equal(saveItems({ getItem: () => null, setItem: () => { throw new Error('quota'); } }, []), false);
});
