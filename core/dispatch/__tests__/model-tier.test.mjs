// T2l2 (new in the port, nothing upstream): model tiers small | medium | large. The tier -> model map is project data (`dispatch.models`), defaults haiku / sonnet / opus.
// A header may carry a tier or an old model name; both resolve to the same concrete model. No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODELS, TIERS, canonicalModel, modelsProblem, modelTiersOf, tierOf } from '../model-tier.mjs';
import { baseModel, validateDispatch } from '../dispatch-model.mjs';
import { withDispatchDefaults } from '#core/config/dispatch.mjs';
import { loadWorkQueue, parseMeta, validateIssue } from '#core/queue/prompt-issue.mjs';
import { body } from '#core/queue/__tests__/parity-helpers.mjs';
import { FIXTURE_PROJECT, loadDispatch } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const wq = loadWorkQueue(FIXTURE_PROJECT);
const custom = { small: 'haiku', medium: 'opus', large: 'opus' };

describe('canonicalModel / tierOf', () => {
  test('tier → project model; old name unchanged; tiers are case-insensitive', () => {
    assert.equal(canonicalModel('medium'), 'sonnet');
    assert.equal(canonicalModel(' SMALL '), 'haiku');
    assert.equal(canonicalModel('large'), 'opus');
    assert.equal(canonicalModel('sonnet'), 'sonnet');
    assert.equal(canonicalModel('Sonnet 5.5'), 'Sonnet 5.5');
    assert.equal(canonicalModel('medium', custom), 'opus');
  });
  test('nothing / unknown stays as it is (validators reject it later)', () => {
    assert.equal(canonicalModel(undefined), '');
    assert.equal(canonicalModel('gpt'), 'gpt');
  });
  test('tierOf: tier name or concrete model → tier, unknown → null', () => {
    assert.equal(tierOf('small'), 'small');
    assert.equal(tierOf('Haiku'), 'small');
    assert.equal(tierOf('sonnet'), 'medium');
    assert.equal(tierOf('opus', custom), 'medium'); // first tier that maps to it
    assert.equal(tierOf('gpt'), null);
  });
  test('defaults equal the upstream models', () => assert.deepEqual({ ...DEFAULT_MODELS }, { small: 'haiku', medium: 'sonnet', large: 'opus' }));
});

describe('modelsProblem / modelTiersOf', () => {
  test('valid map → null; non-object, unknown tier, missing tier, bad name → text (fail closed)', () => {
    assert.equal(modelsProblem(DEFAULT_MODELS), null);
    for (const bad of [null, [], 'x', { ...DEFAULT_MODELS, huge: 'opus' }, { small: 'haiku', medium: 'sonnet' }, { ...DEFAULT_MODELS, large: '' }, { ...DEFAULT_MODELS, large: 'op us' }]) {
      assert.equal(typeof modelsProblem(bad), 'string', JSON.stringify(bad));
    }
    assert.deepEqual([...TIERS], ['small', 'medium', 'large']);
  });
  test('sample project: the tier map is the defaults (or the project data over them)', () => {
    const m = modelTiersOf(FIXTURE_PROJECT);
    assert.equal(modelsProblem(m), null);
    assert.deepEqual(Object.keys(m).sort(), ['large', 'medium', 'small']);
  });
});

describe('validateDispatch: models', () => {
  const withModels = (models) => validateDispatch(withDispatchDefaults({ ...cfg, models }, { timezone: 'Europe/Prague' }));
  test('valid map inside model.order passes', () => assert.ok(withModels(custom)));
  test('unknown tier / bad name → error', () => {
    assert.throws(() => withModels({ ...DEFAULT_MODELS, huge: 'opus' }), /models/);
    assert.throws(() => withModels({ ...DEFAULT_MODELS, small: 'bad name' }), /models/);
  });
  test('a tier mapped to a model outside model.order → error', () => assert.throws(() => withModels({ ...DEFAULT_MODELS, large: 'nonexistent' }), /model\.order/));
});

describe('baseModel in tiers', () => {
  test('default map = the upstream decisions (chat: sensitive → large, revize → medium)', () => {
    assert.equal(baseModel({ druh: 'chat', sensitive: true }, { wq, cfg }), 'opus');
    assert.equal(baseModel({ druh: 'revize' }, { wq, cfg }), 'sonnet');
  });
  test('custom map: the medium tier follows the project data, not a literal', () => {
    const c = { ...cfg, models: custom };
    assert.equal(baseModel({ druh: 'revize' }, { wq, cfg: c }), 'opus');
    assert.equal(baseModel({ druh: 'recenzent', risk: 'A' }, { wq, cfg: c }), 'opus');
  });
  test('unknown kind → null (fail closed)', () => assert.equal(baseModel({ druh: 'x' }, { wq, cfg }), null));
});

describe('issue header with a tier (backward compatible)', () => {
  const cfgTier = { ...wq, modelTiers: DEFAULT_MODELS };
  test('parseMeta: model: medium → sonnet, model: sonnet stays', () => {
    assert.equal(parseMeta(body({ meta: { model: 'medium' } }), cfgTier).meta.model, 'sonnet');
    assert.equal(parseMeta(body({ meta: { model: 'sonnet' } }), cfgTier).meta.model, 'sonnet');
  });
  test('validateIssue: header tier matches MODEL: line given as tier or as name; mismatch is an error', () => {
    const none = { touchesRules: null, trustClosure: null };
    assert.deepEqual(validateIssue(body({ meta: { model: 'medium' }, model: 'Sonnet (hotovo)' }), cfgTier, none), []);
    assert.deepEqual(validateIssue(body({ meta: { model: 'sonnet' }, model: 'medium' }), cfgTier, none), []);
    assert.ok(validateIssue(body({ meta: { model: 'medium' }, model: 'Opus' }), cfgTier, none).some((e) => /nesouhlasí/.test(e)));
  });
  test('a custom map changes what the tier means', () => {
    const c = { ...wq, modelTiers: custom };
    assert.equal(parseMeta(body({ meta: { model: 'medium' } }), c).meta.model, 'opus');
  });
});
