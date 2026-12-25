// Ported from <upstream> scripts/ops/__tests__/dispatcher.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - group (f): 429 / 5xx of the Routine start through the loop (T2z-DOLADENI-PARITA-JMENA).
// Port change: the start is the REAL sessions adapter (adapters/sessions-claude-routines) over a fake fetch, reached through `fireVia` exactly as the loop does; the credentials are synthetic environment variables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionsClaudeRoutines } from '#adapters/sessions-claude-routines/index.mjs';
import { opusPaths } from '../dispatch-model.mjs';
import { keyBlocked, routineBlocked } from '../dispatch-ledger.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const NOW = new Date('2026-11-05T10:00:00Z');
const SHA = 'a'.repeat(40);
const SYNTH = ['sk', 'ant', 'oat01', 'SYNTHETICtokenFORtests'].join('-'); // assembled at run time: no key-shaped literal in the repo
const config = { adapterOptions: { 'sessions-claude-routines': { routines: { 'recenzent-a': 'TEST_ROUTINE_REC_A' } } } };
const env = { TEST_ROUTINE_REC_A: 'trig_SYNTHETICrecA', CLAUDE_ROUTINE_TOKEN: SYNTH };
const snap = () => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: [{ number: 10, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-05T08:30:00Z', comments: [{ user: { login: OWNER }, body: '## REPORT pro Chat\n…', created_at: '2026-11-05T09:00:00Z' }], files: ['src/a.ts'], risk: 'A', statuses: [] }],
});
const liveTick = (fetchImpl, entries = []) => {
  const sessions = createSessionsClaudeRoutines({ config, env, fetchImpl, clock: () => NOW.getTime() });
  return runTick({ snap: snap(), entries, cfg, wq, mode: 'live', now: NOW, paths: opusPaths(cfg, wq), releaseLabels, train: trainConfig(), repair, actors: ACTORS, readSecret: () => ({ ok: true, tokenMtime: 1 }), fire: (routine, sec, n, extra) => fireVia(sessions, routine, n, extra) });
};

test('(f) 429 → žádné opakování a Routine do Retry-After stojí; 5xx → nezname + cooldown', async () => {
  let calls = 0;
  const f429 = async () => { calls += 1; return { status: 429, json: async () => ({}), headers: new Map([['retry-after', '600']]) }; };
  const t = await liveTick(f429);
  assert.equal(calls, 1, 'no retry in the same tick');
  assert.match(routineBlocked(t.entries, 'recenzent-a', { now: NOW, tokenMtime: 1 }), /429/);
  const f500 = async () => ({ status: 500, json: async () => ({}), headers: new Map() });
  const t5 = await liveTick(f500);
  assert.equal(t5.entries.at(-1).vysledek, 'nezname');
  assert.match(keyBlocked(t5.entries, t5.entries.at(-1).key, { now: NOW, cooldownMin: 30, mode: 'live' }), /cooldown/);
  assert.equal(JSON.stringify(t5.entries).includes(SYNTH), false, 'the ledger never carries the token');
});
