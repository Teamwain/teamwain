// Port fixes (review PR #75): one merged map of rules files for drift CLI and dry-run dedupe; paths repo-relative without `..`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesFileMap, DEFAULT_RULES_FILES } from '../lib/rules-autodry.mjs';
import adapter from '../index.mjs';

test('port: rulesFileMap — částečné rulesFiles nezúží výchozí soubory; .. / absolutní cesta = chyba', () => {
  const m = rulesFileMap({ rules: 'db/firestore.rules' });
  assert.deepEqual(Object.values(m).sort(), ['db/firestore.rules', DEFAULT_RULES_FILES[1], DEFAULT_RULES_FILES[2]].sort());
  for (const bad of [{ rules: '../x' }, { rules: '/etc/passwd' }, { indexes: 'a/../../b' }, { storage: '' }, { x: 5 }]) assert.throws(() => rulesFileMap(bad), JSON.stringify(bad));
});

test('port: runRulesDry s neplatnými rulesFiles nic nedispatchne', async () => {
  const calls = [];
  const r = await adapter.runRulesDry({ gh: {}, dispatch: async (...a) => { calls.push(a); }, sha: 'a'.repeat(40), now: new Date(), action: 'dispatch', ctx: { config: { adapterOptions: { 'deploy-firebase': { rulesFiles: { rules: '../x' } } } } } });
  assert.equal(r.dispatched, false);
  assert.deepEqual(calls, []);
});
