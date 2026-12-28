// New in the port (T2l1b): the model rule of the Dispatcher over the sample project's data (upstream covers it in dispatcher.test / haiku-routing / review-model tests of other slices).
// Pure functions; the project data comes from core/fixtures/project (files.dispatch + work queue), defaults = upstream values.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { DISPATCH_DEFAULTS, loadDispatchConfig, withDispatchDefaults } from '#core/config/dispatch.mjs';
import { baseModel, escalate, filesNeedOpus, opusPaths, touchesNeedOpus, validateDispatch } from '../dispatch-model.mjs';
import { loadDispatch, FIXTURE_PROJECT } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const wq = loadWorkQueue(FIXTURE_PROJECT);
const paths = opusPaths(cfg, wq);
const impl = (o = {}) => ({ druh: 'implementator', touches: ['src/a.ts'], headerModel: 'sonnet', ...o });

describe('opusPaths and the base model', () => {
  test('opusPaths = opusOnlyTouches + security paths of the work queue + extraOpusPaths (no duplicates)', () => {
    for (const p of [...wq.limits.day.opusOnlyTouches, ...wq.repoCheck.security.paths, ...cfg.model.extraOpusPaths]) assert.ok(paths.includes(p), p);
    assert.equal(new Set(paths).size, paths.length);
    assert.equal(paths.includes('core/**'), false, 'haikuForbiddenTouches is a ban for Haiku, not a reason for Opus (#1127)');
  });
  test('implementator: opus paths / forbidden / header opus with a reason → opus; otherwise sonnet', () => {
    assert.equal(baseModel(impl(), { paths, wq, cfg }), 'sonnet');
    assert.equal(baseModel(impl({ touches: ['deploy/server/x'] }), { paths, wq, cfg }), 'opus');
    assert.equal(baseModel(impl({ forbidden: true, headerModel: 'opus' }), { paths, wq, cfg }), 'opus');
    assert.equal(baseModel(impl({ headerModel: 'opus', headerModelReason: 'migration' }), { paths, wq, cfg }), 'opus');
    assert.equal(baseModel(impl({ headerModel: 'opus', headerModelReason: '  ' }), { paths, wq, cfg }), 'sonnet', 'no reason = sonnet');
    assert.equal(baseModel(impl(), { paths, wq: null, cfg }), null, 'no dispatchedRoutineModels table = fail closed');
  });
  test('recenzent: risk A sonnet, risk B opus unless the sonnet routine is on and nothing is unclear', () => {
    assert.equal(baseModel({ druh: 'recenzent', risk: 'A' }, { paths, wq, cfg }), 'sonnet');
    assert.equal(baseModel({ druh: 'recenzent', risk: 'B' }, { paths, wq, cfg }), 'opus');
    assert.equal(baseModel({ druh: 'recenzent', risk: 'B', reviewOpus: false }, { paths, wq, cfg }), 'sonnet');
    assert.equal(baseModel({ druh: 'recenzent', risk: 'B', reviewOpus: false, kod: true }, { paths, wq, cfg }), 'opus');
    assert.equal(baseModel({ druh: 'recenzent', risk: 'B', reviewOpus: false }, { paths, wq, cfg: null }), 'opus');
  });
  test('haiku only with an enabled haiku routine, otherwise sonnet', () => {
    assert.equal(baseModel({ druh: 'dorovnani' }, { paths, wq, cfg }), 'haiku');
    const off = { ...cfg, routines: { ...cfg.routines, 'dorovnani-haiku': { ...cfg.routines['dorovnani-haiku'], enabled: false } } };
    assert.equal(baseModel({ druh: 'dorovnani' }, { paths, wq, cfg: off }), 'sonnet');
    assert.equal(baseModel({ druh: 'opravar', docsOnly: true, risk: 'A' }, { paths, wq, cfg }), 'haiku');
    assert.equal(baseModel({ druh: 'opravar', docsOnly: true }, { paths, wq, cfg }), 'sonnet', 'no risk = B');
  });
  test('path helpers: exact files and touches (collision semantics)', () => {
    assert.equal(filesNeedOpus(['api/auth/x.ts'], paths), true);
    assert.equal(filesNeedOpus(['src/x.ts'], paths), false);
    assert.equal(touchesNeedOpus(['api/'], paths), true);
    assert.equal(touchesNeedOpus(undefined, paths), false);
  });
});

