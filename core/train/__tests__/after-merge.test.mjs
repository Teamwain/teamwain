// Ported from <upstream> scripts/release/__tests__/after-merge.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — planning and dispatch after a captain merge (pure, injected client).
// Port: the workflow list, the captain workflow and the branch are parameters; tests that read workflow YAML of the upstream repo are → #11 (docs/testy-parita-vynechano.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseResults, planAfterMerge, dispatchAll, summaryText, planContinue, progressSince, dispatchContinue } from '#core/train/after-merge.mjs';
import { DEFAULT_AFTER_MERGE_WORKFLOWS as AFTER_MERGE_WORKFLOWS } from '#core/train/names.mjs';
import { main } from '#core/train/cli/after-merge.mjs';
import { runCli } from './after-helpers.mjs';

const BRANCH = 'main';
const planAM = (o) => planAfterMerge({ workflows: AFTER_MERGE_WORKFLOWS, ...o });

const merged = (n) => JSON.stringify({ n, status: 'merged', reason: 'abc12345' });
const blocked = (n) => JSON.stringify({ n, status: 'blocked', reason: 'červená brána' });

test('parseResults: řetězce, pole z dávky, null a nesmysl', () => {
  const r = parseResults([merged(1), null, JSON.stringify([{ n: 2, status: 'merged' }, { n: 3, status: 'blocked' }]), 'nesmysl', '{}']);
  assert.deepEqual(r.map((x) => x.n), [1, 2, 3]);
  assert.deepEqual(parseResults('nejde parsovat'), []);
});

test('0 sloučených → nic (i s blokovanými a přeskočenými)', () => {
  for (const results of [[], [null, null], [blocked(4)], [JSON.stringify({ n: 5, status: 'skipped' }), JSON.stringify({ n: 6, status: 'awaiting' })]]) {
    const p = planAM({ results, batchResult: 'skipped' });
    assert.equal(p.run, false);
    assert.deepEqual(p.workflows, []);
  }
});

test('≥ 1 sloučené → celý seznam workflowů', () => {
  const p = planAM({ results: [blocked(1), merged(2), merged(3)], batchResult: 'skipped' });
  assert.equal(p.run, true);
  assert.deepEqual(p.workflows, AFTER_MERGE_WORKFLOWS);
  assert.deepEqual(p.merged, [2, 3]);
});

test('dávka: výstupy nejsou vidět, rozhoduje výsledek jobu batch; success i failure (půlení může sloučit zelený prefix) spouští, ostatní ne', () => {
  for (const batchResult of ['success', 'failure']) assert.equal(planAM({ results: [], batchResult }).run, true, batchResult);
  for (const batchResult of ['skipped', 'cancelled', '', undefined]) assert.equal(planAM({ results: [], batchResult }).run, false, String(batchResult));
});

test('dry-run kapitána → nic, i když výsledky říkají merged', () => {
  const p = planAM({ results: [merged(1)], batchResult: 'success', dry: true });
  assert.equal(p.run, false);
  assert.deepEqual(p.workflows, []);
});

test('dispatchAll: chyba jednoho workflowu (HTTP 403 i výjimka) neshodí ostatní, skončí jako varování', async () => {
  const calls = [];
  const gh = {
    async raw(method, path, body) {
      calls.push([method, path, body]);
      if (path.includes('master-health')) return { status: 403, data: { message: 'Resource not accessible' } };
      if (path.includes('knip')) throw new Error('síť');
      return { status: 204, data: null };
    },
  };
  const out = await dispatchAll(gh, ['docs-regenerate.yml', 'master-health.yml', 'knip.yml'], BRANCH);
  assert.deepEqual(out.dispatched, ['docs-regenerate.yml']);
  assert.equal(out.warnings.length, 2);
  assert.equal(calls.length, 3, 'každý workflow se zkusí');
  assert.deepEqual(calls[0], ['POST', '/actions/workflows/docs-regenerate.yml/dispatches', { ref: BRANCH }]);
  assert.match(summaryText(planAM({ results: [merged(1)] }), out), /Po sloučení spuštěno: docs-regenerate\.yml.*\n⚠️ dispatch selhal — master-health\.yml/);
});

test('souhrn: nic sloučeno / dry-run neříká „spuštěno“', () => {
  assert.match(summaryText(planAM({ results: [] })), /nespuštěno nic/);
  assert.match(summaryText(planAM({ results: [merged(1)], dry: true })), /dry-run/);
});

// ── KAPITAN-PLOVOUCI: pokračování po stropu ─────────────────────────────────────────────────────────────────────────

const CAP = JSON.stringify([{ number: 7, reason: 'strop', cap: true }]);
const NOCAP = JSON.stringify([{ number: 8, reason: 'jiný důvod' }]);

test('planContinue: dry-run → nic; bez progress → nic (i při cap)', () => {
  assert.equal(planContinue({ deferred: CAP, batchResult: 'success', dry: true, progress: true }).dispatch, false);
  assert.equal(planContinue({ deferred: CAP, batchResult: 'failure', dry: false, progress: false }).dispatch, false);
  assert.equal(planContinue({}).dispatch, false);
});

