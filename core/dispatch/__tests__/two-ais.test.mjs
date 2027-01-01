// T258 (#1581): two AIs side by side. The table says who builds and who reviews: risk x pin of the Implementer x full account of the second AI.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { accountsForWork, chooseAccount, isNamedAi, mainAccounts, mainAdapter, nobodyReviews, pinnedRole, rolesProblem } from '../accounts.mjs';

const NOW = new Date('2026-12-28T18:00:00Z');
const MAIN = { id: 'claude', adapter: 'claude-routines', secretEnv: 'CLAUDE_KEY' };
const MAIN2 = { id: 'claude-2', adapter: 'claude-routines', secretEnv: 'CLAUDE_KEY_2' };
const SECOND = { id: 'muse', adapter: 'agent-cli', secretEnv: 'AGENT_TOKEN', limits: { concurrent: 1 } };
const cfgOf = (roles, accounts = [MAIN, SECOND]) => ({ accounts, ...(roles ? { roles } : {}) });
const ids = (l) => l.map((a) => a.id);
const FULL = [{ ts: '2026-12-28T17:50:00Z', mode: 'live', vysledek: 'ceka', druh: 'implementator', ucet: 'muse' }];
const pick = (cfg, work, entries = []) => chooseAccount(accountsForWork(cfg, work), { entries, now: NOW, tw: {}, attempt: () => true, lang: 'en' }).account?.id ?? 'waits';

const PINS = { none: undefined, main: { implementer: { account: 'claude' } }, second: { implementer: { account: 'muse' } }, 'second + fallback': { implementer: { account: 'muse', fallback: true } } };
// risk, pin, second AI full -> who builds, who reviews (the reviewer is asked with the builder as the writer)
const TABLE = [
  ['A', 'none', false, 'claude', 'claude'], ['A', 'none', true, 'claude', 'claude'],
  ['A', 'main', false, 'claude', 'claude'], ['A', 'main', true, 'claude', 'claude'],
  ['A', 'second', false, 'muse', 'claude'], ['A', 'second', true, 'waits', null],
  ['A', 'second + fallback', false, 'muse', 'claude'], ['A', 'second + fallback', true, 'claude', 'claude'],
  ['B', 'none', false, 'claude', 'claude'], ['B', 'none', true, 'claude', 'claude'],
  ['B', 'main', false, 'claude', 'claude'], ['B', 'main', true, 'claude', 'claude'],
  ['B', 'second', false, 'claude', 'claude'], ['B', 'second', true, 'claude', 'claude'],
  ['B', 'second + fallback', false, 'claude', 'claude'], ['B', 'second + fallback', true, 'claude', 'claude'],
];

describe('who builds and who reviews', () => {
  for (const [risk, pin, full, builds, reviews] of TABLE) {
    test(`risk ${risk}, Implementer pinned: ${pin}, second AI ${full ? 'full' : 'free'} -> builds ${builds}, reviews ${reviews ?? '-'}`, () => {
      const cfg = cfgOf(PINS[pin]);
      const entries = full ? FULL : [];
      const builder = pick(cfg, { druh: 'implementator', risk }, entries);
      assert.equal(builder, builds);
      if (reviews) assert.equal(pick(cfg, { druh: 'recenzent', risk, writers: [builder] }, entries), reviews);
    });
  }
});

describe('risk B is built only by the main AI', () => {
  test('a full main AI: the work waits, it never slips to the second AI (pinned, not pinned, with fallback)', () => {
    const main = { ...MAIN, limits: { concurrent: 1 } };
    const entries = [{ ...FULL[0], ucet: 'claude' }];
    for (const roles of Object.values(PINS)) for (const druh of ['implementator', 'opravar']) assert.equal(pick(cfgOf(roles, [main, SECOND]), { druh, risk: 'B' }, entries), 'waits');
  });
  test('the Fixer pinned to the second AI repairs only risk A', () => {
    const cfg = cfgOf({ fixer: { account: 'muse' } });
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'opravar', risk: 'A' })), ['muse']);
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'opravar', risk: 'B' })), ['claude']);
    assert.equal(pinnedRole(cfg, { druh: 'opravar', risk: 'B' }), null);
  });
  test('an unknown risk counts as B; all accounts of the main AI serve it, a pin inside the main AI holds', () => {
    const accounts = [MAIN, SECOND, MAIN2];
    assert.deepEqual(ids(accountsForWork(cfgOf(PINS.second, accounts), { druh: 'implementator', risk: 'C' })), ['claude', 'claude-2']);
    assert.deepEqual(ids(accountsForWork(cfgOf({ implementer: { account: 'claude-2' } }, accounts), { druh: 'implementator', risk: 'B' })), ['claude-2']);
    assert.deepEqual(ids(mainAccounts({ accounts })), ['claude', 'claude-2']);
  });
});

