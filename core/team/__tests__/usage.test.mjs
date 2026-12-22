// T8i (issue #229): the "usage in 7 days" section of `teamwain team` — by requester and account; no data = unknown, tokens never 0; the ledger is read-only here and holds no secret.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { renderReport, teamAudit, usageOf } from '../index.mjs';
import { appendLedgerEntry } from '#core/dispatch/dispatch-ledger.mjs';
import { REPO, config, fakeApi } from './fixtures.mjs';

const { run } = await import(new URL('../../../bin/teamwain.mjs', import.meta.url)); // computed URL: a core test must not import from outside core (coupling gate)
const NOW = new Date('2026-12-11T12:00:00Z');
const row = (o) => ({ ts: '2026-12-10T10:00:00Z', mode: 'live', http: 200, vysledek: 'uspech', druh: 'implementator', model: 'sonnet', target: 1, ...o });

describe('usageOf', () => {
  test('groups the live starts of the last 7 days by requester and account, counts models', () => {
    const u = usageOf([
      row({ zadavatel: 'alice', ucet: 'claude-api' }), row({ zadavatel: 'alice', ucet: 'claude-api', model: 'opus' }), row({ zadavatel: 'alice', ucet: 'chatgpt' }),
      row({ zadavatel: 'bob', ucet: 'claude-api', tokeny: 1500 }), row({ zadavatel: 'bob', ucet: 'claude-api', tokeny: 500 }),
    ], NOW);
    assert.equal(u.known, true);
    assert.deepEqual(u.rows.map((r) => [r.requester, r.account, r.sessions]), [['alice', 'chatgpt', 1], ['alice', 'claude-api', 2], ['bob', 'claude-api', 2]]);
    assert.deepEqual(u.rows[1].models, { opus: 1, sonnet: 1 });
    assert.equal(u.rows[2].tokens, 2000);
    assert.equal(u.rows[2].tokensKnown, 2);
  });
  test('tokens: unknown stays null (never 0) for a person with no reported tokens', () => {
    const u = usageOf([row({ zadavatel: 'alice', ucet: 'x' }), row({ zadavatel: 'alice', ucet: 'x', tokeny: 0 })], NOW);
    assert.equal(u.rows[0].tokens, null);
  });
  test('left out: shadow, failed requests, label steps, rows older than 7 days or from the future; rows without a requester / account are kept as `null`', () => {
    const u = usageOf([
      row({ vysledek: 'stin', mode: 'shadow' }), row({ vysledek: 'chyba', http: 500 }), row({ druh: 'stitek' }),
      row({ ts: '2026-12-03T10:00:00Z' }), row({ ts: '2026-12-12T10:00:00Z' }), row({ ts: '2026-12-05T13:00:00Z' }), row({}),
    ], NOW);
    assert.deepEqual(u.rows.map((r) => [r.requester, r.account, r.sessions]), [[null, null, 2]]);
  });
  test('no ledger (null / not a list) = unknown, an empty window = known and empty', () => {
    assert.equal(usageOf(null, NOW).known, false);
    assert.equal(usageOf(undefined, NOW).known, false);
    assert.deepEqual(usageOf([], NOW), { days: 7, known: true, rows: [] });
  });
});

describe('the report', () => {
  test('without data: "unknown" in both languages, every key in the catalog', async () => {
    for (const lang of LANGUAGES) {
      resetMissing();
      const r = await teamAudit(fakeApi(), { config: config(), now: NOW });
      assert.equal(r.usage.known, false);
      const text = renderReport(r, lang).join('\n');
      assert.match(text, { cs: /Spotřeba za posledních 7 dní[^\n]*\n\s+neznámo/, en: /Usage in the last 7 days[^\n]*\n\s+unknown/, de: /Nutzung in den letzten 7 Tagen[^\n]*\n\s+unbekannt/ }[lang]);
      assert.deepEqual(missingKeys(), []);
    }
  });
  test('with data: a line per requester and account, tokens "unknown" where no adapter reported them', async () => {
    const ledger = [row({ zadavatel: 'alice', ucet: 'claude-api' }), row({ zadavatel: 'alice', ucet: 'claude-api', model: 'opus' }), row({ zadavatel: 'bob', ucet: 'chatgpt', tokeny: 900 }), row({})];
    const r = await teamAudit(fakeApi(), { config: config(), ledger, now: NOW });
    const en = renderReport(r, 'en').join('\n');
    assert.match(en, /alice — claude-api — 2 session\(s\) \(opus 1, sonnet 1\); tokens: unknown/);
    assert.match(en, /bob — chatgpt — 1 session\(s\) \(sonnet 1\); tokens: 900/);
    const partial = await teamAudit(fakeApi(), { config: config(), ledger: [row({ zadavatel: 'bob', ucet: 'chatgpt', tokeny: 900 }), row({ zadavatel: 'bob', ucet: 'chatgpt' })], now: NOW });
    assert.match(renderReport(partial, 'en').join('\n'), /tokens: at least 900 \(known for 1 of 2 sessions\)/);
    assert.match(en, /unknown requester — default account — 1 session/);
    assert.match(renderReport(r, 'cs').join('\n'), /alice — claude-api — 2 session\(s\) \(opus 1, sonnet 1\); tokeny: neznámo/);
    assert.doesNotMatch(en, /tokens: 0\b/);
  });
  test('a window with no sessions says so (not "unknown")', async () => {
    const r = await teamAudit(fakeApi(), { config: config(), ledger: [row({ ts: '2026-11-01T10:00:00Z' })], now: NOW });
    assert.match(renderReport(r, 'en').join('\n'), /no sessions started in the last 7 days/);
  });
});

describe('command `teamwain team`', () => {
  const project = () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-team-usage-')));
    const cfg = config();
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { ...cfg.project, language: 'en' }, trust: cfg.trust, workflows: cfg.workflows }));
    return dir;
  };
  test('no ledger file = unknown; with the ledger of the Dispatcher = the section, and no secret in the output', async () => {
    const dir = project();
    const a = await run(['team', '--dir', dir], { env: {}, teamApi: fakeApi(), now: NOW });
    assert.match(a.lines.join('\n'), /Usage in the last 7 days[^\n]*\n\s+unknown/);
    mkdirSync(join(dir, '.teamwain', 'state'), { recursive: true });
    const secret = ['sk', 'ant', 'SYNTHETICsecretvalue0123456789'].join('-');
    appendLedgerEntry(join(dir, '.teamwain', 'state', 'dispatch-ledger.jsonl'), row({ zadavatel: 'alice', ucet: 'claude-api', error: `bad ${secret}` }));
    const b = await run(['team', '--dir', dir], { env: {}, teamApi: fakeApi(), now: NOW });
    const text = b.lines.join('\n');
    assert.match(text, /alice — claude-api — 1 session\(s\) \(sonnet 1\); tokens: unknown/);
    assert.equal(text.includes('SYNTHETIC'), false);
  });
});
