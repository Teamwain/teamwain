// Tests of src/core: run with `npm test` (Node's built-in runner, no extra dependency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItem, countOpen, MAX_TEXT, removeItem, toggleItem } from './items.ts';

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

test('an unknown id changes nothing', () => {
  const items = addItem([], 'a', '1');
  assert.deepEqual(toggleItem(items, 'nope'), items);
  assert.deepEqual(removeItem(items, 'nope'), items);
});
