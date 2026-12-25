// T6e: the secrets of the scheduled Dispatcher tick have FIXED names (ACTIONS_SECRETS), they are not config keys: in `actions` mode they are not "unknown" secrets
// (a false warning on every fresh install); in another mode a workflow that uses them is still reported. A real secret nobody named is reported as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
import { checkSecretNames } from '../checks-config.mjs';
import { baseFacts } from './helpers.mjs';

const uses = (names) => ({ 'dispatch-tick.yml': `on: x\njobs:\n  j:\n    secrets:\n${names.map((n) => `      ${n}: \${{ secrets.${n} }}`).join('\n')}\n` });
const facts = (mode, names) => baseFacts({ workflows: uses(names) }, (c) => ({ ...c, ...(mode ? { dispatch: { mode } } : {}) }));
const tick = Object.values(ACTIONS_SECRETS);

test('actions mode: the tick secrets are known', () => assert.deepEqual(checkSecretNames(facts('actions', tick)), []));
test('another mode: the same workflow is reported (it should not be installed there)', () => assert.equal(checkSecretNames(facts('manual', tick)).length, 1));
test('actions mode: an unknown secret is still reported', () => {
  const out = checkSecretNames(facts('actions', [...tick, 'SOMETHING_ELSE']));
  assert.equal(out.length, 1);
  assert.match(out[0].message, /SOMETHING_ELSE/);
  assert.doesNotMatch(out[0].message, /TEAMWAIN_DISPATCH/);
});
