// T9f (#245): doctor and the `claude-routines` role map. Names only; the messages never carry a value.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSessionsRoutines as checkSessionsCodex } from '../checks-sessions.mjs';
import { runDoctor } from '../run.mjs';
import { runInit } from '#core/init/init.mjs';
import { baseFacts, errorIds, ids, patchJson, REPO_ROOT, tmp } from './helpers.mjs';

const KEY = 'sessions-claude-routines';
const ROLES = ['implementator-sonnet', 'recenzent-a', 'opravar-sonnet', 'dorovnani', 'hlidka-chatu-sonnet'];
const dispatch = { routines: Object.fromEntries(ROLES.map((r) => [r, { druh: 'implementator', model: 'sonnet' }])) };
const routines = (options, over = {}) => baseFacts({ dispatch, ...over }, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'claude-routines' }, adapterOptions: { ...c.adapterOptions, ...(options ? { [KEY]: options } : {}) } }));
const full = () => Object.fromEntries(ROLES.map((r) => [r, `ROUTINE_${r.toUpperCase().replaceAll('-', '_')}_ID`]));

describe('doctor: sessions claude-routines (T9f)', () => {
  test('other adapters: no finding', () => assert.deepEqual(checkSessionsCodex(baseFacts()), []));
  test('a complete map: no finding', () => assert.deepEqual(checkSessionsCodex(routines({ routines: full() })), []));
  test('missing or empty map = error with the fix naming the roles', () => {
    for (const f of [routines(undefined), routines({}), routines({ routines: {} })]) {
      const out = checkSessionsCodex(f);
      assert.deepEqual(ids(out), ['error:sessions-routines-map']);
      assert.match(out[0].message, /implementator-sonnet/);
      assert.match(out[0].message, /teamwain init/);
    }
  });
  test('a role without an entry = error naming exactly that role', () => {
    const map = full(); delete map['recenzent-a'];
    const out = checkSessionsCodex(routines({ routines: map }));
    assert.deepEqual(ids(out), ['error:sessions-routines-role']);
    assert.match(out[0].message, /recenzent-a/);
    assert.doesNotMatch(out[0].message, /opravar-sonnet/);
  });
  test('reserved prefixes are errors in routines, tokenEnvByRole and tokenEnv (the rule is the Dispatcher\'s own)', () => {
    const map = full(); map.dorovnani = 'TEAMWAIN_ROUTINE_DOROVNANI';
    const out = checkSessionsCodex(routines({ routines: map, tokenEnvByRole: { dorovnani: 'GITHUB_TOKEN_X' }, tokenEnv: 'TEAMWAIN_TOKEN' }));
    assert.deepEqual(ids(out), ['error:sessions-routines-prefix', 'error:sessions-routines-prefix', 'error:sessions-routines-prefix']);
    assert.match(out[0].message, /TEAMWAIN_ROUTINE_DOROVNANI/);
    assert.deepEqual(checkSessionsCodex(routines({ routines: full(), tokenEnv: 'CLAUDE_ROUTINE_TOKEN' })), []);
  });
});

describe('doctor on a project made by init --sessions claude-routines (T9f)', () => {
  test('0 routines errors; deleting the map -> error; the old placeholder-less config of #239 is reported', async () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: REPO_ROOT, sessions: 'claude-routines' }).code, 0);
    const bad = (r) => errorIds(r.findings).filter((i) => i.startsWith('sessions-routines'));
    assert.deepEqual(bad(await runDoctor({ dir, env: {} })), []);
    patchJson(dir, 'teamwain.config.json', (c) => { delete c.adapterOptions[KEY]; return c; });
    assert.deepEqual(bad(await runDoctor({ dir, env: {} })), ['sessions-routines-map']);
  });
});
