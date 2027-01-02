// Tests of src/core/lists.ts: run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ITEM_TITLE, MAX_LIST_NAME, cleanItemTitle, cleanListName, parseItemRows, parseLists, pickList } from './lists.ts';
import { countOpen } from './items.ts';

test('names and titles are trimmed, squeezed and capped to what the database accepts; blank stays blank', () => {
  assert.equal(cleanItemTitle('  milk   2 l '), 'milk 2 l');
  assert.equal(cleanItemTitle('   '), '');
  assert.equal(cleanItemTitle(undefined), '');
  assert.equal(cleanItemTitle('x'.repeat(MAX_ITEM_TITLE + 40)).length, 200);
  assert.equal(cleanListName('y'.repeat(MAX_LIST_NAME + 5)).length, 120);
});

test('rows are mapped; a broken row is dropped, garbage input gives an empty list', () => {
  assert.deepEqual(parseLists([{ id: 'a', name: 'Home' }, { id: 1, name: 'x' }, null, 'str', { id: '', name: 'n' }]), [{ id: 'a', name: 'Home' }]);
  assert.deepEqual(parseItemRows([{ id: 'i', title: 'milk', done: false }, { id: 'j', title: 'bread' }, { id: 'k', title: 3, done: true }]), [{ id: 'i', text: 'milk', done: false }]);
  for (const junk of [null, undefined, {}, 'x', 5]) { assert.deepEqual(parseLists(junk), []); assert.deepEqual(parseItemRows(junk), []); }
});

test('mapped items work with the counting of the starter', () => {
  assert.equal(countOpen(parseItemRows([{ id: '1', title: 'a', done: false }, { id: '2', title: 'b', done: true }])), 1);
});

test('pickList keeps the chosen list while it exists, else the first, else null', () => {
  const lists = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  assert.equal(pickList(lists, 'b'), 'b');
  assert.equal(pickList(lists, 'gone'), 'a');
  assert.equal(pickList(lists, null), 'a');
  assert.equal(pickList([], 'a'), null);
});