describe('the main AI is adapters.sessions when it has an account', () => {
  const swapped = cfgOf(PINS.second, [SECOND, MAIN]);
  const main = 'claude-routines';
  test('the order of the accounts does not decide about risk B', () => {
    for (const druh of ['implementator', 'opravar', 'dorovnani']) assert.deepEqual(ids(accountsForWork(swapped, { druh, risk: 'B', main })), ['claude'], druh);
    assert.deepEqual(ids(accountsForWork(swapped, { druh: 'implementator', risk: 'A', main })), ['muse']);
    assert.deepEqual(ids(accountsForWork(swapped, { druh: 'recenzent', risk: 'B', writers: ['muse'], main })), ['claude']);
  });
  test('no account of it, or not given: the first account as before', () => {
    for (const m of [undefined, null, 'none', 'codex']) assert.equal(mainAdapter(swapped, m), 'agent-cli');
    assert.equal(mainAdapter({}, main), undefined);
  });
});

describe('every work that writes or judges a change', () => {
  test('the Rebaser: risk B only the main AI, risk A as before', () => {
    assert.deepEqual(ids(accountsForWork(cfgOf(), { druh: 'dorovnani', risk: 'B' })), ['claude']);
    assert.deepEqual(ids(accountsForWork(cfgOf(), { druh: 'dorovnani', risk: 'A' })), ['claude', 'muse']);
  });
  test('the Chat watch over a PR never goes to a writer; its other work as before', () => {
    assert.deepEqual(ids(accountsForWork(cfgOf(), { druh: 'chat', risk: 'B', writers: ['muse'] })), ['claude']);
    assert.deepEqual(ids(accountsForWork(cfgOf(), { druh: 'chat', risk: 'B' })), ['claude', 'muse']);
  });
  test('nobodyReviews: only when a writer was left out and no other AI can review', () => {
    const copilot = { id: 'copilot', adapter: 'github-copilot', secretEnv: 'COPILOT_KEY' };
    const cfg = cfgOf({ reviewerB: { account: 'claude' } }, [copilot, MAIN]);
    const review = (writers, c = cfg) => nobodyReviews(c, { druh: 'recenzent', risk: 'B', writers, main: 'github-copilot' });
    assert.equal(review(['claude']), true);
    assert.equal(review(['copilot']), false);
    assert.equal(review([], cfgOf(undefined, [copilot])), false);
    assert.equal(nobodyReviews(cfg, { druh: 'implementator', risk: 'B', writers: ['claude'] }), false);
  });
});

describe('an AI never reviews what it may have written', () => {
  const both = { implementer: { account: 'muse' }, reviewerB: { account: 'muse' } };
  test('the reviewer pinned to the AI that builds: the main AI reviews instead', () => {
    assert.deepEqual(ids(accountsForWork(cfgOf(both), { druh: 'recenzent', risk: 'B' })), ['claude']);
    assert.equal(pinnedRole(cfgOf(both), { druh: 'recenzent', risk: 'B' }), null);
  });
  test('without a pin of the builder the writer of the change decides', () => {
    const cfg = cfgOf({ reviewerB: { account: 'muse' } });
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'recenzent', risk: 'B', writers: ['claude'] })), ['muse']);
    assert.deepEqual(ids(accountsForWork(cfg, { druh: 'recenzent', risk: 'B', writers: ['muse'] })), ['claude']);
    assert.deepEqual(ids(accountsForWork(cfgOf(), { druh: 'recenzent', risk: 'A', writers: ['muse'] })), ['claude']);
  });
  test('a full main AI: the review waits, it never goes to the writer', () => {
    const cfg = cfgOf(PINS.second, [{ ...MAIN, limits: { concurrent: 1 } }, SECOND]);
    assert.equal(pick(cfg, { druh: 'recenzent', risk: 'A' }, [{ ...FULL[0], ucet: 'claude' }]), 'waits');
  });
});

describe('fallback', () => {
  test('a broken second AI (no usable start) hands the work to the main AI, only when asked for', () => {
    const attempt = (a) => (a.id === 'muse' ? null : true);
    const go = (roles) => chooseAccount(accountsForWork(cfgOf(roles), { druh: 'implementator', risk: 'A' }), { entries: [], now: NOW, tw: {}, attempt, lang: 'en' }).account?.id;
    assert.equal(go(PINS['second + fallback']), 'claude');
    assert.equal(go(PINS.second), undefined);
    assert.equal(go({ implementer: { account: 'muse', fallback: false } }), undefined);
  });
  test('only true or false, only for the roles that build', () => {
    assert.equal(rolesProblem({ implementer: { account: 'muse', fallback: true }, fixer: { account: 'muse', fallback: false } }, [MAIN, SECOND]), null);
    assert.match(rolesProblem({ implementer: { account: 'muse', fallback: 'yes' } }, [MAIN, SECOND]), /fallback must be true or false/);
    assert.match(rolesProblem({ reviewerB: { account: 'muse', fallback: true } }, [MAIN, SECOND]), /unknown key \(account\)/);
  });
});

test('isNamedAi: the main AI or an account; no data = only the main one', () => {
  const config = { adapters: { sessions: 'claude-routines' } };
  assert.equal(isNamedAi(config, undefined, 'claude-routines'), true);
  assert.equal(isNamedAi(config, undefined, 'agent-cli'), false);
  assert.equal(isNamedAi(config, { accounts: [SECOND] }, 'agent-cli'), true);
  assert.deepEqual(accountsForWork({}, { druh: 'implementator', risk: 'B' }), []);
});
