// Parity port of <upstream> scripts/lib/__tests__/parallelGroups.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// --parallel: pořadí výstupu, exit kód při selhání jedné skupiny, buffer (P4 BRANA-RYCHLE). Podvržené skupiny, žádné skutečné kontroly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bufferSink, runGroupsParallel } from '../lib/parallel-groups.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fakeOut() {
  const lines = [];
  return { lines, log: (t) => lines.push(`L ${t}`), error: (t) => lines.push(`E ${t}`) };
}

test('bufferSink: nic nevypíše, dokud se nezavolá flush; pořadí a proud (log/error) zůstanou', () => {
  const s = bufferSink();
  s.log('a %s', 'x'); s.error('b'); s.log('c');
  const out = fakeOut();
  assert.deepEqual(out.lines, []);
  s.flush(out);
  assert.deepEqual(out.lines, ['L a x', 'E b', 'L c']);
});

test('skupiny běží souběžně, výstup je v pevném pořadí zadání (ne podle doběhnutí)', async () => {
  const order = [];
  const mk = (label, ms, failed = 0) => ({ label, run: async (sink) => { sink.log(`start ${label}`); await sleep(ms); order.push(label); sink.log(`konec ${label}`); return failed; } });
  const out = fakeOut();
  const t0 = Date.now();
  const failed = await runGroupsParallel([mk('jest', 120), mk('rules', 60), mk('ostatní', 10)], { out });
  const took = Date.now() - t0;
  assert.equal(failed, 0);
  assert.deepEqual(order, ['ostatní', 'rules', 'jest'], 'doběhly v opačném pořadí…');
  const texts = out.lines.map((l) => l.replace(/ \d+\.\d s/, ' N s'));
  assert.deepEqual(texts, [
    'L start jest', 'L konec jest', 'L   ⏱ skupina „jest“: N s',
    'L start rules', 'L konec rules', 'L   ⏱ skupina „rules“: N s',
    'L start ostatní', 'L konec ostatní', 'L   ⏱ skupina „ostatní“: N s',
  ], '…ale vypsaly se v pořadí zadání, každá celá');
  assert.ok(took < 120 + 60 + 10, `souběžně, ne za sebou (${took} ms)`);
});

test('čas skupiny se měří od jejího startu (podvržené hodiny)', async () => {
  let t = 1000;
  const now = () => t;
  const out = fakeOut();
  await runGroupsParallel([{ label: 'g', run: async () => { t += 383_400; return 0; } }], { now, out });
  assert.match(out.lines.at(-1), /„g“: 383\.4 s$/);
});

test('selhání jedné skupiny = součet selhání > 0 a ostatní skupiny se dokončí a vypíšou', async () => {
  const out = fakeOut();
  const failed = await runGroupsParallel([
    { label: 'a', run: async (s) => { s.log('a ok'); return 0; } },
    { label: 'b', run: async (s) => { s.error('b červená'); return 2; } },
    { label: 'c', run: async (s) => { await sleep(20); s.log('c ok'); return 0; } },
  ], { out });
  assert.equal(failed, 2);
  assert.ok(out.lines.includes('L a ok') && out.lines.includes('E b červená') && out.lines.includes('L c ok'));
  assert.ok(out.lines.some((l) => /„b“: .* \(selhání: 2\)/.test(l)));
});

test('výjimka ze skupiny se počítá jako selhání a je vidět; neplatný návrat je 0', async () => {
  const out = fakeOut();
  const failed = await runGroupsParallel([
    { label: 'boom', run: async () => { throw new Error('rozbito'); } },
    { label: 'sync', run: () => { throw new Error('synchronně'); } },
    { label: 'nic', run: async () => undefined },
  ], { out });
  assert.equal(failed, 2);
  assert.ok(out.lines.some((l) => l.startsWith('E ') && l.includes('rozbito')));
  assert.ok(out.lines.some((l) => l.startsWith('E ') && l.includes('synchronně')));
});

test('prázdný seznam skupin = 0 selhání', async () => {
  assert.equal(await runGroupsParallel([], { out: fakeOut() }), 0);
});

// #643 bod 11: SEC-GATE kontroly se v --parallel dokončí dřív než ostatní skupiny.
import { splitChecks } from '../lib/parallel-groups.mjs';

test('splitChecks: SEC-GATE napřed, pak předpoklady, pak zbytek; nic se neztratí ani nezdvojí, pořadí uvnitř zůstane', () => {
  const fast = [{ name: 'x' }, { name: 'semgrep-run', secGate: true }, { name: 'pre', prerequisite: true }, { name: 'secret-scan', secGate: true }, { name: 'y' }];
  const r = splitChecks(fast);
  assert.deepEqual(r.secGate.map((c) => c.name), ['semgrep-run', 'secret-scan']);
  assert.deepEqual(r.prereq.map((c) => c.name), ['pre']);
  assert.deepEqual(r.rest.map((c) => c.name), ['x', 'y']);
  assert.equal(r.secGate.length + r.prereq.length + r.rest.length, fast.length);
  // a prerequisite that is also SEC-GATE does not run twice
  assert.deepEqual(splitChecks([{ name: 'secret-scan', secGate: true, prerequisite: true }]).prereq, []);
});

