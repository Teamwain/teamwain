// T2l3 (new in the port, nothing upstream): the model literals of the token watch, the routine fallback and the gate check are TIERS (`dispatch.models`).
// A project with its own model names (mini / std / max) must get the SAME decisions as the default names (haiku / sonnet / opus). No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assess, gateByStage } from '../token-watch.mjs';
import { opusPaths, routineCandidates, validateDispatch } from '../dispatch-model.mjs';
import { gateWorthy } from '../dispatch-work.mjs';
import { DEFAULT_MODELS } from '../model-tier.mjs';
import { loadDispatch, releaseLabels, wq } from './work-helpers.mjs';

const MAP = { haiku: 'mini', sonnet: 'std', opus: 'max' };
const CUSTOM = { small: 'mini', medium: 'std', large: 'max' };
const rename = (m) => MAP[m] ?? m;
const base = loadDispatch();
/** The same dispatch data with the project's own model names. */
const custom = validateDispatch({
  ...base,
  models: CUSTOM,
  model: { ...base.model, order: base.model.order.map(rename) },
  routines: Object.fromEntries(Object.entries(base.routines).map(([k, r]) => [k, { ...r, model: rename(r.model) }])),
});
const paths = opusPaths(base, wq);

describe('gateByStage — tiers instead of model names', () => {
  const cases = [];
  for (const stage of ['🟢', '🟡', '🔴', '⛔']) {
    for (const druh of ['implementator', 'opravar', 'recenzent', 'chat']) {
      for (const extra of [{}, { forbidden: true }, { hotfix: true }, { headerPriority: 1 }, { chatOk: true }, { risk: 'A' }, { touches: ['deploy/server/x'], files: ['deploy/server/x'] }]) cases.push({ stage, c: { druh, ...extra } });
    }
  }
  test('every stage × kind × flag: the decision with the custom map equals the default decision (mapped)', () => {
    for (const { stage, c } of cases) for (const model of ['opus', 'sonnet']) {
      const a = gateByStage(c, { model, base: model, stage, paths });
      const b = gateByStage(c, { model: rename(model), base: rename(model), stage, paths, models: CUSTOM });
      assert.equal(b, a === null ? null : rename(a), `${stage} ${JSON.stringify(c)} ${model}`);
    }
  });
  test('without `models` the upstream names apply (backward compatible)', () => {
    assert.equal(gateByStage({ druh: 'implementator', touches: [], headerPriority: 1 }, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'sonnet');
    assert.equal(gateByStage({ druh: 'implementator', forbidden: true, headerPriority: 1 }, { model: 'opus', base: 'opus', stage: '🟡', paths }), 'opus');
  });
  test('a path only for the large tier is never run on the medium one (and not at all in the red stage)', () => {
    const c = { druh: 'implementator', forbidden: true, headerPriority: 1 };
    assert.equal(gateByStage(c, { model: 'std', base: 'std', stage: '🟢', paths, models: CUSTOM }), null);
    assert.equal(gateByStage(c, { model: 'max', base: 'max', stage: '🟢', paths, models: CUSTOM }), 'max');
    assert.equal(gateByStage(c, { model: 'max', base: 'max', stage: '🔴', paths, models: CUSTOM }), null);
  });
  test('yellow stage: the large tier of a non-secure candidate is lowered to the MEDIUM tier of the project', () => {
    assert.equal(gateByStage({ druh: 'implementator', headerPriority: 1, touches: [] }, { model: 'max', base: 'max', stage: '🟡', paths, models: CUSTOM }), 'std');
  });
});

describe('assess — the share of the large tier', () => {
  const NOW = new Date('2026-11-18T10:00:00Z');
  const tw = { ...base.tokenWatch, opusShareAffectsStage: true, opusShareMinUsedPct: 0, opusShareMinRuns: 0 };
  const e = (model) => ({ ts: '2026-11-17T10:00:00Z', mode: 'live', druh: 'implementator', routine: 'x', target: 1, key: `k${Math.random()}`, http: 200, model, vysledek: 'uspech' });
  test('with the project map the runs of `models.large` count as the large share', () => {
    const entries = [e('max'), e('std')];
    const unitsPerRun = { 'implementator:max': 10, 'implementator:std': 4 };
    const mine = assess({ now: NOW, entries, control: { measurements: [] }, tw: { ...tw, unitsPerRun }, models: CUSTOM });
    const dflt = assess({ now: NOW, entries: [e('opus'), e('sonnet')], control: { measurements: [] }, tw: { ...tw, unitsPerRun: { 'implementator:opus': 10, 'implementator:sonnet': 4 } } });
    assert.ok(mine.opusShare > 0.7 && mine.opusShare < 0.72);
    assert.equal(mine.opusShare, dflt.opusShare);
    // without the map the name `max` is not the large tier: the share is 0 (no silent guess)
    assert.equal(assess({ now: NOW, entries, control: { measurements: [] }, tw: { ...tw, unitsPerRun } }).opusShare, 0);
  });
});

describe('routineCandidates — the fallback follows the tiers', () => {
  const same = (druh, model, opts) => {
    const a = routineCandidates(druh, model, base, opts);
    const b = routineCandidates(druh, rename(model), custom, opts);
    assert.deepEqual(b, a.map((k) => k), `${druh} ${model}`);
    return a;
  };
  test('small → medium (and the Reviewer B: medium → large, never small) with the project names', () => {
    assert.deepEqual(same('dorovnani', 'haiku'), ['dorovnani-haiku', 'dorovnani']);
    assert.deepEqual(same('recenzent', 'sonnet', { risk: 'B' }), ['recenzent-b-sonnet', 'recenzent-b']);
    assert.deepEqual(same('recenzent', 'opus', { risk: 'B' }), ['recenzent-b']);
    assert.deepEqual(same('recenzent', 'haiku', { risk: 'B' }), []);
    assert.deepEqual(same('recenzent', 'haiku', { risk: 'A' }), ['recenzent-a-haiku', 'recenzent-a']);
  });
  test('the Reviewer B never runs on the small tier even when such a Routine exists (the tier, not the name "haiku", decides)', () => {
    const withSmallB = { ...custom, routines: { ...custom.routines, 'recenzent-b-mini': { druh: 'recenzent', model: 'mini', riziko: 'B' } } };
    assert.deepEqual(routineCandidates('recenzent', 'mini', withSmallB, { risk: 'B' }), []);
    assert.deepEqual(routineCandidates('recenzent', 'std', withSmallB, { risk: 'B' }), routineCandidates('recenzent', 'std', custom, { risk: 'B' }));
  });
  test('a model name of the old map is not a tier of the custom map: no fallback is invented', () => {
    assert.deepEqual(routineCandidates('dorovnani', 'haiku', custom), []);
    assert.deepEqual(routineCandidates('recenzent', 'haiku', custom, { risk: 'B' }), [], 'the old small name is simply unknown');
  });
});

describe('gateWorthy — tiers', () => {
  const NOW = new Date('2026-11-21T07:50:00Z');
  const full = (touches) => ['<!-- prompt-meta v1', 'label: X', 'model: medium', 'modelReason: none', 'priority: 1', 'risk: A', `touches: ${touches}`, 'budget: 60', '-->', '', '# x', 'MODEL: medium'].join('\n');
  const issue = (n, touches) => ({ number: n, state: 'open', body: full(touches), labels: ['prompt', 'prompt:pripraveno'], comments: [] });
  const snap = (i) => ({ now: NOW, issues: [i], prs: [], closedOrMerged: new Set() });
  test('the same answer with the custom map in every stage (a gate is computed only for what the Watch lets through)', () => {
    for (const stage of ['🟢', '🟡', '🔴', '⛔']) for (const touches of ['docs/a.md', 'deploy/server/x']) {
      const i = issue(1, touches);
      const a = gateWorthy(i, snap(i), { wq, stage, paths, releaseLabels });
      const b = gateWorthy(i, snap(i), { wq, stage, paths, releaseLabels, models: CUSTOM });
      assert.equal(b, a, `${stage} ${touches}`);
    }
  });
  test('defaults = the upstream models', () => assert.deepEqual({ ...DEFAULT_MODELS }, { small: 'haiku', medium: 'sonnet', large: 'opus' }));
});
