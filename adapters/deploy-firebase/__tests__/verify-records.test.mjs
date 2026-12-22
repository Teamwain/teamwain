// "Fingerprints agree with the plan" (RELEASE-ROLLBACK-1, from #308) - node --test, synthetic fingerprints and plan.
// Ported from <upstream> scripts/deploy/__tests__/verify-records.test.mjs @ 52b4414123cebb8f1615b1d5020ae99dfb4d0db7 (UPSTREAM.md); the CLI test (--records over a directory) has no CLI in this step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyRecords, diffFunctions } from '../lib/verify-records.mjs';
import { STATUS } from '../lib/plan.mjs';

const fp = (functions, over = {}) => ({ commit: 'c'.repeat(40), recordedAt: 'x', codebase: 'default', format: 2, functions, ...over });
const plan = {
  rows: [
    { name: 'a', status: STATUS.changed, codebase: 'default', class: 'normal' },
    { name: 'b', status: STATUS.same, codebase: 'default', class: 'normal' },
    { name: 'n', status: STATUS.new, codebase: 'default', class: 'normal' },
    { name: 'gone', status: STATUS.baselineOnly, class: 'normal' },
    { name: 'm', status: STATUS.changed, codebase: 'mail', class: 'normal' },
  ],
};
const prev = fp({ a: '1', b: '2', gone: '3' });

test('diffFunctions', () => {
  assert.deepEqual(diffFunctions({ a: 1, b: 2, c: 3 }, { a: 1, b: 9, d: 4 }), { changed: ['b'], added: ['d'], removed: ['c'] });
});

test('sedí: změněná a nová funkce z plánu, smazaná z kódu zmizí', () => {
  const r = verifyRecords({ files: [{ codebase: 'default', prev, next: fp({ a: '9', b: '2', n: '5' }) }], commit: 'c'.repeat(40), plan, deployed: new Set(['a', 'n']) });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.touched, ['a', 'n']);
});

test('nesedí: nový otisk funkce BEZE ZMĚNY / mimo plán / nenasazené / z jiného codebase', () => {
  const files = (functions) => [{ codebase: 'default', prev, next: fp({ ...prev.functions, ...functions }) }];
  assert.match(verifyRecords({ files: files({ b: 'X' }), plan }).errors[0], /b has a new fingerprint, but the plan did not deploy it \(SAME\)/);
  assert.match(verifyRecords({ files: files({ zz: 'X' }), plan }).errors[0], /not in the plan/);
  assert.match(verifyRecords({ files: files({ a: 'X' }), plan, deployed: new Set(['n']) }).errors[0], /was not deployed/);
  assert.match(verifyRecords({ files: files({ m: 'X' }), plan }).errors[0], /codebase 'mail'/);
});

test('rebaseline (změna formátu): s --compute projde, když hashe sedí na kód a funkce zůstaly; jinak chyba (#674)', () => {
  const next = (functions) => fp(functions, { format: 3 });
  const cur = { a: 'x', b: 'y' };
  const base = { a: '1', b: '2' };
  const f = (n) => [{ codebase: 'default', prev: fp(base), next: n }];
  assert.deepEqual(verifyRecords({ files: f(next(cur)), current: cur }).errors, []);
  assert.match(verifyRecords({ files: f(next({ a: 'x', b: 'ZLE' })), current: cur }).errors[0], /computed from the code/);
  assert.match(verifyRecords({ files: f(next({ ...cur, c: 'z' })), current: { ...cur, c: 'z' } }).errors[0], /must not add function c/);
  assert.match(verifyRecords({ files: f(next({ a: 'x' })), current: { a: 'x' } }).errors[0], /must not remove function b/);
  // bez --compute (zápis po nasazení) zůstává změna formátu chybou
  assert.match(verifyRecords({ files: f(next(cur)) }).errors[0], /fingerprint format changed/);
});

test('nesedí: zmizelá funkce, kterou plán nehlásí jako smazanou; jiný commit; změna formátu; codebase ≠ soubor', () => {
  assert.match(verifyRecords({ files: [{ codebase: 'default', prev, next: fp({ a: '1', gone: '3' }) }], plan }).errors[0], /b disappeared from the fingerprints/);
  assert.match(verifyRecords({ files: [{ codebase: 'default', prev, next: fp(prev.functions) }], commit: 'd'.repeat(40) }).errors[0], /!= deployed/);
  assert.match(verifyRecords({ files: [{ codebase: 'default', prev, next: fp(prev.functions, { format: 3 }) }] }).errors[0], /fingerprint format changed/);
  assert.match(verifyRecords({ files: [{ codebase: 'mail', prev: null, next: fp({}) }] }).errors[0], /!= file name/);
});

test('#964: deleted from the code but still live (BASELINE-ONLY + LIVE-ONLY) may disappear from the fingerprint; live-only / not in the plan stay errors', () => {
  const p = { rows: [
    { name: 'a', status: STATUS.changed, codebase: 'default', class: 'normal' },
    { name: 'ghost', status: STATUS.baselineOnly, class: 'frozen' },
    { name: 'ghost', status: STATUS.liveOnly, class: '?' },
    { name: 'live', status: STATUS.liveOnly, class: '?' },
  ] };
  const base = fp({ a: '1', ghost: '2', live: '3', unknown: '4' });
  const run = (functions, rows = p.rows) => verifyRecords({ files: [{ codebase: 'default', prev: base, next: fp(functions) }], plan: { rows } }).errors;
  // (a) both rows -> removal OK, regardless of the row order in the plan
  assert.deepEqual(run({ a: '1', live: '3', unknown: '4' }), []);
  assert.deepEqual(run({ a: '1', live: '3', unknown: '4' }, [...p.rows].reverse()), []);
  // (b) only LIVE-ONLY (the fingerprint is not reported by the plan) -> the removal stays an error
  assert.match(run({ a: '1', ghost: '2', unknown: '4' })[0], /live disappeared from the fingerprints.*\(live-only\)/i);
  // (c) the plan does not report the function at all -> still an error
  assert.match(run({ a: '1', ghost: '2', live: '3' })[0], /unknown disappeared from the fingerprints.*not in the plan/);
});

test('pochybnost = varování, ne chyba (review 11. 10.): žádný otisk, prázdný seznam nasazených', () => {
  assert.deepEqual(verifyRecords({ files: [] }).errors, []);
  assert.match(verifyRecords({ files: [] }).warnings[0], /no fingerprint file/);
  const files = [{ codebase: 'default', prev, next: fp({ ...prev.functions, a: 'X' }) }];
  const emptyDeployed = verifyRecords({ files, plan, deployed: new Set() });
  assert.deepEqual(emptyDeployed.errors, [], 'prázdný seznam nasazených records neshodí');
  assert.match(emptyDeployed.warnings.join('\n'), /list of deployed functions is empty/);
});

test('režim current (CI): hash změněné funkce musí odpovídat kódu', () => {
  const files = [{ codebase: 'default', prev, next: fp({ ...prev.functions, a: '9' }) }];
  assert.deepEqual(verifyRecords({ files, current: { a: '9', b: '2' } }).errors, []);
  assert.match(verifyRecords({ files, current: { a: '8' } }).errors[0], /!= computed from the code 8/);
});

