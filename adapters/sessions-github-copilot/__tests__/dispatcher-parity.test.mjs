// T5a: the Dispatcher must not distinguish the provider. The same scenario through the REAL tick with claude-routines, codex and github-copilot gives the same ledger (provider fields aside).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionsClaudeRoutines } from '#adapters/sessions-claude-routines/index.mjs';
import { createSessionsCodex } from '#adapters/sessions-codex/index.mjs';
import { createSessionsGithubCopilot } from '../index.mjs';
import { opusPaths } from '#core/dispatch/dispatch-model.mjs';
import { keyBlocked, routineBlocked } from '#core/dispatch/dispatch-ledger.mjs';
import { fireVia } from '#core/dispatch/dispatcher-io.mjs';
import { runTick } from '#core/dispatch/dispatcher-tick.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from '#core/dispatch/__tests__/work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const NOW = new Date('2026-12-10T10:00:00Z');
const SHA = 'a'.repeat(40);
const CL_TOKEN = ['sk', 'ant', 'oat01', 'SYNTHETICtokenFORtests'].join('-');
const GH_TOKEN = ['gh', 'p'].join('') + '_SYNTHETIC0123456789abcdefgh';
const root = mkdtempSync(join(tmpdir(), 'copilot-parity-'));
mkdirSync(join(root, '.claude', 'routines'), { recursive: true });
writeFileSync(join(root, '.claude', 'routines', 'recenzent-a.md'), '# Recenzent A\n');
const snap = () => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: [{ number: 10, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-12-10T08:30:00Z', comments: [{ user: { login: OWNER }, body: '## REPORT pro Chat\n…', created_at: '2026-12-10T09:00:00Z' }], files: ['src/a.ts'], risk: 'A', statuses: [] }],
});
const sessionsOf = {
  claude: (f) => createSessionsClaudeRoutines({ config: { adapterOptions: { 'sessions-claude-routines': { routines: { 'recenzent-a': 'ROUTINE_A' } } } }, env: { ROUTINE_A: 'trig_SYNTHETICrecA', CLAUDE_ROUTINE_TOKEN: CL_TOKEN }, fetchImpl: f, clock: () => NOW.getTime() }),
  codex: (f) => createSessionsCodex({ config: { project: { repo: REPO, defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { codexHome: '/var/lib/x/home' } } }, env: { CODEX_DISPATCH_TOKEN: GH_TOKEN }, fetchImpl: f, clock: () => NOW.getTime() }),
  copilot: (f) => createSessionsGithubCopilot({ config: { project: { repo: REPO, defaultBranch: 'main' }, adapterOptions: {} }, env: { COPILOT_ASSIGN_TOKEN: GH_TOKEN }, fetchImpl: f, clock: () => NOW.getTime(), root }),
};
const tick = (provider, fetchImpl, entries = []) => runTick({ snap: snap(), entries, cfg, wq, mode: 'live', now: NOW, paths: opusPaths(cfg, wq), releaseLabels, train: trainConfig(), repair, actors: ACTORS, readSecret: () => ({ ok: true, tokenMtime: 1 }), fire: (routine, sec, n, extra) => fireVia(sessionsOf[provider](fetchImpl), routine, n, extra) });
const neutral = (e) => { const { http, sessionId, sessionUrl, ...rest } = e; return rest; };
const answer = (status, extra = {}) => ({ status, json: extra.json ?? {}, headers: extra.headers ?? {} });
const answers = {
  claude: { ok: answer(200, { json: { claude_code_session_id: 's', claude_code_session_url: 'https://x/s' } }), ok429: answer(429, { headers: { 'retry-after': '600' } }), err500: answer(500) },
  codex: { ok: answer(204), ok429: answer(429, { headers: { 'retry-after': '600' } }), err500: answer(500) },
  copilot: { ok: answer(201), ok429: answer(429, { headers: { 'retry-after': '600' } }), err500: answer(500) },
};
/** GraphQL (Copilot enabled check) answers "enabled"; everything else the scenario answer. */
const fake = (a) => async (url) => (String(url).endsWith('/graphql')
  ? { status: 200, json: async () => ({ data: { repository: { suggestedActors: { nodes: [{ login: 'copilot-swe-agent' }] } } } }), headers: new Map() }
  : { status: a.status, json: async () => a.json, headers: new Map(Object.entries(a.headers)) });

for (const scenario of ['ok', 'ok429', 'err500']) {
  test(`scenario ${scenario}: claude-routines, codex and github-copilot give the same ledger (provider fields aside)`, async () => {
    const c = await tick('claude', fake(answers.claude[scenario]));
    const x = await tick('codex', fake(answers.codex[scenario]));
    const p = await tick('copilot', fake(answers.copilot[scenario]));
    assert.ok(c.entries.length > 0, 'the scenario must start something');
    assert.deepEqual(p.entries.map(neutral), c.entries.map(neutral));
    assert.deepEqual(p.entries.map(neutral), x.entries.map(neutral));
    assert.equal(JSON.stringify(p.entries).includes('SYNTHETIC'), false, 'the ledger never carries a credential');
    if (scenario === 'ok429') assert.match(routineBlocked(p.entries, 'recenzent-a', { now: NOW, tokenMtime: 1 }), /429/);
    if (scenario === 'err500') assert.match(keyBlocked(p.entries, p.entries.at(-1).key, { now: NOW, cooldownMin: 30, mode: 'live' }), /cooldown/);
  });
}
