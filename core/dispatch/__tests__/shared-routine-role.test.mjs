// T28b: the beginner profile needs ONE Routine. A shared Routine is told which role a run is: the first line of the run text is `role: <kind>`.
// Offline: the REAL sessions adapter over a fake fetch, reached through `fireVia` and a real `runTick`; all ids and tokens are synthetic (assembled at run time).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSessionsClaudeRoutines } from '#adapters/sessions-claude-routines/index.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { mergeRoutinesOptions, rolesOf, sharedKindOf, sharedRolesOf } from '#core/setup/routines.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { opusPaths } from '../dispatch-model.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const starter = () => JSON.parse(readFileSync(join(TEMPLATES_DIR, 'starter', 'dispatch.json'), 'utf8'));
const SYNTH_TOKEN = ['sk', 'ant', 'oat01', 'SYNTHETICtokenONE'].join('-');
const SYNTH_ID = ['trig', 'SYNTHETIConeRoutine'].join('_');
const SYNTH_ID2 = ['trig', 'SYNTHETICownRoutine'].join('_');
const SYNTH_TOKEN2 = ['sk', 'ant', 'oat01', 'SYNTHETICtokenTWO'].join('-');
const NOW = new Date('2026-12-16T10:00:00Z');
const SHA = 'a'.repeat(40);

test('starter dispatch: the beginner has ONE Routine; review and idea roles share it, each with its own kind', () => {
  const data = starter();
  assert.deepEqual(rolesOf(data), ['implementator-sonnet']);
  assert.deepEqual(sharedRolesOf(data), { 'recenzent-a': 'implementator-sonnet', 'zadavatel-sonnet': 'implementator-sonnet' });
  assert.equal(sharedKindOf(data, 'implementator-sonnet'), 'implementator', 'the owner says its own kind too');
  assert.equal(sharedKindOf(data, 'recenzent-a'), 'recenzent');
  assert.equal(sharedKindOf(data, 'zadavatel-sonnet'), 'zadavatel');
  assert.equal(sharedKindOf(data, 'opravar-sonnet'), null, 'a role outside the share keeps the plain payload');
  assert.equal(sharedKindOf(data, 'nope'), null);
  // the three roles read ONE pair of variables (one id, one token)
  const o = mergeRoutinesOptions(undefined, rolesOf(data), sharedRolesOf(data));
  assert.equal(new Set(Object.values(o.routines)).size, 1);
  assert.equal(new Set(Object.values(o.tokenEnvByRole)).size, 1);
});

test('the advanced profile is unchanged: a Routine per role means no role line', () => {
  const advanced = { routines: { 'implementator-sonnet': { druh: 'implementator' }, 'recenzent-a': { druh: 'recenzent', riziko: 'A' } } };
  assert.equal(sharedKindOf(advanced, 'implementator-sonnet'), null);
  assert.equal(sharedKindOf(advanced, 'recenzent-a'), null);
  assert.equal(sharedKindOf(null, 'x'), null);
  // a broken share (owner switched off) is no share: the sharer keeps its own Routine and the old payload
  const broken = { routines: { o: { druh: 'implementator', enabled: false }, r: { druh: 'recenzent', sharesWith: 'o' } } };
  assert.equal(sharedKindOf(broken, 'r'), null);
});

test('adapter: the role is the first line of the text, only for a valid role; nothing is sent for a bad one', async () => {
  const bodies = [];
  const fetchImpl = async (u, i) => { bodies.push(i.body); return { status: 200, json: async () => ({ claude_code_session_id: 's1' }), headers: new Map() }; };
  const env = { ONE_ID: SYNTH_ID, ONE_TOKEN: SYNTH_TOKEN };
  const config = { adapterOptions: { 'sessions-claude-routines': { routines: { 'recenzent-a': 'ONE_ID' }, tokenEnvByRole: { 'recenzent-a': 'ONE_TOKEN' } } } };
  const a = createSessionsClaudeRoutines({ config, env, fetchImpl });
  assert.equal((await a.fire({ routine: 'recenzent-a', payload: '#9' }, { role: 'recenzent' })).fired, true);
  assert.equal((await a.fire({ routine: 'recenzent-a', payload: '#9' })).fired, true);
  assert.deepEqual(bodies.map((b) => JSON.parse(b).text), ['role: recenzent\n#9', '#9'], 'no role = exactly the old text');
  for (const role of ['Recenzent', 'a b', 'x\n#1', '']) assert.equal((await a.fire({ routine: 'recenzent-a', payload: '#9' }, { role })).fired, false, JSON.stringify(role));
  assert.equal(bodies.length, 2, 'a refused role starts nothing');
});

