// Ported from <upstream> scripts/ops/__tests__/dispatch-model-fallback.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// V35 (#1644): náhrada Routine bez tokenu — pořadí kandidátů a výběr s tokenem. Bez sítě.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { routineCandidates, routineFor, pickRoutine } from '../dispatch-model.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const off = (...keys) => ({ ...cfg, routines: Object.fromEntries(Object.entries(cfg.routines).map(([k, r]) => [k, keys.includes(k) ? { ...r, enabled: false } : r])) });

describe('routineCandidates', () => {
  test('přesný model první, pak náhrada haiku → sonnet', () => {
    assert.deepEqual(routineCandidates('dorovnani', 'haiku', cfg), ['dorovnani-haiku', 'dorovnani']);
    assert.deepEqual(routineCandidates('dorovnani', 'sonnet', cfg), ['dorovnani']);
  });
  test('recenzent B: sonnet → opus; opus bez náhrady; nikdy haiku', () => {
    assert.deepEqual(routineCandidates('recenzent', 'sonnet', cfg, { risk: 'B' }), ['recenzent-b-sonnet', 'recenzent-b']);
    assert.deepEqual(routineCandidates('recenzent', 'opus', cfg, { risk: 'B' }), ['recenzent-b']);
    assert.deepEqual(routineCandidates('recenzent', 'haiku', cfg, { risk: 'B' }), []);
  });
  test('recenzent A haiku → sonnet A, nikdy B routine', () => {
    assert.deepEqual(routineCandidates('recenzent', 'haiku', cfg, { risk: 'A' }), ['recenzent-a-haiku', 'recenzent-a']);
  });
  test('vypnutá Routine se nenabízí', () => {
    assert.deepEqual(routineCandidates('dorovnani', 'haiku', off('dorovnani-haiku')), []);
    assert.deepEqual(routineCandidates('recenzent', 'sonnet', off('recenzent-b-sonnet'), { risk: 'B' }), []);
    assert.deepEqual(routineCandidates('dorovnani', 'haiku', off('dorovnani-haiku', 'dorovnani')), []);
  });
  test('první kandidát odpovídá routineFor', () => {
    assert.equal(routineCandidates('opravar', 'sonnet', cfg)[0], routineFor('opravar', 'sonnet', cfg));
  });
});

describe('pickRoutine', () => {
  const ok = { ok: true, tokenMtime: 1 };
  const no = { ok: false, reason: 'token nejde přečíst' };
  test('první bez tokenu → druhá s tokenem + řádek náhrady', () => {
    const r = pickRoutine(['a', 'b'], (k) => (k === 'a' ? no : ok));
    assert.equal(r.routine, 'b');
    assert.deepEqual(r.lines, ['a: bez tokenu → náhrada b']);
  });
  test('výjimka čtení se bere jako bez tokenu', () => {
    assert.equal(pickRoutine(['a', 'b'], (k) => { if (k === 'a') throw new Error('EACCES'); return ok; }).routine, 'b');
  });
  test('obě bez tokenu → přeskočeno, každý kandidát nejvýš jednou', () => {
    const seen = [];
    const r = pickRoutine(['a', 'b'], (k) => { seen.push(k); return no; });
    assert.equal(r.routine, null);
    assert.deepEqual(seen, ['a', 'b']);
  });
  test('jediný kandidát bez tokenu → dnešní řádek', () => {
    assert.deepEqual(pickRoutine(['a'], () => no).lines, ['a: token nejde přečíst — přeskočeno']);
  });
});
