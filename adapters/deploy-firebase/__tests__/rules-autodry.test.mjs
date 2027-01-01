// DLUH-2B: zkouška pravidel po okně — driftWhat, decideRulesDry, rulesDryGuard, runRulesDry (node --test, bez sítě). Věty generuje driftLines (žádné opsané řetězce).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driftLines } from '../lib/rules-drift.mjs';
import { driftWhat, decideRulesDry, rulesDryGuard, runRulesDry, DEFAULT_RULES_WORKFLOW as RULES_WORKFLOW } from '../lib/rules-autodry.mjs';
import { driftAction } from '../lib/after-drift.mjs';

const diff = (added, removed) => ({ total: added + removed, added, removed, lines: [] });
const idx = (m = 0, l = 0, om = 0, ol = 0) => ({ onlyMaster: Array(m).fill('k'), onlyLive: Array(l).fill('k'), overridesOnlyMaster: Array(om).fill('k'), overridesOnlyLive: Array(ol).fill('k') });
const what = (o) => driftWhat(driftLines(o).join(' · '));

test('driftWhat: scénáře', () => {
  assert.equal(what({ rules: diff(3, 1) }), 'firestore-rules');
  assert.equal(what({ storage: diff(2, 0) }), 'storage-rules');
  assert.equal(what({ indexes: idx(2, 0) }), 'firestore-indexes');
  assert.equal(what({ indexes: idx(0, 3) }), '');
  assert.equal(what({ indexes: idx(0, 0, 1, 0) }), 'firestore-indexes');
  assert.equal(what({ rules: diff(1, 0), indexes: idx(1, 0) }), 'all');
  assert.equal(what({ rules: { error: 'HTTP 403' } }), '');
  assert.equal(what({ rules: diff(1, 0), indexes: { error: 'x' } }), '');
  assert.equal(driftWhat('něco neznámého'), '');
  assert.equal(driftWhat(''), '');
  assert.equal(driftWhat(undefined), '');
});

const base = { origin: 'window', dryRun: false, onMaster: true, driftError: false, what: 'all' };
test('decideRulesDry: dispatch jen z okna, ostře, na masteru, bez chyby', () => {
  assert.equal(decideRulesDry(base).action, 'dispatch');
  for (const o of [{ origin: 'hotfix' }, { dryRun: true }, { onMaster: false }, { driftError: true }, { what: '' }]) assert.equal(decideRulesDry({ ...base, ...o }).action, 'skip', JSON.stringify(o));
  assert.equal(decideRulesDry({ ...base, driftError: undefined }).action, 'dispatch');
});

const NOW = Date.parse('2026-11-13T12:00:00Z');
const hAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
const botRun = (h) => ({ event: 'workflow_dispatch', head_sha: 'a'.repeat(40), created_at: hAgo(h), triggering_actor: { login: 'github-actions[bot]' } });
/** Falešný gh: aktivní běh podle `active` (status), seznam dispatchů `runs`, compare `files`; `fail` = chyba API na dané cestě. */
function fakeGh({ active = null, runs = [], files = [], fail = null } = {}) {
  const calls = [];
  return { calls, call: async (m, path) => {
    calls.push(path);
    if (fail && path.includes(fail)) throw new Error('HTTP 500');
    if (path.includes('/compare/')) return { files: files.map((filename) => ({ filename })) };
    const st = /status=(\w+)/.exec(path)?.[1];
    if (st) return { workflow_runs: st === active ? [{ id: 1, status: st }] : [] };
    return { workflow_runs: runs };
  } };
}
const guard = (o) => rulesDryGuard({ gh: fakeGh(o), sha: 'b'.repeat(40), now: NOW });

test('rulesDryGuard: scénáře', async () => {
  assert.equal((await guard({})).ok, true);
  for (const st of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) assert.equal((await guard({ active: st })).ok, false, st);
  assert.equal((await guard({ runs: [botRun(3)], files: ['app/x.ts'] })).ok, false);
  assert.match((await guard({ runs: [botRun(3)], files: ['app/x.ts'] })).reason, /už běžela/);
  assert.equal((await guard({ runs: [botRun(3)], files: ['firestore.rules'] })).ok, true);
  assert.equal((await guard({ runs: [botRun(3)], files: ['storage.rules'] })).ok, true);
  assert.equal((await guard({ runs: [botRun(25)], files: [] })).ok, true);
  const human = { ...botRun(3), triggering_actor: { login: 'someone' } };
  assert.equal((await guard({ runs: [human], files: [] })).ok, true);
  assert.equal((await guard({ fail: 'status=queued' })).ok, false);
  assert.equal((await guard({ fail: 'event=workflow_dispatch' })).ok, false);
  assert.equal((await guard({ runs: [botRun(3)], fail: '/compare/' })).ok, false);
});

test('runRulesDry: dispatch vždy s dry_run=true a pevným what; chyba API / dispatche = bez dispatche', async () => {
  const sent = [];
  const dispatch = async (gh, wf, inputs) => { sent.push([wf, inputs]); };
  const rulesDrift = driftLines({ rules: diff(2, 0) }).join(' · ');
  const args = { dispatch, sha: 'b'.repeat(40), now: NOW, origin: 'window', dryRun: false, onMaster: true, driftError: false, rulesDrift };
  const r = await runRulesDry({ gh: fakeGh(), ...args });
  assert.equal(r.dispatched, true);
  assert.deepEqual(sent, [[RULES_WORKFLOW, { what: 'firestore-rules', dry_run: 'true' }]]);
  assert.equal((await runRulesDry({ gh: fakeGh({ fail: 'status=queued' }), ...args })).dispatched, false);
  assert.equal((await runRulesDry({ gh: fakeGh(), ...args, dispatch: async () => { throw new Error('HTTP 422'); } })).dispatched, false);
  assert.equal(sent.length, 1);
  assert.equal((await runRulesDry({ gh: fakeGh(), ...args, rulesDrift: '' })).dispatched, false);
});

test('driftAction: při dispatchi nová věta, jinak dnešní text', () => {
  const rd = driftLines({ rules: diff(2, 0) }).join(' · ');
  assert.match(driftAction(rd, false, { dispatched: true, what: 'firestore-rules' }).actions[0], /spustil jsem zkoušku.*firestore-rules/);
  assert.match(driftAction(rd, false, { dispatched: false }).actions[0], /v Actions spusťte/);
  assert.match(driftAction(rd, false).actions[0], /v Actions spusťte/);
});
