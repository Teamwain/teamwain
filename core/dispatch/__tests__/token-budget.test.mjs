// T23c (#431): a budget per task - the verdict (% of the week + rounds), the raise by a person, the step of the Dispatcher (one comment, the label, fail open / fail closed), the wiring into the selection and `main`.
// No network, no real clock; every GitHub write goes to an in-memory fake client. Mutation checks sit next to the behaviour they guard (a switched-off guard turns the test red).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUDGET_DEFAULTS, BUDGET_MARK, budgetLimits, budgetVerdict, raiseOf, roundsOf, spendOf, validateTokenBudget } from '../usage-ledger.mjs';
import { budgetStep, budgetWriter, main } from '../dispatcher.mjs';
import { selectWork } from '../dispatch-work.mjs';
import { implementatorCandidates } from '../dispatch-implementator.mjs';
import { parseMeta, validateMeta } from '#core/queue/prompt-issue.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { DISPATCH_DEFAULTS, withDispatchDefaults } from '#core/config/dispatch.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadDispatcherContext } from '../dispatcher-context.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, repair, wq } from './work-helpers.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const T0 = Date.parse('2026-12-15T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const NOW = new Date(T0 + 3_600_000);
const row = (issue, pctWeek, o = {}) => ({ issue, role: 'implementator', model: 'sonnet', pctWeek, estimated: true, ts: iso(T0), ...o });
const run = (key, druh, target, o = {}) => ({ key, druh, target, mode: 'live', routine: druh, model: 'sonnet', ts: iso(T0), vysledek: 'spusteno', ...o });
const body = (extra = '') => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: src/a.ts\nbudget: 60${extra}\n-->\n# t`;
const issue = (number, o = {}) => ({ number, state: 'open', body: body(o.extra), labels: o.labels ?? ['prompt', 'prompt:pripraveno'] });
const person = (text, login = OWNER, type = 'User') => ({ user: { login, type }, body: text });
const stopMark = (pct = 6, rounds = 3) => ({ user: { login: 'teamwain-bot', type: 'Bot' }, body: `${BUDGET_MARK} pct=${pct} rounds=${rounds} -->\ntext` });

/** In-memory GitHub client for the step: comments per issue, labels per issue; every write is logged. */
function fakeClient({ comments = {}, issues = {}, failWrites = false } = {}) {
  const writes = [];
  return {
    writes,
    paginate: async (p) => comments[Number(/\/issues\/(\d+)\/comments/.exec(p)[1])] ?? [],
    call: async (method, p, b) => {
      const n = Number(/\/issues\/(\d+)/.exec(p)[1]);
      if (method === 'GET') return { number: n, state: 'open', labels: (issues[n]?.labels ?? []).map((name) => ({ name })) };
      if (failWrites) throw Object.assign(new Error('x'), { status: 500 });
      writes.push({ method, path: p, body: b });
      if (method === 'PUT') issues[n] = { ...(issues[n] ?? {}), labels: b.labels };
      return {};
    },
  };
}
const CFG = { tokenBudget: { perIssuePct: 6, maxRounds: 3 }, language: 'en' };
const step = (o) => budgetStep({ snap: { issues: [issue(5)], prs: [] }, entries: [], ledgerFile: '/nonexistent/l.jsonl', cfg: CFG, wq, actors: ACTORS, write: true, lang: 'en', readRows: () => [row(5, 7)], ...o });

describe('config: tokenBudget', () => {
  test('defaults are 6 % of the week and 3 rounds; the project may override', () => {
    assert.deepEqual(DISPATCH_DEFAULTS.tokenBudget, { perIssuePct: 6, maxRounds: 3 });
    assert.deepEqual(BUDGET_DEFAULTS, { perIssuePct: 6, maxRounds: 3 });
    assert.deepEqual(withDispatchDefaults({ tokenBudget: { perIssuePct: 10 } }).tokenBudget, { perIssuePct: 10, maxRounds: 3 });
  });
  test('an invalid value throws (fail closed); a missing section means the defaults', () => {
    for (const bad of [{ perIssuePct: 0 }, { perIssuePct: 'six' }, { perIssuePct: 101 }, { maxRounds: 0 }, { maxRounds: 2.5 }, { maxRounds: 51 }, null, [], 7]) assert.throws(() => validateTokenBudget(bad), /tokenBudget/, JSON.stringify(bad));
    assert.deepEqual(validateTokenBudget(undefined), BUDGET_DEFAULTS);
  });
  test('budgetPct of the header overrides the %, only inside 1-30; the rounds stay the project value', () => {
    assert.deepEqual(budgetLimits(CFG.tokenBudget, { budgetPct: 12 }), { perIssuePct: 12, maxRounds: 3 });
    for (const own of [0, 31, 2.5, '9', undefined]) assert.equal(budgetLimits(CFG.tokenBudget, { budgetPct: own }).perIssuePct, 6, String(own));
  });
});

