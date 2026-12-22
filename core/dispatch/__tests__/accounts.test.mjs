// T8i (issue #229): several AI accounts. Selection (free / full / all full), the ledger carries the account and never a secret, no config = today's behaviour.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../dispatcher-tick.mjs';
import { validateDispatch } from '../dispatch-model.mjs';
import { ACCOUNT_ID_RE, accountLoad, accountRoom, accountUsedPct, accountsOf, accountsProblem, chooseAccount } from '../accounts.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const NOW = new Date('2026-11-06T18:00:00Z'); // a Friday; the week reset is Monday 22:00 (Europe/Prague)
const H = 'c'.repeat(40);
const A = { id: 'claude-api', adapter: 'claude-routines', secretEnv: 'CLAUDE_TEAM_TOKEN' };
const B = { id: 'chatgpt', adapter: 'codex', secretEnv: 'CODEX_TEAM_TOKEN' };
const base = loadDispatch();
const cfgWith = (accounts) => ({ ...base, repo: REPO, ...(accounts ? { accounts } : {}) });
const snapOf = (n = 11) => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: [{ number: n, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, risk: 'A', statuses: [], files: ['src/x.ts'],
    comments: [{ id: 1, user: { login: OWNER }, body: '## REPORT pro Chat — Issue #1\n…', created_at: '2026-11-06T17:00:00Z' }], issueReports: [], acceptShas: [H], headDate: '2026-11-06T16:00:00Z' }],
});
const live = (o = {}) => ({ ts: '2026-11-06T17:30:00Z', mode: 'live', http: 200, vysledek: 'ceka', druh: 'recenzent', routine: 'recenzent-a', model: 'sonnet', target: 99, key: 'recenzent:99:x', ...o });

function run(o = {}) {
  const calls = [];
  const fire = async (routine, sec, n, extra) => { calls.push({ routine, n, extra }); return o.result ?? { http: 200, vysledek: 'ceka', sessionId: 's1' }; };
  const readSecret = o.readSecret ?? (() => ({ ok: true, tokenMtime: null }));
  const args = { snap: snapOf(), entries: o.entries ?? [], cfg: o.cfg ?? cfgWith(o.accounts), wq, mode: o.mode ?? 'live', now: NOW, paths: [], readSecret, fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: o.lang ?? 'en' };
  return runTick(args).then((r) => ({ ...r, calls }));
}

describe('dispatch.accounts: validation (names of variables only)', () => {
  test('a valid list and an absent list pass', () => {
    assert.equal(accountsProblem(undefined), null);
    assert.equal(accountsProblem([]), null);
    assert.equal(accountsProblem([{ ...A, limits: { concurrent: 2, weeklyPercent: 80 } }, B]), null);
    assert.doesNotThrow(() => validateDispatch(cfgWith([A, B])));
  });
  test('a value of a secret in `secretEnv` is refused and NEVER echoed', () => {
    const key = ['sk', 'ant', 'api03', 'SYNTHETICvalue0123456789'].join('-');
    const problem = accountsProblem([{ ...A, secretEnv: key }]);
    assert.match(problem, /secretEnv must be the NAME of an environment variable/);
    assert.equal(problem.includes('SYNTHETIC'), false);
    assert.throws(() => validateDispatch(cfgWith([{ ...A, secretEnv: key }])), (e) => /secretEnv/.test(e.message) && !e.message.includes('SYNTHETIC'));
  });
  test('duplicate id, bad id, unknown key, bad limits and a non-list are refused', () => {
    assert.match(accountsProblem([A, A]), /not unique/);
    assert.match(accountsProblem([{ ...A, id: 'Big Name' }]), /accounts\[0\]\.id/);
    assert.match(accountsProblem([{ ...A, token: 'x' }]), /not a known key/);
    assert.match(accountsProblem([{ ...A, limits: { concurrent: 0 } }]), /concurrent/);
    assert.match(accountsProblem([{ ...A, limits: { weeklyPercent: 101 } }]), /weeklyPercent/);
    assert.match(accountsProblem([{ ...A, limits: { max: 1 } }]), /unknown key/);
    assert.match(accountsProblem({ id: 'x' }), /must be a list/);
    assert.ok(ACCOUNT_ID_RE.test('claude-api'));
  });
});

