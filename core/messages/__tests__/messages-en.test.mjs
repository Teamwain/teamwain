// T7i (issue #203): the notification texts of core/messages under `en`; `cs` (and no language) stays today's text (the existing tests pin it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { captainParts } from '#core/messages/captain.mjs';
import { batchParts } from '#core/messages/batch.mjs';
import { tapMessage } from '#core/messages/b-tap.mjs';
import { windowMessage, shipWorkflowsMessage } from '#core/messages/window.mjs';
import { summaryParts, hostingMessage, rollbackLine, recordsLine, contextErrorMessage } from '#core/messages/after.mjs';
import { LOCALES_DIR } from '#core/i18n/index.mjs';

const results = [
  { n: 1, title: 'TG-1 x', status: 'merged' }, { n: 2, status: 'blocked', reason: 'konflikt' }, { n: 3, status: 'deferred', reason: 'x' },
  { n: 4, status: 'awaiting' }, { n: 5, status: 'skipped', reason: 'změněno po review' },
];
const CZECH = /[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/;

test('captain: en lines and detail; the reasons of the train stay as they came (data)', () => {
  const { text, detail } = captainParts({ window: 'noon', results, deferred: [{ number: 9, reason: 'q' }], runUrl: 'https://x', lang: 'en' });
  assert.equal(text.split('\n')[0], '✅ Captain 11:30 — merged 1: #1 TG-1');
  assert.ok(text.includes('🟡 #4 changes a workflow → tap Approve (sent separately)'));
  assert.ok(text.includes('🟡 #5 changed after review → add the label again (Reviewer / Chat)'));
  assert.ok(text.includes('🔴 #2 conflict with the default branch → the Fixer will repair it, do nothing'));
  assert.ok(detail.startsWith('Captain before window 11:30: merged 1, skipped 2, deferred 2, waiting for approval 1'));
  assert.ok(!CZECH.test(text), 'no Czech in the notification lines');
  assert.ok(captainParts({ window: 'noon', results, runUrl: 'u' }).text.startsWith('✅ Kapitán 11:30 — sloučeno 1'), 'no language = cs');
});
test('batch gate: en stop line, blocked line and detail', () => {
  const { text, detail } = batchParts({ window: 'evening', results: results.slice(0, 3), stop: { kind: 'invariant', partial: true, reason: 'r' }, issue: { number: 7 }, gates: 2, minutes: 3, lang: 'en' });
  assert.ok(text.startsWith('🔴 Batch stopped: default branch ≠ tested tree of the batch (issue #7) → tell your AI'));
  assert.ok(text.includes('✅ Captain 19:30 — merged 1: #1 TG-1 (3 min)'));
  assert.ok(detail.startsWith('Captain (batch) before window 19:30: merged 1, blocked 1, deferred 1 — gates 2, 3 min'));
});
test('tap message: en approve / reject / dropped / unused', () => {
  const m = tapMessage({ action: 'approve', done: [1, 2], dropped: [{ n: 3, reason: 'zz' }], labeled: [1], lang: 'en' });
  assert.ok(m.startsWith('✅ Approved 2 control-system change(s): #1, #2'));
  assert.ok(m.includes('🟡 #3 dropped out (zz)'));
  assert.equal(tapMessage({ action: 'reject', done: [4], dropped: [], lang: 'en' }), '✅ Rejected: #4 — ship-blocked + needs-human');
  assert.equal(tapMessage({ action: 'approve', done: [], dropped: [], lang: 'en' }), '🟡 The tap was not used → the reason is in the run');
});
test('window: en verdict lines and the ship-workflows message', () => {
  assert.equal(windowMessage({ window: 'noon', planned: 3, conclusion: 'success', minutes: 2, lang: 'en' }), '✅ Window 12:00 — deployed 3 function(s) (2 min)');
  assert.equal(windowMessage({ window: 'noon', conclusion: 'failure', failedJobs: ['a'], lang: 'en' }), '🔴 Window 12:00 — failed: a → look in the run what failed and have it fixed');
  assert.equal(shipWorkflowsMessage({ pr: 5, result: { n: 5, status: 'merged' }, runUrl: 'u', lang: 'en' }), '✅ Merged #5 (workflow)\nu');
  assert.ok(shipWorkflowsMessage({ pr: 5, result: null, lang: 'en' }).includes('the run ended early'));
});
test('deploy summary: en lines, records, rollback, hosting, context error', () => {
  const s = summaryParts({ origin: 'window', context: { window: 'noon' }, jobs: { deploy: 'success', records: 'success', smoke: 'failure' }, only: 'a,b', deployed: 'a', recordsMerge: 'waiting', recordsPrUrl: 'https://g/pull/4', rollbackIssue: 3, lang: 'en' });
  assert.ok(s.text.includes('🟡 Records PR #4 is waiting → give it the label ready-to-ship'));
  assert.ok(s.detail.includes('HTTP smoke is red'));
  assert.ok(s.detail.includes('Result: ❌ failed (2 function(s))'));
  assert.equal(rollbackLine('done', { issueNumber: 3, lang: 'en' }), '🔴 Rollback done — production is back on the previous revisions. Deploy windows stay stopped until issue #3 is closed. → have the cause fixed, it is in the run');
  assert.equal(recordsLine('waiting', 'https://g/pull/4', { lang: 'en' }), '🟡 Records PR #4 is waiting → give it the label ready-to-ship (the captain merges it)');
  assert.equal(hostingMessage({ origin: 'hotfix', mode: 'deploy', result: 'success', smoke: 'success', lang: 'en' }), '✅ Hosting hosting deployed (hotfix) · smoke ✅');
  assert.equal(hostingMessage({ id: 'web', origin: 'window', mode: 'dry', result: 'failure', lang: 'en' }), '[DRY-RUN]\n🔴 Hosting web failed (window) → look in the run what failed and have it fixed');
  assert.ok(contextErrorMessage({ origin: 'manual', lang: 'en' }).startsWith('🔴 Deploy summary (manual)'));
  assert.ok(summaryParts({ origin: 'manual', context: {}, jobs: { deploy: 'success' }, dryRun: true, lang: 'en' }).detail.startsWith('[DRY-RUN] nothing was deployed'));
});

// ---- every `tr('messages.…')` key used in core/messages exists in both catalogs --------------------------------------------------------------------------------
test('catalog keys used by core/messages exist in en and cs (literal keys and the dynamic `…${id}` families)', () => {
  const dir = resolve(import.meta.dirname, '..');
  const cats = Object.fromEntries(['en', 'cs'].map((l) => [l, JSON.parse(readFileSync(join(LOCALES_DIR, l, 'messages.json'), 'utf8'))]));
  const used = new Set();
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/'messages\.([A-Za-z0-9.]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.size > 60, `found ${used.size} keys`);
  for (const k of used) for (const l of ['en', 'cs']) assert.ok(k in cats[l], `${l}: messages.${k}`);
  for (const id of ['success', 'failure', 'cancelled', 'skipped']) assert.ok(`after.conclusion.${id}` in cats.en);
  for (const id of ['failure', 'cancelled', 'skipped']) assert.ok(`window.conclusion.${id}` in cats.en);
  for (const id of ['window', 'hotfix', 'manual']) assert.ok(`after.origin.${id}` in cats.en);
  const unused = Object.keys(cats.en).filter((k) => !used.has(k) && !/^(after\.(conclusion|origin)|window\.conclusion)\./.test(k));
  assert.deepEqual(unused, [], 'a catalog key that no code uses');
});
