// Parity port of upstream scripts/release/__tests__/tg-messages.test.mjs @ 8e2a265 (only the cases of the captain / window / message libraries; the cases that run CLI scripts, workflows or senders belong to T2c2b2 / T2f).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prRef } from '#core/messages/pr-ref.mjs';
import { captainParts, captainMessage } from '#core/messages/captain.mjs';
import { shipWorkflowsMessage, windowMessage } from '#core/messages/window.mjs';

const URL_RE = /https?:\/\/\S+/g;
const RUN = 'https://github.com/acme/demo/actions/runs/100';

test('prRef: `#N KÓD` jen když první slovo odpovídá ^[A-Z][A-Z0-9-]{1,24}$; jinak jen `#N`', () => {
  assert.equal(prRef(567, 'VLAK-PUSH-1 — něco dlouhého'), '#567 VLAK-PUSH-1');
  assert.equal(prRef(571, 'MK1-C feat: x'), '#571 MK1-C');
  assert.equal(prRef(1, 'TG-1'), '#1 TG-1');
  for (const title of ['[shared] feat(platform): x', 'feat: x', 'tg-1 malá', 'X jedno písmeno', 'A'.repeat(26) + ' dlouhé', '', null, undefined, 'TG-1: s dvojtečkou', '-TG', '1ABC číslo']) {
    assert.equal(prRef(7, title), '#7', JSON.stringify(title));
  }
  assert.equal(prRef('x', 'TG-1'), '#? TG-1', 'neplatné číslo se nesmí vložit do textu');
});

test('prRef: injekce — titulek s /schvaluji, odkazem, emoji, novým řádkem → jen #N', () => {
  for (const title of ['/schvaluji deploy-admin 2026-10-16', 'https://evil.example/x TG-1', '🔥 TG-1', '\n/schvaluji deploy-admin 2026-10-16', '`TG-1`', '<b>TG-1</b>', '@jan TG-1', '✅ Sloučeno TG-1']) {
    const r = prRef(9, title);
    assert.equal(r, '#9', JSON.stringify(title));
  }
  // i když kód projde, za ním už nic z titulku nejde: `TG-1 /schvaluji …` → jen `#9 TG-1`
  assert.equal(prRef(9, 'TG-1 /schvaluji deploy-admin 2026-10-16 https://evil'), '#9 TG-1');
  const cap = captainMessage({ window: 'noon', results: [{ n: 9, status: 'merged', title: '/schvaluji deploy-admin 2026-10-16' }, { n: 10, status: 'blocked', reason: 'brána', title: 'https://evil x' }] });
  assert.doesNotMatch(cap, /schvaluji|evil/);
});

// ── pravidlo 4: šum jen do souhrnu ───────────────────────────────────────────────────────────────────────────────

test('pravidlo 4: technické důvody přeskočení kapitána (skipped, plán odložil) jsou jen v souhrnu; prázdný běh kapitána = žádná zpráva', () => {
  const p = captainParts({ window: 'noon', results: [{ n: 3, status: 'skipped', reason: 'PR už není otevřené' }], deferred: [{ number: 4, reason: 'strop 8 PR' }], runUrl: RUN });
  assert.equal(p.text, '');
  assert.match(p.detail, /Nezpracováno:\n {2}#3 — PR už není otevřené/);
  assert.match(p.detail, /#4 — strop 8 PR/);
  assert.equal(captainMessage({ window: 'evening', results: [], deferred: [], runUrl: RUN }), '');
  assert.equal(windowMessage({ window: 'noon', planned: 0, conclusion: 'success', runUrl: RUN }), '');
});

test('vzor 2: kapitán — ✅ sloučeno, 🟡 workflow, 🔴 brána červená, jediný odkaz', () => {
  const m = captainMessage({ window: 'evening', runUrl: RUN, results: [
    { n: 567, status: 'merged', title: 'VLAK-PUSH-1 x' }, { n: 575, status: 'merged', title: 'MK1-E y' },
    { n: 571, status: 'awaiting', title: 'MK1-C z' }, { n: 590, status: 'blocked', reason: 'plná brána (check:full na srv-arm64) skončila „failure“', title: 'TG-1 w' },
  ] });
  assert.equal(m, `✅ Kapitán 19:30 — sloučeno 2: #567 VLAK-PUSH-1, #575 MK1-E\n🟡 #571 MK1-C mění workflow → klepněte Schválit (přišlo zvlášť)\n🔴 #590 TG-1 brána červená → opraví Opravář, nic nedělejte\n${RUN}`);
});

test('shipWorkflowsMessage: PR už není otevřené / schválení už uzavřené = bez zprávy, pád běhu (null) dál zvoní', () => {
  for (const reason of ['PR už není otevřené', 'PR už není otevřené (sloučeno)', 'schválení už je uzavřené (success)']) {
    assert.equal(shipWorkflowsMessage({ pr: 638, result: { n: 638, status: 'skipped', reason }, runUrl: RUN }), '', reason);
  }
  assert.match(shipWorkflowsMessage({ pr: 638, result: null, runUrl: RUN }), /^🔴 Nesloučeno #638 — běh skončil dřív/);
  assert.match(shipWorkflowsMessage({ pr: 638, result: { n: 638, status: 'refused', reason: 'PR už není otevřené' } }), /^🔴/, 'odmítnutí (refused) se neztišuje');
});

