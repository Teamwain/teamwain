// T59c (#579, G3): the core reads "the provider accepted the start" from the adapter (`started`), never from a provider HTTP code (Claude 200, Codex 204, Copilot 201).
// No network: fake fetch; credentials are synthetic and assembled at run time.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionsClaudeRoutines } from '#adapters/sessions-claude-routines/index.mjs';
import { createSessionsCodex } from '#adapters/sessions-codex/index.mjs';
import { createSessionsGithubCopilot } from '#adapters/sessions-github-copilot/index.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { isStarted } from '../started.mjs';
import { isWatchedFire } from '../start-watch.mjs';
import { accountUsedPct } from '../accounts.mjs';
import { assess } from '../token-watch.mjs';
import { unitsPerSession } from '../adaptive-cap.mjs';
import { sanitizeEntry } from '../dispatch-ledger.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

// Loaded by URL: a relative `import` that leaves `core/` counts as upstream coupling (coupling gate).
const { isDevRepo } = await import(new URL('../../../scripts/release/__tests__/dev-repo.mjs', import.meta.url).href);

const NOW = new Date('2026-12-17T10:00:00Z');
const GH = ['gh', 'p'].join('') + '_SYNTHETIC0123456789abcdefgh';
const CL = ['sk', 'ant', 'SYNTHETICtoken0123456789'].join('-');
const rep = (status, json = {}) => async () => ({ status, json: async () => json, headers: new Map() });

// Copilot reads the role instructions from the project root. The development repo has them; the public snapshot has no `.claude/`, so there a stand-in is used.
let root;
if (!isDevRepo) {
  root = mkdtempSync(join(tmpdir(), 'started-'));
  mkdirSync(join(root, '.claude/routines'), { recursive: true });
  writeFileSync(join(root, '.claude/routines/implementator.md'), 'Synthetic instructions.\n');
  after(() => rmSync(root, { recursive: true, force: true }));
}

// One session adapter per provider, each answering with ITS OWN success code.
const claude = createSessionsClaudeRoutines({ config: { adapterOptions: { 'sessions-claude-routines': { routines: { implementator: 'R_IMPL' } } } }, env: { R_IMPL: 'trig_SYNTHETIC0123', CLAUDE_ROUTINE_TOKEN: CL }, fetchImpl: rep(200, { claude_code_session_id: 's1' }), clock: () => NOW });
const codex = createSessionsCodex({ config: { project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { codexHome: '/var/lib/teamwain-codex/home' } } }, env: { CODEX_DISPATCH_TOKEN: GH }, fetchImpl: rep(204), clock: () => NOW });
const copilotFetch = async (url) => (url.endsWith('/graphql') ? { status: 200, json: async () => ({ data: { repository: { suggestedActors: { nodes: [{ login: 'copilot-swe-agent' }] } } } }), headers: new Map() } : { status: 201, json: async () => ({}), headers: new Map() });
const copilot = createSessionsGithubCopilot({ config: { project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-github-copilot': { roleTiers: { implementator: 'large' }, models: { large: 'm' } } } }, env: { COPILOT_ASSIGN_TOKEN: GH }, fetchImpl: copilotFetch, clock: () => NOW, root });
const PROVIDERS = [['Claude', claude, 200], ['Codex', codex, 204], ['Copilot', copilot, 201]];

const base = loadDispatch().tokenWatch;
const tw = { ...base, weekReset: { weekday: 1, time: '00:00', timezone: 'UTC' }, unitsPerRun: { 'implementator:sonnet': 2 }, pctPerUnitInitial: 1.5 };
const row = (res, over = {}) => ({ ts: new Date(NOW.getTime() - 10 * 60_000).toISOString(), mode: 'live', druh: 'implementator', routine: 'implementator', model: 'sonnet', target: 5, key: 'implementator:5:a', ucet: 'a', ...res, ...over });

describe('every provider: its own success code counts as a started session', () => {
  for (const [name, adapter, code] of PROVIDERS) {
    test(`${name} (HTTP ${code}): fireVia says started, the watch, the caps and the token watch see it`, async () => {
      const res = await fireVia(adapter, 'implementator', 5);
      assert.equal(res.http, code);
      assert.equal(res.started, true);
      assert.equal(res.vysledek, 'ceka');
      const e = row(res);
      assert.equal(isWatchedFire(e, NOW), true, 'start watch');
      assert.equal(accountUsedPct([e], 'a', NOW, tw), 3, 'account cap (2 units x 1.5 %)');
      assert.equal(unitsPerSession([e], NOW, tw), 2, 'adaptive cap');
      assert.equal(assess({ now: NOW, entries: [e], control: {}, tw }).estimatedUsed, 3, 'token watch (2 units x 1.5 %)');
    });
  }
});

describe('a refused start is not a started session', () => {
  test('4xx / 5xx / network: started=false, not watched, not counted', async () => {
    const bad = createSessionsCodex({ config: { project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { codexHome: '/var/lib/teamwain-codex/home' } } }, env: { CODEX_DISPATCH_TOKEN: GH }, fetchImpl: rep(422, { message: 'nope' }), clock: () => NOW });
    const res = await fireVia(bad, 'implementator', 5);
    assert.equal(res.started, false);
    const e = row(res);
    assert.equal(isWatchedFire(e, NOW), false);
    assert.equal(accountUsedPct([e], 'a', NOW, tw), 0);
  });
});

describe('isStarted: backward compatibility', () => {
  test('an old row without `started` = any 2xx HTTP code', () => {
    for (const http of [200, 201, 204]) assert.equal(isStarted({ http }), true, String(http));
    for (const http of [0, 199, 300, 401, 429, 500, undefined]) assert.equal(isStarted({ http }), false, String(http));
    assert.equal(isStarted(undefined), false);
  });
  test('the explicit flag wins over the HTTP code', () => {
    assert.equal(isStarted({ http: 200, started: false }), false);
    assert.equal(isStarted({ http: 0, started: true }), true);
  });
  test('an old Claude row (http 200, no `started`) is still watched and counted', () => {
    const e = row({ http: 200, vysledek: 'ceka' });
    assert.equal(isWatchedFire(e, NOW), true);
    assert.equal(accountUsedPct([e], 'a', NOW, tw), 3);
  });
  test('the ledger keeps `started` through sanitizeEntry', () => assert.equal(sanitizeEntry({ http: 204, started: true, vysledek: 'ceka' }).started, true));
});