describe('prompt-meta: budgetPct', () => {
  const head = (v) => `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: src/a.ts\nbudget: 60\nbudgetPct: ${v}\n-->`;
  test('a number is parsed and valid in range 1-30', () => {
    const { meta, errors } = parseMeta(head('12'), wq);
    assert.deepEqual(errors, []);
    assert.equal(meta.budgetPct, 12);
    assert.deepEqual(validateMeta(meta, wq, 'en').filter((e) => /budgetPct/.test(e)), []);
  });
  test('out of range or not a number is an error in the language of the caller', () => {
    for (const v of ['0', '31', 'lots', '2.5']) {
      const { meta } = parseMeta(head(v), wq);
      assert.match(validateMeta(meta, wq, 'en').join('\n'), /budgetPct .* 1–30/, v);
    }
  });
  test('an old header without it stays valid (backward compatible)', () => assert.deepEqual(validateMeta(parseMeta(body(), wq).meta, wq, 'en').filter((e) => /budgetPct/.test(e)), []));
});

describe('spend and rounds', () => {
  test('spend = the sum of pctWeek of the issue; no row = null (not a zero); other issues and rows without pctWeek do not count', () => {
    assert.deepEqual(spendOf([row(5, 2), row(5, 1.5, { estimated: false }), row(6, 9), row(5, undefined, { pctWeek: undefined, tokensIn: 100 })], 5), { pct: 3.5, estimated: true });
    assert.deepEqual(spendOf([row(6, 9)], 5), { pct: null, estimated: false });
    assert.deepEqual(spendOf([], 5), { pct: null, estimated: false });
  });
  test('rounds = live runs of the Implementer on the issue + of the Fixer on its PR; shadow, failed and other issues do not count', () => {
    const entries = [run('i1', 'implementator', 5), run('o1', 'opravar', 40), run('o2', 'opravar', 40, { ts: iso(T0 + 1) }), run('s', 'implementator', 5, { mode: 'shadow' }), run('f', 'implementator', 5, { vysledek: 'chyba' }), run('x', 'implementator', 6), run('r', 'recenzent', 40), run('o3', 'opravar', 41)];
    assert.equal(roundsOf(entries, 5, (n) => (n === 40 ? 5 : 6)), 3);
    assert.equal(roundsOf(entries, 6, (n) => (n === 40 ? 5 : 6)), 2);
    assert.equal(roundsOf([], 5), 0);
  });
});

describe('verdict', () => {
  const v = (o) => budgetVerdict({ issue: 5, meta: {}, budget: CFG.tokenBudget, rows: [], entries: [], issueOfPr: () => null, ...o });
  test('under the limit runs', () => assert.equal(v({ rows: [row(5, 5.9)], entries: [run('a', 'implementator', 5)] }).stop, false));
  test('exactly at the limit still runs (over = more than the limit)', () => assert.equal(v({ rows: [row(5, 6)] }).stop, false));
  test('over the percentage stops, why = pct, the numbers are in the verdict', () => assert.deepEqual(v({ rows: [row(5, 4), row(5, 2.5)] }), { stop: true, why: 'pct', spent: 6.5, estimated: true, limit: 6, rounds: 0, maxRounds: 3 }));
  test('the next run after maxRounds does not start, why = rounds (the measurement may be missing)', () => {
    const entries = ['a', 'b', 'c'].map((k) => run(k, 'implementator', 5));
    assert.deepEqual(v({ entries }), { stop: true, why: 'rounds', spent: null, estimated: false, limit: 6, rounds: 3, maxRounds: 3 });
    assert.equal(v({ entries: entries.slice(0, 2) }).stop, false);
  });
  test('NO measurement never stops by the percentage (fail open only there)', () => assert.equal(v({ rows: [], entries: [run('a', 'implementator', 5)] }).stop, false));
  test('budgetPct of the header changes the limit', () => { assert.equal(v({ rows: [row(5, 8)], meta: { budgetPct: 10 } }).stop, false); assert.equal(v({ rows: [row(5, 11)], meta: { budgetPct: 10 } }).stop, true); });
  test('a raise adds N % and one round', () => {
    assert.equal(v({ rows: [row(5, 8)], raise: { pct: 5, rounds: 1 } }).stop, false);
    assert.equal(v({ entries: ['a', 'b', 'c'].map((k) => run(k, 'opravar', 40)), issueOfPr: () => 5, raise: { pct: 5, rounds: 1 } }).stop, false);
  });
});