describe('account room and choice', () => {
  const tw = base.tokenWatch;
  test('concurrent: running sessions of THAT account count, others do not', () => {
    const entries = [live({ ucet: 'claude-api' }), live({ ucet: 'chatgpt', target: 98 }), live({ ucet: 'claude-api', vysledek: 'uspech', target: 97 })];
    assert.equal(accountLoad(entries, 'claude-api'), 1);
    assert.equal(accountRoom({ ...A, limits: { concurrent: 1 } }, { entries, now: NOW, tw }).free, false);
    assert.equal(accountRoom({ ...A, limits: { concurrent: 2 } }, { entries, now: NOW, tw }).free, true);
    assert.equal(accountRoom({ ...A, limits: { concurrent: 1 } }, { entries, now: NOW, tw, pending: 1 }).why, 'concurrent');
  });
  test('weeklyPercent: an estimate from the units of the account since the reset (older rows do not count)', () => {
    const fresh = Array.from({ length: 10 }, (_, k) => live({ ucet: 'claude-api', vysledek: 'uspech', druh: 'implementator', routine: 'implementator-sonnet', target: k, ts: '2026-11-05T10:00:00Z' }));
    const used = accountUsedPct(fresh, 'claude-api', NOW, tw);
    assert.ok(used > 0);
    assert.equal(accountUsedPct([{ ...fresh[0], ts: '2026-10-20T10:00:00Z' }], 'claude-api', NOW, tw), 0);
    assert.equal(accountRoom({ ...A, limits: { weeklyPercent: used } }, { entries: fresh, now: NOW, tw }).why, 'weekly');
    assert.equal(accountRoom({ ...A, limits: { weeklyPercent: used + 1 } }, { entries: fresh, now: NOW, tw }).free, true);
  });
  test('the first free account in the configured order wins (stable, not random); a full one is skipped with a line', () => {
    const entries = [live({ ucet: 'claude-api' })];
    const accounts = [{ ...A, limits: { concurrent: 1 } }, B];
    const r = chooseAccount(accounts, { entries, now: NOW, tw, attempt: () => true, lang: 'en' });
    assert.equal(r.account.id, 'chatgpt');
    assert.match(r.lines[0], /account claude-api: all its sessions are running/);
    for (let i = 0; i < 5; i += 1) assert.equal(chooseAccount([A, B], { entries: [], now: NOW, tw, attempt: () => true }).account.id, 'claude-api');
  });
  test('no account with room = no account and one line (the work waits)', () => {
    const entries = [live({ ucet: 'claude-api' }), live({ ucet: 'chatgpt', target: 98 })];
    const r = chooseAccount([{ ...A, limits: { concurrent: 1 } }, { ...B, limits: { concurrent: 1 } }], { entries, now: NOW, tw, attempt: () => true, lang: 'en' });
    assert.equal(r.account, null);
    assert.match(r.lines.at(-1), /no account with free capacity/);
  });
  test('accountsOf: none configured = []', () => { assert.deepEqual(accountsOf({}), []); assert.deepEqual(accountsOf(null), []); });
});

describe('runTick with accounts', () => {
  test('a free account is used: the call carries the account, the ledger row carries only its id', async () => {
    const r = await run({ accounts: [A, B] });
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].extra.account.id, 'claude-api');
    assert.equal(r.calls[0].extra.account.secretEnv, 'CLAUDE_TEAM_TOKEN'); // a NAME, handed to the adapter
    assert.equal(r.entries.at(-1).ucet, 'claude-api');
    assert.match(r.lines.join('\n'), /live: recenzent-a ← #11 → HTTP 200 \(ceka\) \(account claude-api\)/);
  });
  test('an exhausted account is skipped: the next one starts the session', async () => {
    const r = await run({ accounts: [{ ...A, limits: { concurrent: 1 } }, B], entries: [live({ ucet: 'claude-api' })] });
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].extra.account.id, 'chatgpt');
    assert.equal(r.entries.at(-1).ucet, 'chatgpt');
  });
  test('an account without credentials / a blocked one (429) is skipped like a full one', async () => {
    const r1 = await run({ accounts: [A, B], readSecret: (routine, account) => (account?.id === 'claude-api' ? { ok: false, reason: 'missing environment variable: CLAUDE_TEAM_TOKEN' } : { ok: true, tokenMtime: null }) });
    assert.equal(r1.calls[0].extra.account.id, 'chatgpt');
    assert.match(r1.lines.join('\n'), /claude-api: .*CLAUDE_TEAM_TOKEN/);
    const blocked = live({ ucet: 'claude-api', vysledek: 'chyba', http: 429, retryAfterTs: '2026-11-06T19:00:00Z', target: 5 });
    const r2 = await run({ accounts: [A, B], entries: [blocked] });
    assert.equal(r2.calls[0].extra.account.id, 'chatgpt');
    assert.match(r2.lines.join('\n'), /claude-api\/recenzent-a: 429/);
  });
  test('all accounts full: nothing starts, one line, the key is not burned (it starts when an account frees up)', async () => {
    const accounts = [{ ...A, limits: { concurrent: 1 } }, { ...B, limits: { concurrent: 1 } }];
    const full = [live({ ucet: 'claude-api' }), live({ ucet: 'chatgpt', target: 98 })];
    const r = await run({ accounts, entries: full });
    assert.equal(r.calls.length, 0);
    assert.equal(r.fired, 0);
    assert.match(r.lines.join('\n'), /no account with free capacity/);
    const later = await run({ accounts, entries: [full[1]] });
    assert.equal(later.calls[0].extra.account.id, 'claude-api');
  });
  test('shadow: records the account too and counts its own starts of the tick against `concurrent`', async () => {
    const r = await run({ mode: 'shadow', accounts: [{ ...A, limits: { concurrent: 1 } }, B] });
    assert.equal(r.calls.length, 0);
    assert.equal(r.entries.at(-1).ucet, 'claude-api');
    assert.equal(r.entries.at(-1).vysledek, 'stin');
  });
  test('the Czech catalog is used for lines in `cs`', async () => {
    const r = await run({ accounts: [{ ...A, limits: { concurrent: 1 } }, { ...B, limits: { concurrent: 1 } }], entries: [live({ ucet: 'claude-api' }), live({ ucet: 'chatgpt', target: 98 })], lang: 'cs' });
    assert.match(r.lines.join('\n'), /žádný účet s volnou kapacitou/);
  });
  test('no accounts = today: the call has no `account`, the row has no `ucet`', async () => {
    const r = await run({});
    assert.deepEqual(r.calls[0].extra, {});
    assert.equal('ucet' in r.entries.at(-1), false);
  });
  test('the ledger sanitizer keeps `ucet` / `zadavatel` / `tokeny` and nothing secret leaks', async () => {
    const { sanitizeEntry } = await import('../dispatch-ledger.mjs');
    const row = sanitizeEntry({ ts: 'x', mode: 'live', ucet: 'claude-api', zadavatel: 'bea-dev', tokeny: 1200, secretEnv: 'CLAUDE_TEAM_TOKEN', token: 'sk-ant-x' });
    assert.deepEqual(row, { ts: 'x', mode: 'live', ucet: 'claude-api', zadavatel: 'bea-dev', tokeny: 1200 });
  });
});
