// T29b (#564): the Dispatcher asks the sessions adapter's `serialPlan` before it fires; `allowed: false` = no start, the reason goes to the lines. Codex with the ChatGPT login in a secret = ONE session at a time.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../dispatcher-tick.mjs';
import { createSessionsCodex } from '#adapters/sessions-codex/index.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const NOW = new Date('2026-11-06T18:00:00Z');
const cfg = { ...loadDispatch(), repo: REPO };
const H = 'c'.repeat(40);
const snapOf = (numbers) => ({
  now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() },
  prs: numbers.map((number) => ({
    number, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, risk: 'A', statuses: [], files: ['src/x.ts'],
    comments: [{ id: 1, user: { login: OWNER }, body: '## REPORT pro Chat — Issue #1\n…', created_at: '2026-11-06T17:00:00Z' }], issueReports: [], acceptShas: [H], headDate: '2026-11-06T16:00:00Z',
  })),
});
const run = ({ serial, prs = [11], entries = [], lang = 'cs', caps = null } = {}) => {
  const calls = [];
  const fire = async (routine, _sec, n) => { calls.push(n); return { http: 200, vysledek: 'ceka', sessionId: `s${n}` }; };
  return runTick({ snap: snapOf(prs), entries, cfg: { ...cfg, tick: { ...cfg.tick, maxFiresPerTick: 5 } }, wq, mode: 'live', now: NOW, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', persist: () => {}, train: trainConfig(), repair, actors: ACTORS, serial, lang, caps })
    .then((r) => ({ ...r, calls }));
};
const secretConfig = { project: { repo: REPO }, adapterOptions: { 'sessions-codex': { auth: 'chatgpt', runsOn: 'ubuntu-24.04', codexEnvironment: 'codex-session' } } };
const homeConfig = { project: { repo: REPO }, adapterOptions: { 'sessions-codex': { auth: 'chatgpt', runsOn: ['self-hosted', 'Linux'], codexHome: '/var/lib/teamwain-codex/home', codexEnvironment: 'codex-session' } } };
const serialOf = (config) => () => createSessionsCodex({ config }).serialPlan;

describe('runTick: serialPlan of the sessions adapter (T29b)', () => {
  test('nothing in flight: the session starts', async () => {
    const r = await run({ serial: serialOf(secretConfig) });
    assert.deepEqual(r.calls, [11]);
  });
  test('a Codex session already running (live `ceka` row): no start, the reason (cs) in the lines', async () => {
    const first = await run({ serial: serialOf(secretConfig) });
    const r = await run({ serial: serialOf(secretConfig), prs: [12], entries: first.entries });
    assert.deepEqual(r.calls, []);
    assert.match(r.lines.join('\n'), /Codex s vaším přihlášením ChatGPT běží po jedné session/);
    assert.ok(!r.lines.join('\n').includes('codex.serial.wait'), 'the key is translated, never shown');
  });
  test('the reason follows the project language', async () => {
    const first = await run({ serial: serialOf(secretConfig) });
    const r = await run({ serial: serialOf(secretConfig), prs: [12], entries: first.entries, lang: 'en' });
    assert.match(r.lines.join('\n'), /one session at a time/i);
  });
  test('two candidates in ONE tick: the first starts, the second waits', async () => {
    const r = await run({ serial: serialOf(secretConfig), prs: [11, 12] });
    assert.equal(r.calls.length, 1);
  });
  test('auth chatgpt on a self-hosted runner (codexHome) has no serial limit', async () => {
    const r = await run({ serial: serialOf(homeConfig), prs: [11, 12] });
    assert.equal(r.calls.length, 2);
  });
  test('an adapter without serialPlan (undefined) behaves as before', async () => {
    const r = await run({ serial: () => undefined, prs: [11, 12] });
    assert.equal(r.calls.length, 2);
    assert.equal((await run({ prs: [11, 12] })).calls.length, 2);
  });
  test('the plan is asked per account: rows of another account do not count', async () => {
    const first = await run({ serial: serialOf(secretConfig) }); // row without `ucet`
    const rows = first.entries.map((e) => ({ ...e, ucet: 'other' }));
    const r = await run({ serial: serialOf(secretConfig), prs: [12], entries: rows });
    assert.deepEqual(r.calls, [12]);
  });
  test('a reason without a key is cut and shown (adapters that give no catalog key)', async () => {
    const r = await run({ serial: () => () => ({ allowed: false, reason: 'x'.repeat(400) }) });
    assert.deepEqual(r.calls, []);
    assert.ok(r.lines.some((l) => l.includes('x'.repeat(160)) && !l.includes('x'.repeat(161))));
  });
});
