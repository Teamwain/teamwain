// T59e (#590, gap G7): `dispatch.roles.reviewerB.account` pins the Recenzent B to one account (a builder on an adapter without the reviewer code, e.g. Copilot, still gets risk B reviews).
// Without the setting nothing changes (backward compatibility).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../dispatcher-tick.mjs';
import { validateDispatch } from '../dispatch-model.mjs';
import { accountsForWork, rolesProblem } from '../accounts.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const NOW = new Date('2026-11-06T18:00:00Z');
const H = 'c'.repeat(40);
const COPILOT = { id: 'copilot', adapter: 'github-copilot', secretEnv: 'COPILOT_ASSIGN_TOKEN' };
const CLAUDE = { id: 'claude-api', adapter: 'claude-routines', secretEnv: 'CLAUDE_TEAM_TOKEN' };
const base = loadDispatch();
const cfgWith = (extra) => ({ ...base, repo: REPO, ...extra });
const ROLES = { reviewerB: { account: 'claude-api' } };

const snapOf = (risk) => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: [{ number: 11, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, risk, statuses: [], files: ['src/x.ts'],
    comments: [
      { id: 1, user: { login: OWNER }, body: '## REPORT pro Chat — Issue #1\n…', created_at: '2026-11-06T17:00:00Z' },
      { id: 2, user: { login: OWNER }, body: `## RECENZE — OK (Chat, riziko B)\n\n<!-- chat-ok:${H} -->`, created_at: '2026-11-06T17:10:00Z', updated_at: '2026-11-06T17:10:00Z' },
    ], issueReports: [], acceptShas: [H], headDate: '2026-11-06T16:00:00Z' }],
});

async function run({ risk, cfg, mode = 'live' }) {
  const calls = [];
  const fire = async (routine, sec, n, extra) => { calls.push({ routine, n, account: extra?.account?.id }); return { http: 200, vysledek: 'ceka', sessionId: 's1' }; };
  const r = await runTick({ snap: snapOf(risk), entries: [], cfg, wq, mode, now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: 'en' });
  return { ...r, calls };
}

describe('validation of dispatch.roles', () => {
  test('absent roles and a valid reviewerB pass', () => {
    assert.equal(rolesProblem(undefined, undefined), null);
    assert.equal(rolesProblem(ROLES, [COPILOT, CLAUDE]), null);
    assert.doesNotThrow(() => validateDispatch(cfgWith({ accounts: [COPILOT, CLAUDE], roles: ROLES })));
  });
  test('unknown role, bad shape, unknown key and an account that does not exist are refused', () => {
    assert.match(rolesProblem({ builder: { account: 'claude-api' } }, [CLAUDE]), /not a known role/);
    assert.match(rolesProblem([], [CLAUDE]), /must be an object/);
    assert.match(rolesProblem({ reviewerB: 'claude-api' }, [CLAUDE]), /must be an object/);
    assert.match(rolesProblem({ reviewerB: { account: 'claude-api', token: 'x' } }, [CLAUDE]), /unknown key/);
    assert.match(rolesProblem({ reviewerB: {} }, [CLAUDE]), /account must be the id/);
    assert.match(rolesProblem(ROLES, [COPILOT]), /not an id in dispatch\.accounts/);
    assert.match(rolesProblem(ROLES, undefined), /not an id in dispatch\.accounts/);
    assert.throws(() => validateDispatch(cfgWith({ accounts: [COPILOT], roles: ROLES })), /dispatch\.roles\.reviewerB\.account/);
  });
});

describe('accountsForWork', () => {
  const cfg = cfgWith({ accounts: [COPILOT, CLAUDE], roles: ROLES });
  test('the Recenzent B is pinned, everything else keeps the configured order', () => {
    assert.deepEqual(accountsForWork(cfg, { druh: 'recenzent', risk: 'B' }).map((a) => a.id), ['claude-api']);
    assert.deepEqual(accountsForWork(cfg, { druh: 'recenzent', risk: 'A' }).map((a) => a.id), ['copilot', 'claude-api']);
    assert.deepEqual(accountsForWork(cfg, { druh: 'implementator' }).map((a) => a.id), ['copilot', 'claude-api']);
  });
  test('no roles = today (all accounts, also for the Recenzent B); no accounts = none', () => {
    assert.deepEqual(accountsForWork(cfgWith({ accounts: [COPILOT, CLAUDE] }), { druh: 'recenzent', risk: 'B' }).map((a) => a.id), ['copilot', 'claude-api']);
    assert.deepEqual(accountsForWork(cfgWith({}), { druh: 'recenzent', risk: 'B' }), []);
  });
});

describe('runTick: the Recenzent B starts on the account of roles.reviewerB', () => {
  test('live: pinned account even though the builder account comes first', async () => {
    const r = await run({ risk: 'B', cfg: cfgWith({ accounts: [COPILOT, CLAUDE], roles: ROLES }) });
    assert.equal(r.calls.length, 1);
    assert.match(r.calls[0].routine, /^recenzent-b/);
    assert.equal(r.calls[0].account, 'claude-api');
    assert.equal(r.entries.at(-1).ucet, 'claude-api');
  });
  test('shadow: the ledger row carries the pinned account', async () => {
    const r = await run({ risk: 'B', mode: 'shadow', cfg: cfgWith({ accounts: [COPILOT, CLAUDE], roles: ROLES }) });
    assert.equal(r.entries.at(-1).ucet, 'claude-api');
  });
  test('backward compatible: without roles the first account is used as before', async () => {
    const r = await run({ risk: 'B', cfg: cfgWith({ accounts: [COPILOT, CLAUDE] }) });
    assert.equal(r.calls[0].account, 'copilot');
  });
  test('risk A review is not pinned', async () => {
    const r = await run({ risk: 'A', cfg: cfgWith({ accounts: [COPILOT, CLAUDE], roles: ROLES }) });
    assert.equal(r.calls[0].account, 'copilot');
  });
});
