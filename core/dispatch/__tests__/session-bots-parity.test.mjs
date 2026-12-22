// T5a2 (issue #162): parity. The SAME scenario (a draft PR with `Refs #1` and a finished REPORT) produced by claude-routines, codex, agent-cli and Copilot gives the same
// work through the REAL tick (runTick) and the same ledger, the REPORT included. Only the place of the REPORT differs: a comment of an actor / of github-actions[bot] / the body of the Copilot PR.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { opusPaths } from '#core/dispatch/dispatch-model.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const NOW = new Date('2026-12-10T10:00:00Z');
const SHA = 'a'.repeat(40);
const REPORT = '## REPORT pro Chat\nhotovo';
const pr = (over) => ({ number: 10, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-12-10T08:30:00Z', comments: [], files: ['src/a.ts'], risk: 'A', statuses: [], ...over });
const scenarios = {
  'claude-routines': { bots: [], pr: pr({ user: OWNER, comments: [{ id: 1, user: { login: OWNER }, body: REPORT, created_at: '2026-12-10T09:00:00Z' }] }) },
  codex: { bots: ['github-actions[bot]'], pr: pr({ user: 'github-actions[bot]', comments: [{ id: 1, user: { login: 'github-actions[bot]' }, body: REPORT, created_at: '2026-12-10T09:00:00Z' }] }) },
  'agent-cli': { bots: ['github-actions[bot]'], pr: pr({ user: 'github-actions[bot]', comments: [{ id: 1, user: { login: 'github-actions[bot]' }, body: REPORT, created_at: '2026-12-10T09:00:00Z' }] }) },
  copilot: { bots: ['copilot-swe-agent[bot]'], pr: pr({ user: 'copilot-swe-agent[bot]', body: `Refs #1\n\n${REPORT}`, updated_at: '2026-12-10T09:00:00Z' }) },
};
const snap = (p) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() }, prs: [p] });
const tick = (s) => runTick({
  snap: snap(s.pr), entries: [], cfg, wq, mode: 'live', now: NOW, paths: opusPaths(cfg, wq), releaseLabels, train: trainConfig(), repair, actors: ACTORS, sessionBots: s.bots,
  readSecret: () => ({ ok: true, tokenMtime: 1 }), fire: async () => ({ ok: true, status: 200 }),
});
// the cue of the key (comment id / body hash) is where the sources legitimately differ; everything else must be equal
const neutral = (e) => ({ druh: e.druh, target: e.target, routine: e.routine, key: String(e.key).split(':').slice(0, 3).join(':'), result: e.result ?? e.status });

describe('parity claude × codex × agent-cli × copilot: the REPORT is counted, same ledger', () => {
  test('every provider starts the same review of PR 10', async () => {
    const out = {};
    for (const [name, s] of Object.entries(scenarios)) out[name] = (await tick(s)).entries.map(neutral);
    assert.ok(out['claude-routines'].length > 0, 'the control scenario must start something');
    assert.ok(out['claude-routines'].some((e) => e.druh === 'recenzent' && e.target === 10));
    for (const name of ['codex', 'agent-cli', 'copilot']) assert.deepEqual(out[name], out['claude-routines'], name);
  });
  test('without sessionBots the REPORT of a bot is not counted: nothing starts (fail closed)', async () => {
    for (const name of ['codex', 'agent-cli', 'copilot']) assert.deepEqual((await tick({ ...scenarios[name], bots: [] })).entries, [], name);
  });
  test('a bot that is not listed does not count; the Copilot body counts only for the PR author', async () => {
    assert.deepEqual((await tick({ ...scenarios.codex, bots: ['copilot-swe-agent[bot]'] })).entries, []);
    assert.deepEqual((await tick({ ...scenarios.copilot, pr: { ...scenarios.copilot.pr, user: 'someone-else[bot]' } })).entries, []);
  });
});