describe('escalate', () => {
  test('every `escalateAfterFailures` failures one step up the order; above the top = null', () => {
    assert.equal(escalate('haiku', 0, cfg), 'haiku');
    assert.equal(escalate('haiku', 1, cfg), 'haiku');
    assert.equal(escalate('haiku', 2, cfg), 'sonnet');
    assert.equal(escalate('haiku', 4, cfg), 'opus');
    assert.equal(escalate('haiku', 6, cfg), null);
    assert.equal(escalate('opus', 2, cfg), null);
    assert.equal(escalate('gpt', 0, cfg), null, 'unknown model = nothing');
  });
  test('recenzent / revize never change the model; null after maxFailuresPerHead', () => {
    for (const druh of ['recenzent', 'revize']) {
      assert.equal(escalate('opus', cfg.tick.maxFailuresPerHead - 1, cfg, { druh }), 'opus');
      assert.equal(escalate('opus', cfg.tick.maxFailuresPerHead, cfg, { druh }), null);
    }
  });
});

describe('validateDispatch and defaults', () => {
  test('the sample project config is valid and the defaults equal the upstream values', () => {
    assert.equal(validateDispatch(cfg), cfg);
    assert.deepEqual(cfg.model.order, ['haiku', 'sonnet', 'opus']);
    assert.equal(cfg.model.escalateAfterFailures, 2);
    assert.deepEqual([cfg.tokenWatch.weekReset.weekday, cfg.tokenWatch.weekReset.time, cfg.tokenWatch.reservePct], [1, '22:00', 10]);
    assert.deepEqual(cfg.tokenWatch.workWeek.days, [1, 2, 3, 4, 5]);
    assert.deepEqual([cfg.tokenWatch.thresholds.redPct, cfg.tokenWatch.thresholds.stopPct], [80, 95]);
  });
  test('the time zone is the project zone unless the data sets its own; defaults are not mutated', () => {
    const raw = loadProjectFile('dispatch', FIXTURE_PROJECT);
    assert.equal(withDispatchDefaults(raw, { timezone: 'America/New_York' }).tokenWatch.weekReset.timezone, 'America/New_York');
    assert.equal(withDispatchDefaults(raw).tokenWatch.workWeek.timezone, 'UTC');
    const own = withDispatchDefaults({ ...raw, tokenWatch: { weekReset: { timezone: 'Asia/Tokyo' } } }, { timezone: 'UTC' });
    assert.deepEqual([own.tokenWatch.weekReset.timezone, own.tokenWatch.weekReset.weekday], ['Asia/Tokyo', 1]);
    assert.equal(DISPATCH_DEFAULTS.tokenWatch.weekReset.timezone, undefined);
    const arr = withDispatchDefaults({ ...raw, model: { order: ['sonnet', 'opus'] } });
    assert.deepEqual(arr.model.order, ['sonnet', 'opus'], 'arrays are replaced, never merged');
  });
  test('loadDispatchConfig reads files.dispatch of the project (zone = project.timezone)', () => {
    const c = loadDispatchConfig(FIXTURE_PROJECT);
    assert.equal(c.tokenWatch.weekReset.timezone, 'UTC');
    assert.ok(c.routines['implementator-sonnet']);
  });
  test('invalid data is an error (fail closed)', () => {
    const bad = (mut) => { const c = structuredClone(cfg); mut(c); return () => validateDispatch(c); };
    assert.throws(bad((c) => { c.schemaVersion = 2; }), /schemaVersion/);
    assert.throws(bad((c) => { c.routines.x = { druh: 'implementator', model: 'gpt' }; }), /není v model.order/);
    assert.throws(bad((c) => { c.routines.X = { druh: 'implementator', model: 'sonnet' }; }), /klíč Routine/);
    assert.throws(bad((c) => { c.routines.y = { druh: 'bogus', model: 'sonnet' }; }), /neznámý druh/);
    assert.throws(bad((c) => { c.routines.z = { druh: 'recenzent', model: 'sonnet' }; }), /riziko/);
    assert.throws(bad((c) => { c.tick.cooldownMin = 0; }), /tick/);
    assert.throws(bad((c) => { delete c.tokenWatch; }), /tokenWatch/);
    assert.throws(bad((c) => { c.tokenWatch.usageFile = 'relative/pct'; }), /usageFile/);
    assert.throws(bad((c) => { c.tokenWatch.usageFile = '/var/../etc/pct'; }), /usageFile/);
    assert.throws(bad((c) => { delete c.captain; }), /captain/);
    assert.doesNotThrow(bad((c) => { c.tokenWatch.usageFile = '/var/lib/teamwain/pct'; }));
  });
});