describe('raiseOf: the answer of a person', () => {
  test('a trusted person after the stop comment raises once; a second answer waits for the next stop', () => {
    assert.deepEqual(raiseOf([stopMark(), person('continue +4 %'), person('pokračuj +9 %')], ACTORS), { pct: 4, rounds: 1, sig: 'pct=6 rounds=3' });
    assert.deepEqual(raiseOf([stopMark(), person('pokračuj +4 %'), stopMark(10, 4), person('weiter +5'), person('continue +5 %')], ACTORS), { pct: 9, rounds: 2, sig: 'pct=10 rounds=4' });
  });
  test('a stranger, a bot, an answer BEFORE the stop and a wrong number count for nothing', () => {
    assert.equal(raiseOf([stopMark(), person('pokračuj +5 %', 'stranger')], ACTORS).pct, 0);
    assert.equal(raiseOf([stopMark(), person('pokračuj +5 %', OWNER, 'Bot')], ACTORS).pct, 0);
    assert.equal(raiseOf([person('pokračuj +5 %'), stopMark()], ACTORS).pct, 0);
    for (const t of ['pokračuj +0 %', 'pokračuj 5 %', 'pokračuj +100 %', 'please continue +5 %', 'continue +5 % and more']) assert.equal(raiseOf([stopMark(), person(t)], ACTORS).pct, 0, t);
    assert.equal(raiseOf([stopMark(), person('pokračuj +5 %')], []).pct, 0);
  });
  test('no stop comment yet = sig null', () => assert.equal(raiseOf([person('hello')], ACTORS).sig, null));
});

