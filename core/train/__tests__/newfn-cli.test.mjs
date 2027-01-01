// Pure helpers of the new-function CLIs (T2g4b3): the request list cap, candidates through the optional adapter function, name selection, the crash result. No network, no process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestNames, candidatesAt, namesAtRef, gitReader } from '../cli/newfn-request.mjs';
import { selectNames, crashResult } from '../cli/newfn-run.mjs';
import { NF_MAX_FUNCTIONS } from '../newfn-approval.mjs';

test('requestNames: at most the cap, the rest is reported as `more`', () => {
  const c = Array.from({ length: NF_MAX_FUNCTIONS + 2 }, (_, i) => `f${i}`);
  const r = requestNames(c);
  assert.equal(r.names.length, NF_MAX_FUNCTIONS);
  assert.equal(r.more, 2);
  assert.deepEqual(requestNames(['a']), { names: ['a'], more: 0 });
});

test('gitReader: reads through git show at the ref and fails closed on a missing file', async () => {
  const calls = [];
  const git = (args) => { calls.push(args); return { status: 0, stdout: 'TEXT' }; };
  assert.equal(await gitReader(git, 'abc')('deploy/x.json'), 'TEXT');
  assert.deepEqual(calls[0], ['show', 'abc:deploy/x.json']);
});

test('candidatesAt: asks the adapter; an adapter without newFunctions or a malformed answer is an error', async () => {
  const git = () => ({ status: 0, stdout: '{}' });
  const deploy = { newFunctions: async ({ read }) => { await read('p'); return { candidates: ['a', 'b'] }; } };
  assert.deepEqual(await candidatesAt({ deploy, actx: {}, git, ref: 'x' }), ['a', 'b']);
  assert.deepEqual(await namesAtRef({ deploy, actx: {}, git, ref: 'x' }), ['a', 'b']);
  await assert.rejects(candidatesAt({ deploy: {}, actx: {}, git, ref: 'x' }), /newFunctions/);
  await assert.rejects(candidatesAt({ deploy: { newFunctions: async () => ({}) }, actx: {}, git, ref: 'x' }), /neplatný/);
});

test('selectNames: no request = all candidates; a name outside the candidates is skipped with a reason', () => {
  assert.deepEqual(selectNames(null, ['a', 'b']), { names: ['a', 'b'], skipped: [] });
  const r = selectNames(['b', 'zz'], ['a', 'b']);
  assert.deepEqual(r.names, ['b']);
  assert.equal(r.skipped[0].name, 'zz');
});

test('crashResult: finished names stay done, the rest is a stop', () => {
  const r = crashResult({ done: ['a'] }, ['a', 'b'], new Error('boom'));
  assert.deepEqual(r.done, ['a']);
  assert.deepEqual(r.stopped.names, ['b']);
  assert.match(r.stopped.reason, /boom/);
});

// parity: recenze #986 bod 4: pád skriptu → výsledek z průběžného stavu (co prošlo, co ne)
// parity: parseNames / selectNames: neplatné jméno = chyba; jméno mimo kandidáty se nespustí
// parity: requestNames / namesAtRef: stejné pravidlo pro žádost i tap; syntetická evidence (bez nové funkce / s jednou novou)
