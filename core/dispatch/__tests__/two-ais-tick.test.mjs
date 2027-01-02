// T258 (#1581): the whole tick with two AIs. The second AI refuses risk B (the task then stays "ready"), so a risk B task sent there would look like a start nobody took over and stop everybody's work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { t } from '#core/i18n/index.mjs';
import { runTick, stavText } from '../dispatcher-tick.mjs';
import { implementatorCandidates } from '../dispatch-implementator.mjs';
import { reviewRisk } from '../dispatch-model.mjs';
import { routinesStall } from '../token-watch.mjs';
import { writersOf } from '../dispatch-ledger.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const START = Date.parse('2026-11-13T10:00:00Z');
const base = loadDispatch();
const cfg = { ...base, repo: REPO, accounts: [{ id: 'claude', adapter: 'claude-routines', secretEnv: 'A_KEY' }, { id: 'muse', adapter: 'agent-cli', secretEnv: 'B_KEY' }], roles: { implementer: { account: 'muse' } } };
const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
function issue(number, risk, riskLine = `risk: ${risk}`) {
  const body = [`<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\n${riskLine}\ntouches: src/part${number}.ts\nbudget: 60\n-->`, '', '# název', 'MODEL: sonnet', '', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
  const at = '2026-11-13T08:00:00Z';
  const review = { id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: at, updated_at: at, body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(body)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') };
  return { number, state: 'open', body, risk, labels: ['prompt', wq.labels.state.pripraveno], author_association: 'OWNER', user: { login: OWNER }, comments: [review] };
}

test('the Implementer pinned to the second AI, two risk B tasks: the main AI takes them, no start is left untaken, ordinary work goes on', async () => {
  const issues = [issue(10, 'B'), issue(11, 'B'), issue(12, 'A')];
  const fired = [];
  let entries = [];
  const fire = async (_routine, _sec, n, { account }) => {
    const task = issues.find((i) => i.number === n);
    fired.push([n, account.id]);
    if (account.id === 'claude' || task.risk === 'A') task.labels = ['prompt', wq.labels.state.bezi]; // the session took the task over
    return { http: 200, vysledek: 'ceka', started: true };
  };
  for (let k = 0; k < 4; k++) {
    const now = new Date(START + k * 25 * 60_000);
    const snap = { now, repo: REPO, issues, closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: now.toISOString() } };
    ({ entries } = await runTick({ snap, entries, cfg, wq: { ...wq, limits: { ...wq.limits, maxParallelSessions: 6 } }, mode: 'live', now, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: 'en' }));
    assert.equal(routinesStall(entries, now).failed, 0);
  }
  assert.deepEqual(fired.sort(([a], [b]) => a - b), [[10, 'claude'], [11, 'claude'], [12, 'muse']]);
  assert.ok(!entries.some((e) => e.vysledek === 'neprevzato'));
});

test('a missing or unreadable risk never counts as A: such a task does not start, and a candidate without a risk is B', () => {
  const now = new Date(START);
  const risks = (line) => implementatorCandidates({ now, issues: [issue(1, null, line)], prs: [] }, { wq, releaseLabels, cfg, actors: ACTORS, entries: [] }).candidates.map((c) => c.risk);
  assert.deepEqual(risks('risk: A'), ['A']);
  for (const line of ['', 'risk:', 'risk: a', 'risk: C', 'risk: A/B', 'risk: A # B', 'risk: A\nrisk: B']) assert.ok(!risks(line).includes('A'), JSON.stringify(line));
  for (const risk of [undefined, null, '', 'a', 'C']) assert.equal(reviewRisk({ risk }), 'B');
});

test('a review goes to the main AI when the second AI wrote the change, although reviewerB points to the second AI; its own change the main AI may review', async () => {
  const now = new Date(START);
  const H = 'c'.repeat(40);
  const comment = (id, body, created_at) => ({ id, user: { login: OWNER }, body, created_at, updated_at: created_at });
  const pr = { number: 20, draft: true, title: 'T', body: 'Refs #7', labels: [], head: { sha: H, repoFull: REPO }, risk: 'B', statuses: [], files: ['src/x.ts'], issueReports: [], acceptShas: [H], headDate: '2026-11-13T07:00:00Z',
    comments: [comment(1, '## REPORT pro Chat — Issue #7\n…', '2026-11-13T08:00:00Z'), comment(2, `## RECENZE — OK (Chat, riziko B)\n\n<!-- chat-ok:${H} -->`, '2026-11-13T08:10:00Z')] };
  const reviewedBy = async (writer, roles) => {
    const fired = [];
    const entries = [{ ts: '2026-11-13T06:00:00Z', mode: 'live', druh: 'implementator', target: 7, key: 'implementator:7:x', ucet: writer, vysledek: 'uspech', http: 200 }];
    const fire = async (_routine, _sec, n, { account }) => { fired.push([n, account.id]); return { http: 200, vysledek: 'ceka', started: true }; };
    const snap = { now, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [pr], recentPrs: [], captain: { readyCount: 0, lastRunAt: now.toISOString() } };
    await runTick({ snap, entries, cfg: { ...cfg, roles }, wq, mode: 'live', now, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: 'en' });
    return fired;
  };
  const reviewer = { reviewerB: { account: 'muse' } };
  assert.deepEqual(await reviewedBy('muse', reviewer), [[20, 'claude']]);
  assert.deepEqual(await reviewedBy('claude', reviewer), [[20, 'muse']]);
  assert.deepEqual(await reviewedBy('claude', undefined), [[20, 'claude']]);
});

const H = 'd'.repeat(40);
const note = (id, body, created_at) => ({ id, user: { login: OWNER }, body, created_at, updated_at: created_at });
const prOf = (over = {}) => ({ number: 20, draft: true, title: 'T', body: 'Refs #7', user: OWNER, labels: [], head: { sha: H, repoFull: REPO }, risk: 'B', statuses: [], files: ['src/x.ts'], issueReports: [], acceptShas: [H], headDate: '2026-11-13T07:00:00Z',
  comments: [note(1, '## REPORT pro Chat — Issue #7\n…', '2026-11-13T08:00:00Z'), note(2, `## RECENZE — OK (Chat, riziko B)\n\n<!-- chat-ok:${H} -->`, '2026-11-13T08:10:00Z')], ...over });
const wroteBy = (ucet) => ({ ts: '2026-11-13T06:00:00Z', mode: 'live', druh: 'implementator', target: 7, key: 'implementator:7:x', ucet, vysledek: 'uspech', http: 200 });
const COPILOT = { id: 'copilot', adapter: 'github-copilot', secretEnv: 'C_KEY' };
/** `rounds` ticks in a row; Copilot refuses the review as its adapter does. */
async function ticks({ pr, accounts, roles, main, entries = [], issues = [], rounds = 1 }) {
  const fired = []; let last;
  const fire = async (routine, _sec, n, { account }) => { fired.push([base.routines[routine].druh, n, account.id]); return account.id === 'copilot' ? { http: 0, vysledek: 'chyba', started: false } : { http: 200, vysledek: 'ceka', started: true }; };
  for (let k = 0; k < rounds; k++) {
    const now = new Date(START + k * 60 * 60_000);
    const snap = { now, repo: REPO, issues, closedOrMerged: new Set(), prs: pr ? [pr] : [], recentPrs: [], captain: { readyCount: 0, lastRunAt: now.toISOString() } };
    last = await runTick({ snap, entries, cfg: { ...cfg, accounts, roles }, wq, mode: 'live', now, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: 'en', main });
    entries = last.entries;
  }
  return { fired, last };
}

test('risk B goes to adapters.sessions also when the second AI is first in accounts', async () => {
  const accounts = [cfg.accounts[1], cfg.accounts[0]];
  const run = (main) => ticks({ accounts, roles: cfg.roles, main, issues: [issue(10, 'B')] });
  assert.deepEqual((await run('claude-routines')).fired, [['implementator', 10, 'claude']]);
  assert.deepEqual((await run('codex')).fired, [['implementator', 10, 'muse']]); // no account of it: the first one, as before
});

test('nobody is left who can review: nothing starts in five rounds and the state gives the reason', async () => {
  const accounts = [COPILOT, cfg.accounts[0]];
  const roles = { reviewerB: { account: 'claude' } };
  const { fired, last } = await ticks({ pr: prOf(), accounts, roles, main: 'github-copilot', entries: [wroteBy('claude')], rounds: 5 });
  assert.deepEqual(fired, []);
  assert.ok(!last.candidates.some((c) => c.druh === 'recenzent'));
  const reasons = last.notes.filter((n) => n.kind === 'recenze-clovek');
  assert.deepEqual(reasons.map((n) => n.target), [20]);
  for (const lang of ['cs', 'en', 'de']) assert.ok(t('dispatch.account.nobodyReviews', { n: 12345 }, lang).length <= 90, 'the state cuts a note after 90 characters');
  assert.match(stavText({ mode: 'live', entries: last.entries, candidates: last.candidates, notes: last.notes, now: new Date(START), cap: 1 }), /recenze-clovek: change #20: no AI may review it/);
  assert.deepEqual((await ticks({ pr: prOf(), accounts, roles, main: 'github-copilot', entries: [wroteBy('copilot')] })).fired, [['recenzent', 20, 'claude']]);
});

test('the Rebaser of risk B waits for a full main AI, of risk A it goes on', async () => {
  const accounts = [{ ...cfg.accounts[0], limits: { concurrent: 1 } }, cfg.accounts[1]];
  const busy = { ...wroteBy('claude'), ts: '2026-11-13T09:55:00Z', druh: 'recenzent', target: 99, key: 'recenzent:99:x', vysledek: 'ceka' };
  const run = async (risk) => (await ticks({ pr: prOf({ risk, labels: [repair.labels.needsRebase], comments: [] }), accounts, main: 'claude-routines', entries: [busy] })).fired.filter(([druh]) => druh === 'dorovnani');
  assert.deepEqual(await run('B'), []);
  assert.deepEqual(await run('A'), [['dorovnani', 20, 'muse']]);
});

test('the Chat watch never judges a change on the account that wrote it', async () => {
  const pr = prOf({ comments: prOf().comments.slice(0, 1) });
  const accounts = [cfg.accounts[1], cfg.accounts[0]];
  const run = async (writer) => (await ticks({ pr, accounts, main: 'claude-routines', entries: [wroteBy(writer)] })).fired;
  assert.deepEqual(await run('muse'), [['chat', 20, 'claude']]);
  assert.deepEqual(await run('claude'), [['chat', 20, 'muse']]);
});

test('the message for a person about a stopped change decides nothing, so it still starts when nobody can review', async () => {
  const stop = note(2, `${repair.recenzent.needsChatMark}\n\n<!-- recenzent:${H} -->`, '2026-11-13T08:10:00Z');
  const { fired } = await ticks({ pr: prOf({ risk: 'A', comments: [prOf().comments[0], stop] }), accounts: [COPILOT, cfg.accounts[0]], main: 'github-copilot', entries: [wroteBy('claude')] });
  assert.deepEqual(fired.map(([druh, n]) => [druh, n]), [['chat', 20]]);
});

test('writersOf: the Implementer of the task, the Fixer and the Rebaser of the PR; an untaken start, another PR and the reviewer do not count', () => {
  const row = (druh, target, ucet, vysledek = 'uspech') => ({ mode: 'live', druh, target, ucet, vysledek });
  const entries = [row('implementator', 7, 'claude', 'neprevzato'), row('implementator', 7, 'muse'), row('opravar', 20, 'codex', 'ceka'), row('dorovnani', 20, 'rebaser'), row('opravar', 21, 'other'), row('recenzent', 20, 'claude'), row('implementator', 8, 'other')];
  assert.deepEqual(writersOf(entries, { number: 20, body: 'Refs #7' }), ['muse', 'codex', 'rebaser']);
  assert.deepEqual(writersOf(entries, undefined), []);
});