test('planContinue: progress + cap → dispatch; progress + batch failure → dispatch; progress bez cap a dávka success → nic', () => {
  assert.equal(planContinue({ deferred: CAP, batchResult: 'success', progress: true }).dispatch, true);
  assert.equal(planContinue({ deferred: JSON.parse(CAP), batchResult: 'skipped', progress: true }).dispatch, true, 'pole i JSON řetězec');
  assert.equal(planContinue({ deferred: NOCAP, batchResult: 'failure', progress: true }).dispatch, true);
  assert.equal(planContinue({ deferred: NOCAP, batchResult: 'success', progress: true }).dispatch, false);
  assert.equal(planContinue({ deferred: 'nesmysl', batchResult: 'success', progress: true }).dispatch, false);
});

const fakeGh = ({ run = { created_at: '2026-11-16T10:00:00Z' }, commits = [], fail = false, status = 204 } = {}) => {
  const calls = [];
  return {
    calls,
    call: async (method, path) => {
      calls.push([method, path]);
      if (fail) throw new Error('403');
      return path.startsWith('/actions/runs/') ? run : commits;
    },
    raw: async (method, path, body) => { calls.push([method, path, body]); if (fail) throw new Error('boom'); return { status, data: null }; },
  };
};

test('progressSince: commit (#N) z plánu od začátku běhu = true; cizí číslo / jiný předmět / chyba čtení = false', async () => {
  const c = (msg) => ({ commit: { message: msg } });
  assert.equal(await progressSince(fakeGh({ commits: [c('Něco (#12)\n\ntělo')] }), '99', [11, 12], BRANCH), true);
  assert.equal(await progressSince(fakeGh({ commits: [c('Něco (#13)')] }), '99', [11, 12]), false);
  assert.equal(await progressSince(fakeGh({ commits: [c('Odkaz na (#12) uprostřed věty')] }), '99', [12]), false);
  assert.equal(await progressSince(fakeGh({ commits: [] }), '99', [12], BRANCH), false);
  assert.equal(await progressSince(fakeGh({ fail: true }), '99', [12], BRANCH), false);
  assert.equal(await progressSince(fakeGh({ commits: [c('X (#12)')] }), '', [12]), false, 'bez ID běhu');
  const gh = fakeGh({ commits: [c('X (#12)')] });
  await progressSince(gh, '99', [12], BRANCH);
  assert.match(gh.calls[1][1], /^\/commits\?sha=main&since=2026-11-16T10%3A00%3A00Z/);
});

test('dispatchContinue: captain workflow, ref = default branch, source=timer, dry_run=false; chyba = varování, ne výjimka', async () => {
  const gh = fakeGh();
  assert.deepEqual(await dispatchContinue(gh, { workflow: 'ship-captain.yml', ref: BRANCH }), { ok: true });
  assert.deepEqual(gh.calls[0], ['POST', '/actions/workflows/ship-captain.yml/dispatches', { ref: BRANCH, inputs: { source: 'timer', dry_run: 'false' } }]);
  assert.equal(gh.calls.length, 1, 'jediný dispatch');
  assert.match((await dispatchContinue(fakeGh({ status: 422 }), { workflow: 'ship-captain.yml', ref: BRANCH })).warning, /HTTP 422/);
  assert.match((await dispatchContinue(fakeGh({ fail: true }), { workflow: 'ship-captain.yml', ref: BRANCH })).warning, /boom/);
});

test('AFTER_MERGE_WORKFLOWS je přesně docs-regenerate, master-health (pevný seznam, žádný deploy)', () => {
  // Port: the default list is the single template workflow; a project lists its own in `names.afterMergeWorkflows` (names.test.mjs).
  assert.deepEqual(AFTER_MERGE_WORKFLOWS, ['teamwain-master-health.yml']);
  assert.deepEqual(planAM({ results: [merged(1)] }).workflows, AFTER_MERGE_WORKFLOWS);
});

test('CLI: dispatch na výchozí větev z kontextu, pokračování kapitána přes names.captainWorkflow; nečitelný kontext = nic se nespouští, exit 0', async () => {
  const routes = [
    ['POST', /^\/actions\/workflows\/[\w.-]+\/dispatches$/, { status: 204, data: null }],
    ['GET', /^\/actions\/runs\/9$/, { created_at: '2026-11-16T10:00:00Z' }],
    ['GET', /^\/commits$/, [{ commit: { message: 'Něco (#5)' } }]],
  ];
  const env = { RESULTS: JSON.stringify([merged(5)]), BATCH_RESULT: 'skipped', PLAN_ORDER: '[5]', DEFERRED: JSON.stringify([{ number: 7, cap: true }]) };
  const r = await runCli(main, { argv: ['--github-output'], env, routes });
  assert.equal(r.code, 0);
  assert.deepEqual(r.dispatches.map((c) => c.path), ['/actions/workflows/teamwain-master-health.yml/dispatches', '/actions/workflows/teamwain-captain.yml/dispatches']);
  assert.ok(r.dispatches.every((c) => c.body.ref === 'main'));
  assert.deepEqual(JSON.parse(r.out.dispatched), ['teamwain-master-health.yml']);
  const bad = await runCli(main, { env: { RESULTS: JSON.stringify([merged(5)]) }, routes, deps: { readRef: async () => { throw new Error('404'); } } });
  assert.equal(bad.code, 0);
  assert.equal(bad.dispatches.length, 0, 'nečitelný kontext = nic se nespouští');
  const blocked = await runCli(main, { env: { RESULTS: JSON.stringify([merged(5)]) }, routes, edit: { 'teamwain.config.json': (c) => { c.project = { ...c.project, timezone: 'Europe/Prague' }; } }, checkoutToo: false });
  assert.equal(blocked.code, 0);
  assert.equal(blocked.dispatches.length, 0, 'mergeBlocked = nic se nespouští');
});
