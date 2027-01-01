// T76b (#721): `dispatch.roles.implementer` / `fixer` pin the Implementátor / Opravář to one account; no `roles` (or only reviewerB) = today's behaviour.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../dispatcher-tick.mjs';
import { ROLE_KEYS, accountsForWork, chooseAccount, pinnedRole, rolesProblem } from '../accounts.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const NOW = new Date('2026-11-06T18:00:00Z');
const H = 'c'.repeat(40);
const CLAUDE = { id: 'claude-api', adapter: 'claude-routines', secretEnv: 'CLAUDE_TEAM_TOKEN' };
const CLI = { id: 'agent-cli', adapter: 'agent-cli', secretEnv: 'AGENT_CLI_TOKEN', limits: { concurrent: 1 } };
const ACCOUNTS = [CLAUDE, CLI];
const ids = (l) => l.map((a) => a.id);
const DRUHY = [['implementator', null], ['opravar', null], ['recenzent', 'A'], ['recenzent', 'B'], ['chat', null], ['dorovnani', null]];
const cfgOf = (roles) => ({ accounts: ACCOUNTS, ...(roles ? { roles } : {}) });

describe('accountsForWork: role pins', () => {
  test('no roles / old { reviewerB } / reviewerB only: every work but Recenzent B keeps all accounts (table)', () => {
    for (const roles of [undefined, {}, { reviewerB: { account: 'agent-cli' } }]) {
      for (const [druh, risk] of DRUHY) {
        const pinned = roles?.reviewerB && druh === 'recenzent' && risk === 'B';
        assert.deepEqual(ids(accountsForWork(cfgOf(roles), { druh, risk })), pinned ? ['agent-cli'] : ['claude-api', 'agent-cli'], `${druh}/${risk}`);
      }
    }
  });
  test('implementer pinned: implementator gets only that account, a review never goes to it (T258), the others all', () => {
    const cfg = cfgOf({ implementer: { account: 'agent-cli' } });
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'implementator' })), ['agent-cli']);
    for (const [druh, risk] of DRUHY.filter(([d]) => d !== 'implementator')) assert.deepEqual(ids(accountsForWork(cfg, { druh, risk })), druh === 'recenzent' ? ['claude-api'] : ['claude-api', 'agent-cli'], druh);
  });
  test('fixer pinned: opravar gets only that account, implementator is untouched', () => {
    const cfg = cfgOf({ fixer: { account: 'agent-cli' } });
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'opravar' })), ['agent-cli']);
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'implementator' })), ['claude-api', 'agent-cli']);
  });
  test('the pins of implementer and fixer are independent', () => {
    const cfg = cfgOf({ implementer: { account: 'agent-cli' }, fixer: { account: 'claude-api' } });
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'implementator' })), ['agent-cli']);
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'opravar' })), ['claude-api']);
    assert.deepEqual(pinnedRole(cfg, { druh: 'opravar' }), { role: 'fixer', id: 'claude-api' });
    assert.equal(pinnedRole(cfg, { druh: 'chat' }), null);
  });
  test('a pinned id missing from accounts: no account at all (the work waits), never a fallback', () => {
    for (const role of ['implementer', 'fixer', 'reviewerB']) {
      const druh = { implementer: 'implementator', fixer: 'opravar', reviewerB: 'recenzent' }[role];
      assert.deepEqual(accountsForWork(cfgOf({ [role]: { account: 'ghost' } }), { druh, risk: 'B' }), [], role);
    }
    const ch = chooseAccount([], { entries: [], now: NOW, tw: {}, attempt: () => true, lang: 'en' });
    assert.equal(ch.account, null);
  });
  test('a full pinned account: chooseAccount never returns another account', () => {
    const pool = accountsForWork(cfgOf({ implementer: { account: 'agent-cli' } }), { druh: 'implementator' });
    const entries = [{ ts: '2026-11-06T17:30:00Z', mode: 'live', vysledek: 'ceka', druh: 'implementator', ucet: 'agent-cli' }];
    const ch = chooseAccount(pool, { entries, now: NOW, tw: {}, attempt: () => true, lang: 'en' });
    assert.equal(ch.account, null);
  });
});

describe('rolesProblem', () => {
  test('implementer / fixer are known roles; unknown account / role = error without the value', () => {
    assert.deepEqual(ROLE_KEYS.slice().sort(), ['fixer', 'implementer', 'reviewerB']);
    assert.equal(rolesProblem({ implementer: { account: 'agent-cli' }, fixer: { account: 'claude-api' } }, ACCOUNTS), null);
    const p1 = rolesProblem({ implementer: { account: 'secret-zzz' } }, ACCOUNTS);
    assert.match(p1, /not an id in dispatch\.accounts/); assert.doesNotMatch(p1, /secret-zzz/);
    const p2 = rolesProblem({ builder: { account: 'agent-cli' } }, ACCOUNTS);
    assert.match(p2, /not a known role/);
  });
});

describe('tick: the waiting line names the role and the account', () => {
  test('a full pinned Recenzent B account waits and the line carries `[reviewerB → id]`', async () => {
    const snap = {
      now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
      prs: [{ number: 11, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, risk: 'B', statuses: [], files: ['src/x.ts'],
        comments: [
          { id: 1, user: { login: OWNER }, body: '## REPORT pro Chat — Issue #1\n…', created_at: '2026-11-06T17:00:00Z' },
          { id: 2, user: { login: OWNER }, body: `## RECENZE — OK (Chat, riziko B)\n\n<!-- chat-ok:${H} -->`, created_at: '2026-11-06T17:10:00Z', updated_at: '2026-11-06T17:10:00Z' },
        ], issueReports: [], acceptShas: [H], headDate: '2026-11-06T16:00:00Z' }],
    };
    const base = loadDispatch();
    const cfg = { ...base, repo: REPO, accounts: [CLAUDE, { ...CLI, id: 'agent-cli' }], roles: { reviewerB: { account: 'agent-cli' } } };
    const entries = [{ ts: '2026-11-06T17:30:00Z', mode: 'live', vysledek: 'ceka', druh: 'implementator', ucet: 'agent-cli', target: 5 }];
    const fire = async () => ({ http: 200, vysledek: 'ceka', sessionId: 's1' });
    const r = await runTick({ snap, entries, cfg, wq, mode: 'live', now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: 'en' });
    assert.ok(r.lines.some((l) => l.includes('[reviewerB → agent-cli]')), r.lines.join('\n'));
  });
});
