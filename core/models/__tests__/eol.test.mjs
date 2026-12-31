// T40 (#495): ending AI models. Pure functions + the doctor check (the weekly task: scripts/workflows/__tests__/model-eol.test.mjs). No network, no disk outside temp dirs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { translator } from '#core/i18n/index.mjs';
import { checkModelEol } from '#core/doctor/checks-models.mjs';
import { CHECKS } from '#core/doctor/run.mjs';
import { baseFacts, ids } from '#core/doctor/__tests__/helpers.mjs';
import { daysUntil, evaluateModelEol, loadModelEol, modelsInUse, parseModelEol } from '../eol.mjs';

const NOW = new Date('2026-12-17T10:00:00Z');
const table = parseModelEol({ schemaVersion: 1, models: {
  'claude-old-1': { endsOn: '2026-12-27', replacement: 'claude-new-2', source: 'https://example.com/deprecations' },
  'claude-gone-1': { endsOn: '2026-11-01', replacement: 'claude-new-2' },
  'claude-far-1': { endsOn: '2027-06-01', replacement: 'claude-new-2' },
  'claude-norepl': { endsOn: '2026-12-20' },
} });
const withModels = (models, extra = {}) => baseFacts({ now: NOW, modelEol: table, ...extra }, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'codex' }, adapterOptions: { 'sessions-codex': { models } } }));
const M = (small, medium = 'x-medium', large = 'x-large') => ({ small, medium, large });

describe('model EOL data and evaluation', () => {
  test('the shipped data file loads and validates', () => assert.equal(typeof loadModelEol(), 'object'));
  test('a broken table throws', () => {
    assert.throws(() => parseModelEol({ schemaVersion: 1, models: { a: { endsOn: 'soon' } } }), /endsOn/);
    assert.throws(() => parseModelEol({ models: {} }), /schemaVersion/);
  });
  test('daysUntil counts UTC calendar days', () => { assert.equal(daysUntil('2026-12-27', NOW), 10); assert.equal(daysUntil('2026-12-17', NOW), 0); assert.equal(daysUntil('2026-12-16', NOW), -1); });
  test('ends in 10 days = soon; ended = expired; far away and unknown = nothing', () => {
    const used = [{ model: 'claude-old-1', where: 'a' }, { model: 'CLAUDE-GONE-1', where: 'b' }, { model: 'claude-far-1', where: 'c' }, { model: 'totally-unknown', where: 'd' }];
    const r = evaluateModelEol(used, table, { now: NOW });
    assert.deepEqual(r.map((x) => [x.model, x.level, x.days]), [['CLAUDE-GONE-1', 'expired', -46], ['claude-old-1', 'soon', 10]]);
  });
  test('the end date itself counts as ended', () => assert.equal(evaluateModelEol([{ model: 'claude-norepl', where: 'a' }], table, { now: new Date('2026-12-20T08:00:00Z') })[0].level, 'expired'));
  test('modelsInUse reads the dispatch tiers and the adapter tiers', () => {
    const cfg = { files: { dispatch: 'deploy/dispatch.json' }, adapterOptions: { 'sessions-agent-cli': { models: { small: 'a', medium: 'b', large: 'c' } } } };
    assert.deepEqual(modelsInUse(cfg, { models: { medium: 'm' } }).map((u) => u.model), ['m', 'a', 'b', 'c']);
    assert.deepEqual(modelsInUse({ files: {} }, { models: { medium: 'm' } }), []);
  });
});

describe('doctor check model-eol', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'model-eol')));
  test('ends in 10 days = warning with the human sentence; ended = error; unknown = nothing', () => {
    const w = checkModelEol(withModels(M('claude-old-1')));
    assert.deepEqual(ids(w), ['warn:model-eol']);
    assert.match(w[0].message, /change model claude-old-1 to claude-new-2 in teamwain\.config\.json › adapterOptions\.sessions-codex\.models\.small/);
    assert.deepEqual(ids(checkModelEol(withModels(M('claude-gone-1')))), ['error:model-eol']);
    assert.deepEqual(checkModelEol(withModels(M('never-heard-of-it'))), []);
  });
  test('Czech sentence names the model, the replacement and the place', () => {
    const f = withModels(M('claude-old-1'), { tr: translator('cs') });
    assert.match(checkModelEol(f)[0].message, /změňte model claude-old-1 na claude-new-2 v teamwain\.config\.json/);
  });
  test('an unreadable data file = one warning, never a pass or a crash', () => assert.deepEqual(ids(checkModelEol(baseFacts({ errors: { modelEol: 'boom' } }))), ['warn:model-eol']));
});

