// Parity port of upstream scripts/release/__tests__/batch-for-run.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { batchForRun, batchVarWarning, masterOnlyToBatch } from '#core/train/workflows-path.mjs';

const WF_FILE = '.github/workflows/x.yml';
test('DLUH-126 (a) CAPTAIN_BATCH=true bez master-only PR → batch=true, needsWf=false', () => {
  const r = batchForRun({ batchVar: true, prs: [{ number: 5, files: ['a.js'], masterWorkflows: false }] });
  assert.equal(r.batch, true);
  assert.equal(r.needsWf, false);
});
test('#1262 (b) master-only PR → batch=true, needsWf=true a důvod s číslem PR (dřív batch=false)', () => {
  const r = batchForRun({ batchVar: true, prs: [{ number: 7, files: ['a.js'], masterWorkflows: false }, { number: 9, files: ['b.js'], masterWorkflows: true }] });
  assert.deepEqual([r.batch, r.needsWf], [true, true]);
  assert.match(r.reason, /#9/);
});
test('DLUH-126 (c) PR, které workflow samo mění, volbu nemění (needsWf=false, jde cestou „workflow“ mimo dávku)', () => {
  const r = batchForRun({ batchVar: true, prs: [{ number: 3, files: [WF_FILE], masterWorkflows: true }] });
  assert.deepEqual([r.batch, r.needsWf], [true, false]);
});
test('DLUH-126 (d) bez proměnné je dávka vždy false (i s master-only PR)', () => {
  for (const v of [undefined, false, 'true', '']) assert.equal(batchForRun({ batchVar: v, prs: [{ number: 1, files: ['a'], masterWorkflows: true }] }).batch, false);
});
test('#1262 masterOnlyToBatch: master-only PR → masterWorkflows=false + needsWf; PR měnící workflow a běžné PR beze změny', () => {
  const mo = { number: 1, files: ['a.js'], masterWorkflows: true };
  const own = { number: 2, files: [WF_FILE], masterWorkflows: true };
  const plain = { number: 3, files: ['b.js'], masterWorkflows: false };
  const [a, b, c] = masterOnlyToBatch([mo, own, plain]);
  assert.deepEqual(a, { ...mo, masterWorkflows: false, needsWf: true });
  assert.equal(b, own);
  assert.equal(c, plain);
  assert.ok(!('localMerge' in a), 'dávka lokální sloučení (#842) nemá');
});

// ── #1262: release-batch.yml — token s právem workflows jen v push_wf a ve finish ─────────────────────────────────────────
test('DROBNOSTI-2 (e) platné hodnoty CAPTAIN_BATCH → bez upozornění', () => {
  for (const v of [undefined, '', 'true', 'false']) assert.equal(batchVarWarning(v), null);
});
test('DROBNOSTI-2 (f) neplatné hodnoty → řádek s ⚠️', () => {
  for (const v of ['true:', 'True', ' true', '1', 'yes']) assert.match(batchVarWarning(v), /^⚠️ CAPTAIN_BATCH má neplatnou hodnotu .* dávka v tomto běhu NEBĚŽÍ$/, v);
});
test('DROBNOSTI-2 (g) zpětný apostrof a konec řádku se nahradí, dlouhá hodnota se zkrátí', () => {
  const w = batchVarWarning('```\nx');
  assert.ok(!w.includes('`') && !w.includes('\n'));
  assert.ok(batchVarWarning('a'.repeat(50)).includes(JSON.stringify('a'.repeat(20))));
  assert.ok(!batchVarWarning('a'.repeat(50)).includes('a'.repeat(21)));
});
// #2113 (port): syncHead lives in captain-sync-mark.mjs (350-line limit); the second client `ghWf` is used for the PATCH of the PR branch only, in both files.
test('#1262 batch-finish: the second client (ghWf) only for the PATCH of the PR branch of needsWf; no other call through it', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.match(read('captain-sync-mark.mjs'), /\(entry\.needsWf === true \? ghWf : gh\)\.raw\('PATCH'/);
  for (const f of ['captain-sync-mark.mjs', 'batch-finish.mjs']) assert.equal((read(f).match(/ghWf\)?\.(raw|call)\(/g) ?? []).length, 0, `ghWf is not called otherwise (${f})`);
  assert.match(read('batch-finish.mjs'), /import \{ syncHead, refPath \} from '\.\/captain-sync-mark\.mjs'/);
  assert.match(read('cli/batch-finish.mjs'), /\['failure', 'cancelled'\]\.includes\(env\.PUSH_WF\)/);
});
