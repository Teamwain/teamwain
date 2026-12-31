// T10h (#281): a role may share the Routine of another role (`sharesWith`): no variables of its own, same id / token, one prompt with both jobs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envNamesOf, kindsOf, mergeRoutinesOptions, rolesOf, sharedRolesOf } from '../routines.mjs';
import { checkSessionsRoutines } from '#core/doctor/checks-sessions.mjs';

const data = (over = {}) => ({ routines: { 'rev-a': { druh: 'recenzent', model: 'sonnet' }, idea: { druh: 'zadavatel', model: 'sonnet', sharesWith: 'rev-a' }, ...over } });

test('a share counts only for an enabled owner that does not share itself; the sharer has no Routine of its own', () => {
  assert.deepEqual(sharedRolesOf(data()), { idea: 'rev-a' });
  assert.deepEqual(rolesOf(data()), ['rev-a']);
  assert.deepEqual(kindsOf(data(), 'rev-a'), ['recenzent', 'zadavatel']);
  // fail safe: a broken share keeps its own Routine (it is never left without one)
  assert.deepEqual(sharedRolesOf(data({ 'rev-a': { druh: 'recenzent', enabled: false } })), {});
  assert.deepEqual(rolesOf(data({ 'rev-a': { druh: 'recenzent', enabled: false } })), ['idea']);
  assert.deepEqual(sharedRolesOf({ routines: { a: { druh: 'x', sharesWith: 'b' }, b: { druh: 'y', sharesWith: 'a' } } }), {}, 'a cycle');
  assert.deepEqual(sharedRolesOf({ routines: { a: { druh: 'x', sharesWith: 'a' } } }), {}, 'itself');
  assert.deepEqual(sharedRolesOf({ routines: { a: { druh: 'x', sharesWith: 'b' }, b: { druh: 'y', sharesWith: 'c' }, c: { druh: 'z' } } }), { b: 'c' }, 'no chains');
  assert.deepEqual(sharedRolesOf(null), {});
});

test('the role map gives the sharer the variables of the owner; an edited map is never overwritten', () => {
  const o = mergeRoutinesOptions(undefined, rolesOf(data()), sharedRolesOf(data()));
  assert.equal(o.routines.idea, envNamesOf('rev-a').id);
  assert.equal(o.tokenEnvByRole.idea, envNamesOf('rev-a').token);
  assert.equal(mergeRoutinesOptions({ routines: { idea: 'MY_ID' } }, ['rev-a'], { idea: 'rev-a' }).routines.idea, 'MY_ID');
});

test('doctor: the sharer needs its entry in the map like any role (an error with the role name)', () => {
  const config = (map) => ({ adapters: { sessions: 'claude-routines' }, adapterOptions: { 'sessions-claude-routines': { routines: map, tokenEnvByRole: {} } } });
  const ok = mergeRoutinesOptions(undefined, rolesOf(data()), sharedRolesOf(data()));
  assert.deepEqual(checkSessionsRoutines({ config: config(ok.routines), dispatch: data() }).filter((f) => f.id === 'sessions-routines-role'), []);
  const lacking = checkSessionsRoutines({ config: config({ 'rev-a': 'ROUTINE_REV_A_ID' }), dispatch: data() }).filter((f) => f.id === 'sessions-routines-role');
  assert.equal(lacking.length, 1);
  assert.match(JSON.stringify(lacking[0]), /idea/);
});