test('fireVia: `role` reaches the adapter only when given; the old call shapes are unchanged', async () => {
  const seen = [];
  const sessions = { fire: async (...args) => { seen.push(args); return { fired: true, http: 200, outcome: 'ceka' }; } };
  await fireVia(sessions, 'r', 7);
  await fireVia(sessions, 'r', 7, { secretEnv: 'ACC' });
  await fireVia(sessions, 'r', 7, { role: 'recenzent' });
  await fireVia(sessions, 'r', 7, { role: 'recenzent', secretEnv: 'ACC' });
  assert.deepEqual(seen, [
    [{ routine: 'r', payload: '#7' }],
    [{ routine: 'r', payload: '#7' }, { secretEnv: 'ACC' }],
    [{ routine: 'r', payload: '#7' }, { role: 'recenzent' }],
    [{ routine: 'r', payload: '#7' }, { secretEnv: 'ACC', role: 'recenzent' }],
  ]);
});

// ---- the tick: review and implementation through the SAME Routine, at the same time ----
const sharedCfg = () => { const c = { ...loadDispatch(), revize: undefined, repo: REPO }; c.routines = { ...c.routines, 'recenzent-a': { ...c.routines['recenzent-a'], sharesWith: 'implementator-sonnet' } }; return c; };
const snap = () => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: [{ number: 10, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-12-16T08:30:00Z', comments: [{ user: { login: OWNER }, body: '## REPORT pro Chat\n…', created_at: '2026-12-16T09:00:00Z' }], files: ['src/a.ts'], risk: 'A', statuses: [] }],
});
const tick = async (cfg, entries = []) => {
  const calls = [];
  const fetchImpl = async (u, i) => { calls.push({ u, text: JSON.parse(i.body).text, auth: i.headers.Authorization }); return { status: 200, json: async () => ({ claude_code_session_id: `s${calls.length}` }), headers: new Map() }; };
  const config = { adapterOptions: { 'sessions-claude-routines': mergeRoutinesOptions(undefined, rolesOf(cfg), sharedRolesOf(cfg)) } };
  const env = { ROUTINE_IMPLEMENTATOR_SONNET_ID: SYNTH_ID, ROUTINE_IMPLEMENTATOR_SONNET_TOKEN: SYNTH_TOKEN, ROUTINE_RECENZENT_A_ID: SYNTH_ID2, ROUTINE_RECENZENT_A_TOKEN: SYNTH_TOKEN2 };
  const sessions = createSessionsClaudeRoutines({ config, env, fetchImpl, clock: () => NOW.getTime() });
  const t = await runTick({ snap: snap(), entries, cfg, wq, mode: 'live', now: NOW, paths: opusPaths(cfg, wq), releaseLabels, train: trainConfig(), repair, actors: ACTORS, readSecret: () => ({ ok: true, tokenMtime: 1 }), fire: (r, _s, n, extra) => fireVia(sessions, r, n, extra) });
  return { t, calls };
};

test('tick: the review of a PR goes through the ONE Routine (the owner\'s id and token) with `role: recenzent` on the first line', async () => {
  const { t, calls } = await tick(sharedCfg());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, 'role: recenzent\n#10');
  assert.ok(calls[0].u.includes(SYNTH_ID), 'the id of the implementer\'s Routine');
  assert.equal(calls[0].auth, `Bearer ${SYNTH_TOKEN}`);
  assert.equal(t.entries.at(-1).routine, 'recenzent-a', 'the ledger still names the role');
  assert.equal(JSON.stringify(t.entries).includes(SYNTH_TOKEN), false);
});

test('tick: without the share the text is the old `#N` (mutation: dropping the share drops the role line)', async () => {
  const cfg = sharedCfg();
  delete cfg.routines['recenzent-a'].sharesWith;
  const { calls } = await tick({ ...cfg });
  assert.deepEqual(calls.map((c) => c.text), ['#10'], 'the role has its own Routine: the plain payload, its own id');
  assert.ok(calls[0].u.includes(SYNTH_ID2));
});

test('concurrency: a review run and an implementation run of the same Routine are two independent runs (no lock on the Routine)', async () => {
  // an implementation run of the shared Routine is in flight (ledger `ceka`); the review of another target still starts, with its own key and its own role
  const busy = [{ ts: '2026-12-16T09:55:00Z', mode: 'live', routine: 'implementator-sonnet', druh: 'implementator', target: 1, key: 'implementator:#1', vysledek: 'ceka', http: 200 }];
  const { calls } = await tick(sharedCfg(), busy);
  assert.deepEqual(calls.map((c) => c.text), ['role: recenzent\n#10']);
});
