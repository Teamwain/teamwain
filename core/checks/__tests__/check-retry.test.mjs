// Parity port of upstream checkRetry.test.mjs (DLUH-121 #1179) @ 8de3c4039e59f2457559709d3d91b41a889656c7 + the wiring in core/checks (runList, main).
// Mutation: removing `attempt < max` or the `--retry-failed` switch breaks a test here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldRetry, flakyLine, runWithRetry, flakySummary, writeStepSummary } from '../lib/check-retry.mjs';
import { runList } from '../run.mjs';

const seq = (...codes) => { let i = 0; const calls = { n: 0 }; return { calls, exec: async () => { calls.n++; return { code: codes[Math.min(i++, codes.length - 1)], out: `běh ${i}` }; } }; };

test('(a) padlá → opakování → prošla = úspěch + hlášení NESTABILNÍ', async () => {
  const s = seq(1, 0);
  const r = await runWithRetry({ name: 'k', exec: s.exec, max: 1 });
  assert.equal(r.code, 0);
  assert.equal(r.flaky, true);
  assert.equal(s.calls.n, 2);
  assert.match(flakyLine('k', 1000, 2000), /^⚠️ NESTABILNÍ: k padla, při opakování prošla/);
});
test('(b) padlá 2× = selhání, výstup prvního běhu zůstane k dispozici', async () => {
  const r = await runWithRetry({ name: 'k', exec: seq(1, 1).exec, max: 1 });
  assert.equal(r.code, 1);
  assert.equal(r.flaky, false);
  assert.equal(r.firstOut, 'běh 1');
});
test('(c) bez --retry-failed (max 0) se neopakuje nic; main zapíná max 1 jen s --full --retry-failed', async () => {
  const s = seq(1, 0);
  assert.equal((await runWithRetry({ name: 'k', exec: s.exec, max: 0 })).code, 1);
  assert.equal(s.calls.n, 1);
  assert.match(readFileSync(new URL('../main.mjs', import.meta.url), 'utf8'), /max: full && has\('--retry-failed'\) \? 1 : 0/);
});
test('(d) chybějící node_modules se neopakuje', async () => {
  assert.equal(shouldRetry({ code: 1, attempt: 0, max: 1, noDeps: true }), false);
  const s = seq(1, 0);
  assert.equal((await runWithRetry({ name: 'k', exec: s.exec, max: 1, noDeps: true })).code, 1);
  assert.equal(s.calls.n, 1);
});
test('(e) opakuje se nejvýš jednou', async () => {
  const s = seq(1, 1, 1, 1);
  await runWithRetry({ name: 'k', exec: s.exec, max: 1 });
  assert.equal(s.calls.n, 2);
  assert.equal(shouldRetry({ code: 1, attempt: 1, max: 1 }), false);
  assert.equal(shouldRetry({ code: 1, attempt: 0, max: 1 }), true);
  assert.equal(shouldRetry({ code: 0, attempt: 0, max: 1 }), false);
});
test('souhrn: jména nestabilních; zápis do GITHUB_STEP_SUMMARY jen v Actions', () => {
  assert.equal(flakySummary([]), null);
  assert.equal(flakySummary(['a', 'b']), 'nestabilní: 2 (a, b)');
  const out = [];
  assert.equal(writeStepSummary(['a'], {}, (f, t) => out.push([f, t])), false);
  assert.equal(writeStepSummary(['a'], { GITHUB_STEP_SUMMARY: 'S' }, (f, t) => out.push([f, t])), true);
  assert.match(out[0][1], /nestabilní: 1 \(a\)/);
});
test('runList: bez retry selže hned; s retry { max: 1 } se pád zopakuje a prošlá kontrola se zapíše do flaky; padlá 2× je dál selhání', async () => {
  const flipFlop = { name: 'flip', kind: 'fast', argv: ['node', '-e', "const f=process.env.TMPFLAG;const fs=require('fs');if(fs.existsSync(f)){process.exit(0)}fs.writeFileSync(f,'x');process.exit(1)"] };
  const mk = () => ({ ...flipFlop, env: { TMPFLAG: `${process.env.TMPDIR ?? '/tmp'}/teamwain-flip-${process.pid}-${Math.random()}` } });
  const sink = (log = []) => ({ log: (s) => log.push(s), error: (s) => log.push(s) });
  const none = await runList(process.cwd(), [mk()], 't', { sink: sink() });
  assert.equal(none, 1);
  const retry = { max: 1, flaky: [] };
  const log = [];
  assert.equal(await runList(process.cwd(), [mk()], 't', { sink: sink(log), retry }), 0);
  assert.deepEqual(retry.flaky, ['flip']);
  assert.ok(log.some((l) => /NESTABILNÍ/.test(l)));
  const always = { name: 'bad', kind: 'fast', argv: ['node', '-e', 'process.exit(1)'] };
  assert.equal(await runList(process.cwd(), [always], 't', { sink: sink(), retry: { max: 1, flaky: [] } }), 1);
});

// SMYČKA-1 (#924, ported as `keepWhenChanged` in the checks file): a full-only check the fast run still runs when given files changed.
import { keepChecks, changedVsDefault } from '../keep.mjs';
import { prePushChecks, validateChecksFile } from '../checks-file.mjs';

const KEEP_CFG = { schemaVersion: 1, keepWhenChanged: [{ check: 'slow', files: ['deploy/registry.json'] }], checks: [
  { name: 'quick', kind: 'fast', argv: ['node', '-e', '0'] }, { name: 'slow', kind: 'fast', fullOnly: true, argv: ['node', '-e', '0'] }] };
test('keepWhenChanged: změněný soubor vynutí full-only kontrolu v rychlé sadě; jinak zůstane vynechaná', () => {
  validateChecksFile(KEEP_CFG);
  assert.deepEqual(prePushChecks(KEEP_CFG).map((c) => c.name), ['quick']);
  const keep = keepChecks(KEEP_CFG.keepWhenChanged, ['deploy/registry.json', 'x']);
  assert.deepEqual([...keep], ['slow']);
  assert.deepEqual(prePushChecks(KEEP_CFG, { keep }).map((c) => c.name), ['quick', 'slow']);
  assert.deepEqual([...keepChecks(KEEP_CFG.keepWhenChanged, ['other'])], []);
});
test('keepWhenChanged: neznámá nebo ne-fullOnly kontrola, cizí pole a nebezpečná cesta = chyba (fail closed)', () => {
  for (const bad of [[{ check: 'nope', files: ['a'] }], [{ check: 'quick', files: ['a'] }], [{ check: 'slow', files: ['../a'] }], [{ check: 'slow', files: [] }], [{ check: 'slow', files: ['a'], x: 1 }], 'x']) {
    assert.throws(() => validateChecksFile({ ...KEEP_CFG, keepWhenChanged: bad }), /keepWhenChanged/);
  }
});
test('changedVsDefault: větev z configu, chyba gitu = prázdný seznam; git dostane jen pevné argumenty', () => {
  const calls = [];
  const spawn = (cmd, args) => { calls.push([cmd, ...args]); return args[0] === 'merge-base' ? { status: 0, stdout: 'abc\n' } : { status: 0, stdout: 'a.js\n\nb.js\n' }; };
  assert.deepEqual(changedVsDefault('/r', 'trunk', spawn), ['a.js', 'b.js']);
  assert.deepEqual(calls, [['git', 'merge-base', 'origin/trunk', 'HEAD'], ['git', 'diff', '--name-only', 'abc']]);
  assert.deepEqual(changedVsDefault('/r', 'main', () => ({ status: 1, stdout: '' })), []);
});