describe('budgetStep', () => {
  test('under the limit: nothing is stopped, nothing is written, no comment is read', async () => {
    const client = fakeClient();
    const snap = { issues: [issue(5)], prs: [] };
    const r = await step({ client, snap, readRows: () => [row(5, 2)] });
    assert.equal(snap.budgetStops.size, 0); assert.deepEqual(r.lines, []); assert.deepEqual(client.writes, []);
  });
  test('over the limit: stopped, ONE comment with the numbers + the label; the next tick writes nothing again', async () => {
    const issues = { 5: { labels: ['prompt', 'prompt:pripraveno'] } }; const comments = { 5: [] };
    const client = fakeClient({ issues, comments });
    const snap = { issues: [issue(5)], prs: [] };
    await step({ client, snap });
    assert.equal(snap.budgetStops.get(5).why, 'pct');
    assert.equal(client.writes.length, 2);
    const [lab, com] = client.writes;
    assert.deepEqual(lab.body.labels, ['prompt', 'prompt:pripraveno', WAITING_LABEL]);
    assert.ok(com.body.body.startsWith(`${BUDGET_MARK} pct=6 rounds=3 -->`));
    assert.match(com.body.body, /7 % of the weekly limit \(estimate\).*limit is 6 %.*0 of 3 rounds.*continue \+N %/s);
    comments[5].push({ user: { login: 'teamwain-bot', type: 'Bot' }, body: com.body.body });
    const again = fakeClient({ issues, comments }); const snap2 = { issues: [issue(5, { labels: ['prompt', 'prompt:pripraveno', WAITING_LABEL] })], prs: [] };
    await step({ client: again, snap: snap2 });
    assert.equal(snap2.budgetStops.size, 1); assert.deepEqual(again.writes, []); // still stopped, not written twice
  });
  test('the comment is localised (cs, de) and says what to do', async () => {
    for (const [lang, re] of [['cs', /Zastavil jsem.*odhad.*pokračuj \+N %/s], ['de', /gestoppt.*Schätzung.*weiter \+N %/s]]) {
      const client = fakeClient({ issues: { 5: { labels: [] } } });
      await step({ client, snap: { issues: [issue(5)], prs: [] }, lang });
      assert.match(client.writes[1].body.body, re, lang);
    }
  });
  test('a stranger answer changes nothing; the answer of a trusted person raises the limit ONCE and removes the label', async () => {
    const mk = (extra) => ({ 5: [stopMark(), ...extra] });
    const stranger = fakeClient({ comments: mk([person('pokračuj +20 %', 'stranger')]), issues: { 5: { labels: [WAITING_LABEL] } } });
    const s1 = { issues: [issue(5, { labels: ['prompt', 'prompt:pripraveno', WAITING_LABEL] })], prs: [] };
    await step({ client: stranger, snap: s1 });
    assert.equal(s1.budgetStops.size, 1); assert.deepEqual(stranger.writes, []);
    const ok = fakeClient({ comments: mk([person('pokračuj +5 %')]), issues: { 5: { labels: ['prompt', 'prompt:pripraveno', WAITING_LABEL] } } });
    const s2 = { issues: [issue(5, { labels: ['prompt', 'prompt:pripraveno', WAITING_LABEL] })], prs: [] };
    const r = await step({ client: ok, snap: s2 }); // spent 7, limit 6 + 5 = 11
    assert.equal(s2.budgetStops.size, 0);
    assert.deepEqual(ok.writes.map((w) => w.body.labels), [['prompt', 'prompt:pripraveno']]);
    assert.match(r.lines[0], /raised by 5 %/);
    assert.ok(!s2.issues[0].labels.includes(WAITING_LABEL));
  });
  test('the raise is used up: spending over the NEW limit stops again with a new comment (new numbers), and one answer does not raise twice', async () => {
    const client = fakeClient({ comments: { 5: [stopMark(), person('pokračuj +2 %'), person('pokračuj +20 %')] }, issues: { 5: { labels: [] } } });
    const snap = { issues: [issue(5)], prs: [] };
    await step({ client, snap, readRows: () => [row(5, 9)] }); // limit 6 + 2 = 8 < 9
    assert.equal(snap.budgetStops.get(5).limit, 8);
    assert.ok(client.writes.at(-1).body.body.startsWith(`${BUDGET_MARK} pct=8 rounds=4 -->`));
  });
  test('a stop by rounds works without any measurement and says "not measured"', async () => {
    const client = fakeClient({ issues: { 5: { labels: [] } } });
    const snap = { issues: [issue(5)], prs: [] };
    await step({ client, snap, readRows: () => [], entries: ['a', 'b', 'c'].map((k) => run(k, 'implementator', 5)) });
    assert.equal(snap.budgetStops.get(5).why, 'rounds');
    assert.match(client.writes[1].body.body, /not measured.*3 of 3 rounds.*maximum number of rounds/s);
  });
  test('shadow (no write): stopped in the snapshot, a line, no GitHub write', async () => {
    const client = fakeClient(); const snap = { issues: [issue(5)], prs: [] };
    const r = await step({ client, snap, write: false });
    assert.equal(snap.budgetStops.size, 1); assert.deepEqual(client.writes, []); assert.match(r.lines[0], /would write the comment/);
  });
  test('a failed write stays stopped (fail closed) and is a line, never an exception', async () => {
    const snap = { issues: [issue(5)], prs: [] };
    const r = await step({ client: fakeClient({ failWrites: true }), snap });
    assert.equal(snap.budgetStops.size, 1); assert.match(r.lines[0], /write failed \(HTTP 500\)/);
  });
  test('unreadable comments: stays stopped (no raise can be known)', async () => {
    const snap = { issues: [issue(5)], prs: [] };
    await step({ client: { paginate: async () => { throw new Error('boom'); }, call: async () => ({}) }, snap });
    assert.equal(snap.budgetStops.size, 1);
  });
  test('no measurement (empty / unreadable usage ledger) stops nothing by the percentage; an unreadable file is a line', async () => {
    const snap = { issues: [issue(5)], prs: [] };
    const r = await step({ client: fakeClient(), snap, readRows: () => { throw new Error('symlink'); } });
    assert.equal(snap.budgetStops.size, 0); assert.match(r.lines[0], /cannot be read \(symlink\)/);
  });
  test('an INVALID configuration stops every issue and writes nothing (fail closed)', async () => {
    const client = fakeClient(); const snap = { issues: [issue(5), issue(6)], prs: [] };
    const r = await step({ client, snap, cfg: { tokenBudget: { perIssuePct: -1 } }, readRows: () => [] });
    assert.deepEqual([...snap.budgetStops.keys()], [5, 6]); assert.deepEqual(client.writes, []); assert.match(r.lines[0], /invalid configuration/);
  });
  test('the writer is closed: a comment without the mark and a bad number are refused', async () => {
    const w = budgetWriter(fakeClient());
    assert.throws(() => w.comment(5, 'free text'), /forbidden comment/);
    assert.throws(() => w.read(0), /invalid issue number/);
  });
});

