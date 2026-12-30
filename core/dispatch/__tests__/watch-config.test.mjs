// T2l3 (new in the port): the watch sections of the dispatch data — defaults (= upstream values) and validation (fail closed). No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { withDispatchDefaults } from '#core/config/dispatch.mjs';
import { validateDispatch } from '../dispatch-model.mjs';
import { validateWatches } from '../watch-config.mjs';
import { DEFAULT_LIMITS as STALL_LIMITS } from '../stall-watch.mjs';
import { DEFAULT_LIMITS as FLOW_LIMITS } from '../flow-watch.mjs';
import { loadDispatch } from './work-helpers.mjs';

const cfg = loadDispatch();

describe('defaults', () => {
  test('the thresholds default to the upstream values (stall minutes, flow limits, metrics hour)', () => {
    assert.equal(cfg.stallWatch.minQueue, 5);
    for (const [k, v] of Object.entries(cfg.stallWatch.limits)) assert.equal(v, STALL_LIMITS[k], k);
    assert.deepEqual(cfg.flowWatch.limits, Object.fromEntries(Object.entries(cfg.flowWatch.limits).map(([k]) => [k, FLOW_LIMITS[k]])));
    assert.equal(cfg.metrics.hour, 6);
    assert.deepEqual([cfg.stallWatch.enabled, cfg.mergeWatch.enabled, cfg.flowWatch.enabled, cfg.canaryWatch.enabled, cfg.metrics.enabled], [true, true, true, true, true]);
  });
  test('the merge watch allows only the Actions bot by default; a person is project data', () => {
    assert.deepEqual(cfg.mergeWatch.allowed, { 'github-actions[bot]': 'any' });
    const mine = withDispatchDefaults({ mergeWatch: { allowed: { 'acme-owner': 'ship.yml' } } });
    assert.deepEqual(mine.mergeWatch.allowed, { 'github-actions[bot]': 'any', 'acme-owner': 'ship.yml' });
  });
  test('the project wins over the defaults and `enabled: false` is kept', () => {
    const mine = withDispatchDefaults({ stallWatch: { enabled: false, minQueue: 2, limits: { blokovane: 45 } } });
    assert.equal(mine.stallWatch.enabled, false);
    assert.equal(mine.stallWatch.minQueue, 2);
    assert.equal(mine.stallWatch.limits.blokovane, 45);
    assert.equal(mine.stallWatch.limits['ceka-na-chat'], 20);
  });
});

describe('validateWatches (fail closed)', () => {
  const bad = (over, re) => assert.throws(() => validateDispatch({ ...cfg, ...over }), re, JSON.stringify(over));
  test('well-formed sections and missing sections pass', () => {
    assert.doesNotThrow(() => validateWatches({}));
    assert.doesNotThrow(() => validateWatches(cfg));
  });
  test('a section must be an object with boolean `enabled`', () => {
    bad({ stallWatch: [] }, /stallWatch musí být objekt/);
    bad({ mergeWatch: { enabled: 'yes' } }, /mergeWatch\.enabled/);
    bad({ canaryWatch: 5 }, /canaryWatch musí být objekt/);
  });
  test('limits: numbers only; stall minutes > 0, flow limits ≥ 0; minQueue integer ≥ 0', () => {
    bad({ stallWatch: { limits: { blokovane: 0 } } }, /stallWatch\.limits\.blokovane/);
    bad({ stallWatch: { limits: { blokovane: 'x' } } }, /stallWatch\.limits\.blokovane/);
    bad({ stallWatch: { limits: [] } }, /stallWatch\.limits musí být objekt/);
    bad({ stallWatch: { minQueue: -1 } }, /minQueue/);
    bad({ flowWatch: { limits: { ready: -5 } } }, /flowWatch\.limits\.ready/);
    assert.doesNotThrow(() => validateWatches({ flowWatch: { limits: { sirotek: 0 } } }));
  });
  test('mergeWatch.allowed: "any" or a workflow file name only (no paths, no other text)', () => {
    bad({ mergeWatch: { allowed: { x: '../evil.yml' } } }, /mergeWatch\.allowed\.x/);
    bad({ mergeWatch: { allowed: { x: 'run rm' } } }, /mergeWatch\.allowed\.x/);
    bad({ mergeWatch: { allowed: [] } }, /mergeWatch\.allowed musí být objekt/);
    assert.doesNotThrow(() => validateWatches({ mergeWatch: { allowed: { x: 'ship.yml', y: 'any' } } }));
  });
  test('flowWatch.live and metrics.hour', () => {
    bad({ flowWatch: { live: 1 } }, /flowWatch\.live/);
    bad({ metrics: { hour: 24 } }, /metrics\.hour/);
    bad({ metrics: { hour: 1.5 } }, /metrics\.hour/);
  });
});
