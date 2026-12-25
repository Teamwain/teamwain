// Ported from <upstream> scripts/ops/__tests__/token-watch-red.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// ZAMEK-CERVENA (#1341): ve 🔴 smí Recenzent (A i B) jen s chat-ok na hlavě nebo hotfixem; ostatní druhy a ⛔ beze změny.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { opusPaths } from '../dispatch-model.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';
import { gateByStage } from '../token-watch.mjs';

const wq = loadWorkQueue();
const paths = opusPaths(loadDispatch(), wq);
const gate = (c, stage, model = 'opus') => gateByStage(c, { model, base: model, stage, paths });
const rec = (over = {}) => ({ druh: 'recenzent', risk: 'B', ...over });

describe('🔴 Recenzent (#1341)', () => {
  test('chat-ok → model; bez chat-ok → null (mutace: bez podmínky chat-ok tento test padne)', () => {
    assert.equal(gate(rec({ chatOk: true }), '🔴'), 'opus');
    assert.equal(gate(rec({ chatOk: true, risk: 'A' }), '🔴', 'sonnet'), 'sonnet');
    assert.equal(gate(rec({ chatOk: false }), '🔴'), null);
    assert.equal(gate(rec(), '🔴'), null);
    assert.equal(gate(rec({ chatOk: 'yes' }), '🔴'), null, 'jen přesně true');
  });
  test('hotfix pustí Recenzenta i bez chat-ok', () => {
    assert.equal(gate(rec({ hotfix: true }), '🔴'), 'opus');
  });
  test('cesty jen pro Opus (forbidden) + chat-ok → opus; bez chat-ok → null', () => {
    assert.equal(gate(rec({ forbidden: true, chatOk: true }), '🔴'), 'opus');
    assert.equal(gate(rec({ forbidden: true, chatOk: false }), '🔴'), null);
    assert.equal(gate(rec({ forbidden: true, chatOk: true }), '🔴', 'sonnet'), null, 'forbidden nikdy na Sonnetu');
  });
  test('Implementátor bez bezpečnosti / hotfixu ve 🔴 dál null; Opravář beze změny', () => {
    assert.equal(gate({ druh: 'implementator', headerPriority: 2, touches: [] }, '🔴', 'sonnet'), null);
    assert.equal(gate({ druh: 'implementator', forbidden: true, chatOk: true }, '🔴'), null);
    assert.equal(gate({ druh: 'opravar', files: [], hotfix: true }, '🔴', 'sonnet'), 'sonnet');
  });
  test('⛔ = nic i s chat-ok', () => {
    assert.equal(gate(rec({ chatOk: true }), '⛔'), null);
    assert.equal(gate(rec({ chatOk: true, hotfix: true }), '⛔'), null);
  });
  test('🟡 a 🟢 beze změny', () => {
    for (const stage of ['🟡', '🟢']) {
      assert.equal(gate(rec(), stage), 'opus');
      assert.equal(gate(rec({ chatOk: false }), stage), 'opus');
    }
  });
});