describe('the selection respects the stops', () => {
  const stops = new Map([[5, { stop: true, why: 'pct', spent: 7, estimated: true, limit: 6, rounds: 1, maxRounds: 3 }]]);
  const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
  const full = (number, lbls) => {
    const b = [`<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: src/a.ts\nbudget: 60\n-->`, '', '# název', 'MODEL: Sonnet', '', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
    const rev = { id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-11-05T08:00:00Z', updated_at: '2026-11-05T08:00:00Z', body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') };
    return { number, state: 'open', body: b, labels: lbls, author_association: 'OWNER', user: { login: OWNER }, comments: [rev] };
  };
  const NOW5 = new Date('2026-11-05T10:00:00Z'); const SHA = 'a'.repeat(40);
  const cfg = { ...loadDispatch(), revize: undefined, repo: REPO, language: 'en' };
  const ctx = { cfg, wq, repair, labels: { blocked: 'ship-blocked', ready: 'ready-to-ship', hotfix: 'hotfix', needsRebase: 'needs-rebase' }, releaseLabels: { hotfix: 'hotfix' }, actors: ACTORS, train: trainConfig() };
  const snapOf = (over) => ({ now: NOW5, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW5.toISOString() }, ...over });
  test('the Implementer does not take a stopped issue (a note says why); the same issue without the stop is a candidate', () => {
    const snap = snapOf({ issues: [full(5, ['prompt', 'prompt:pripraveno'])] });
    assert.deepEqual(implementatorCandidates(snap, ctx).candidates.map((c) => c.target), [5]); // mutation: without budgetStops it starts
    const r = implementatorCandidates({ ...snap, budgetStops: stops }, ctx);
    assert.deepEqual(r.candidates, []);
    assert.equal(r.notes[0].kind, 'rozpocet'); assert.match(r.notes[0].text, /#5: budget used up .*7 % of 6 %.*1\/3 rounds/);
  });
  test('a Fixer run for a PR that refers to a stopped issue does not start; the other PRs go on', () => {
    const mkPr = (number, refs) => ({ number, draft: true, title: 'T', body: `Refs #${refs}`, labels: ['ship-blocked'], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-05T08:30:00Z', comments: [], files: ['src/a.ts'], risk: 'A', statuses: [] });
    const base = snapOf({ issues: [full(5, ['prompt', 'prompt:bezi']), full(6, ['prompt', 'prompt:bezi'])], prs: [mkPr(40, 5), mkPr(41, 6)] });
    const fixers = (r) => r.candidates.filter((c) => c.druh === 'opravar').map((c) => c.target).sort();
    assert.deepEqual(fixers(selectWork(base, ctx)), [40, 41]);
    const cut = selectWork({ ...base, budgetStops: stops }, ctx);
    assert.deepEqual(fixers(cut), [41]);
    assert.ok(cut.notes.some((n) => n.kind === 'rozpocet' && n.target === 5));
  });
});

describe('main: the step is wired into the tick', () => {
  test('stav over a stopped issue shows the note (usage ledger next to the dispatch ledger), writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'budget-main-'));
    const ledger = join(dir, 'l.jsonl');
    writeFileSync(join(dir, 'usage-ledger.jsonl'), `${JSON.stringify({ issue: 5, role: 'implementator', model: 'sonnet', pctWeek: 9, estimated: true, ts: new Date().toISOString() })}\n`);
    const gh = fakeGithub({ issues: { 5: { state: 'open', labels: ['prompt', 'prompt:pripraveno'], body: body(), author_association: 'OWNER', user: { login: OWNER } } } });
    const c = loadDispatcherContext(FIXTURE_PROJECT, { repair }); for (const k of Object.keys(c.files)) c.files[k] = join(dir, `${k}.json`);
    const out = [];
    const code = await main(['stav', '--ledger', ledger], { root: FIXTURE_PROJECT, write: (s) => out.push(s), env: {}, deps: { ctx: c, adapters: { notify: { send: async () => ({ sent: true }) }, sessions: { fire: async () => ({ fired: true }) } }, check: () => ({ ok: true }), daemon: null, makeClient: () => ghClient({ token: 't', repo: REPO, fetchImpl: gh.fetchImpl, retries: 0 }) } });
    assert.equal(code, 0);
    assert.ok(gh.calls.every((x) => x.method === 'GET'), 'stav only reads');
    assert.match(out.join("\n"), /• rozpocet #5/);
  });
});
