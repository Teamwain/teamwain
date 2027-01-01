// Tests of src/core: run with `npm test` (Node's built-in runner, no extra dependency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItem, countOpen, MAX_TEXT, removeItem, toggleItem } from './items.ts';
import { loadItems, parseItems, saveItems, keyOf, APP } from './storage.ts';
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
  assert.equal(store.map.has(keyOf('items')), true);
});

test('the key belongs to this app; a preview of a change has its own list', () => {
  const store = fake();
  saveItems(store, addItem([], 'milk', '1'), '/shop/');
  assert.ok(APP && keyOf('items').startsWith(APP));
  assert.deepEqual(loadItems(store, '/shop/preview/pr-7/'), []);
  saveItems(store, [], '/shop/preview/pr-7/');
  assert.equal(loadItems(store, '/shop/').length, 1);
});

test('the list under an older key is not lost: it is copied, the old one stays, and the new one wins from then on', () => {
  const store = fake();
  const old = JSON.stringify(addItem([], 'milk', '1'));
  store.map.set('app.items.v1', old);
  assert.deepEqual(loadItems(store), [], 'a new app does not take the list of somebody else');
  assert.equal(loadItems(store, '', ['app.items.v1'])[0].text, 'milk');
  saveItems(store, []);
  assert.deepEqual(loadItems(store, '', ['app.items.v1']), []);
  assert.equal(store.map.get('app.items.v1'), old);
});

test('saveItems reports a refusing store instead of throwing', () => {
  assert.equal(saveItems({ getItem: () => null, setItem: () => { throw new Error('quota'); } }, []), false);
});
