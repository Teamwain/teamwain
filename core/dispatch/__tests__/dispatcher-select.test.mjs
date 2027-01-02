// Ported from <upstream> scripts/ops/__tests__/dispatcher.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the groups (a) work selection per kind, (b) model, (k) guards of the Opus-only paths,
// (l) Reviewer B with a code, plus the tick tests of #944 / V35 (T2z-DOLADENI-PARITA-JMENA, docs/rozhodnuti/T2z-doladeni.md). Titles are the upstream ones (the parity tool matches them).
// Port change: the sample project's data (work-helpers.mjs); paths of the sample (`src/..`, `core/approval/..` = an Opus-only path of the sample work queue); the owner is the fixture actor; the Routine start is a stub.
// No network, no real clock.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baseModel, escalate, opusPaths, routineFor } from '../dispatch-model.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { selectWork } from '../dispatch-work.mjs';
import { appendLedgerEntry, readLedger } from '../dispatch-ledger.mjs';
import { runTick, stavText } from '../dispatcher-tick.mjs';
import { MAX_WORKFLOW_PRS_PER_WINDOW } from '#core/train/workflows-path.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, labels, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO }; // the revision is tested in dispatch-revize.test.mjs
const paths = opusPaths(cfg, wq);
const train = trainConfig();
const NOW = new Date('2026-11-05T10:00:00Z');
const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const FORBIDDEN = 'core/approval/x.mjs'; // an Opus-only path (opusOnlyTouches) of the sample work queue
const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];

function issueBody({ model = 'sonnet', touches = 'src/a.ts', extra = '' } = {}) {
  const head = `label: X\nmodel: ${model}\npriority: 2\nrisk: A\ntouches: ${touches}\nbudget: 60${model === 'opus' ? '\nmodelReason: test' : ''}`;
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', `MODEL: ${model === 'opus' ? 'Opus' : 'Sonnet'}`, extra, ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
}
const review = (b) => ({ id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-11-05T08:00:00Z', updated_at: '2026-11-05T08:00:00Z', body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') });
const issue = (number, opts = {}, lbls = ['prompt', 'prompt:pripraveno']) => { const b = issueBody(opts); return { number, state: 'open', body: b, labels: lbls, author_association: 'OWNER', user: { login: OWNER }, comments: [review(b)] }; };
const owner = (body, at = '2026-11-05T09:00:00Z') => ({ user: { login: OWNER }, body, created_at: at, updated_at: at });
const pr = (number, over = {}) => ({
  number, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-05T08:30:00Z',
  comments: [owner('## REPORT pro Chat\n…')], files: ['src/a.ts'], risk: 'A', statuses: [], ...over,
});
const snapOf = (over = {}) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() }, ...over });
const okSecret = () => ({ ok: true, tokenMtime: 1 });
const ctx = { cfg, wq, repair, labels, releaseLabels, actors: ACTORS, train };
const sel = (snap, extra = {}) => selectWork(snap, { ...ctx, ...extra });
/** One tick with a stub of the Routine start. */
const tick = (o) => runTick({ entries: [], cfg, wq, now: NOW, paths, releaseLabels, train, repair, actors: ACTORS, readSecret: okSecret, fire: async () => assert.fail('fire se nesmí volat'), mode: 'shadow', ...o });

describe('(a) výběr práce pro každý druh', () => {
  test('implementátor: připravené issue OWNER s platnou revizí; opusOnlyTouches = kandidát forbidden → Opus (#999, #1127); issue s otevřeným PR ne', () => {
    const w = sel(snapOf({ issues: [issue(1, { touches: 'src/x.mjs' }), issue(2, { touches: FORBIDDEN }), issue(3, { touches: 'src/z.ts' })], prs: [pr(50, { body: 'Refs #3', comments: [] })] }));
    const impl = w.candidates.filter((c) => c.druh === 'implementator');
    assert.deepEqual(impl.map((c) => c.target).sort(), [1, 2]);
    const f = impl.find((c) => c.target === 2);
    assert.equal(f.forbidden, true);
    assert.equal(impl.find((c) => c.target === 1).forbidden, undefined);
    assert.equal(baseModel(f, { wq, paths }), 'opus');
    assert.equal(baseModel(impl.find((c) => c.target === 1), { wq, paths }), 'sonnet', 'a path outside the Opus-only paths = Sonnet (#1127)');
    assert.equal(w.notes.some((n) => n.kind === 'ceka-na-filipa'), false);
    assert.ok(w.notes.some((n) => n.kind === 'ma-pr' && n.target === 3));
  });
  test('implementátor forbidden: s otevřeným PR, cizí autor nebo bez revize → ne (okolí se kontroluje dál)', () => {
    const own = sel(snapOf({ issues: [issue(2, { touches: FORBIDDEN })], prs: [pr(50, { body: 'Refs #2', comments: [] })] }));
    assert.equal(own.candidates.filter((c) => c.druh === 'implementator').length, 0);
    const foreign = { ...issue(2, { touches: FORBIDDEN }), author_association: 'CONTRIBUTOR' };
    const w = sel(snapOf({ issues: [foreign] }));
    assert.equal(w.candidates.length, 0);
    assert.ok(w.notes.some((n) => n.kind === 'nespustitelne' && n.target === 2));
  });
  test('implementátor: kolize touches s otevřeným PR jiného issue → ne', () => {
    const w = sel(snapOf({ issues: [issue(1, { touches: 'src/a.ts' }), issue(9, { touches: 'src/a.ts' }, ['prompt', 'prompt:review'])], prs: [pr(50, { body: 'Refs #9', comments: [] })] }));
    assert.equal(w.candidates.length, 0);
    assert.ok(w.notes.some((n) => n.kind === 'kolize-pr'));
  });
  test('recenzent: A s čerstvým REPORTem; bez REPORTu, ready / ship-blocked / needs-human, ne-draft, bez Refs → ne', () => {
    const w = sel(snapOf({ prs: [pr(10), pr(11, { comments: [] }), pr(12, { labels: ['ship-blocked'] }), pr(13, { draft: false }), pr(14, { body: 'x' }), pr(15, { comments: [owner('## REPORT pro Chat', '2026-11-05T08:00:00Z')] })] }));
    assert.deepEqual(w.candidates.filter((c) => c.druh === 'recenzent').map((c) => c.target), [10]);
  });
  test('recenzent B: bez značky chat-ok se nespouští (jen poznámka); s platnou značkou pro hlavu ano', () => {
    const noOk = sel(snapOf({ prs: [pr(20, { risk: 'B' })] }));
    assert.equal(noOk.candidates.length, 0);
    assert.ok(noOk.notes.some((n) => n.kind === 'ceka-na-chat'));
    const ok = sel(snapOf({ prs: [pr(21, { risk: 'B', comments: [owner('## REPORT pro Chat'), owner(`## RECENZE — OK\n<!-- chat-ok:${SHA} -->`, '2026-11-05T09:30:00Z')] })] }));
    assert.deepEqual(ok.candidates.map((c) => [c.druh, c.risk]), [['recenzent', 'B']]);
    const stale = sel(snapOf({ prs: [pr(22, { risk: 'B', comments: [owner('## REPORT pro Chat'), owner(`## RECENZE — OK\n<!-- chat-ok:${SHA2} -->`)] })] }));
    assert.equal(stale.candidates.length, 0, 'a mark for another SHA does not count');
  });
  test('recenzent: recenze pro hlavu už je → ne', () => {
    const w = sel(snapOf({ prs: [pr(30, { comments: [owner('## REPORT pro Chat'), owner(`## RECENZE — oprav\n<!-- recenzent:${SHA} -->`, '2026-11-05T09:10:00Z')] })] }));
    assert.equal(w.candidates.filter((c) => c.druh === 'recenzent').length, 0);
  });
  test('opravář: ship-blocked, nebo RECENZE — oprav pro hlavu; needs-human / opravar-2 ne; dorovnání: needs-rebase', () => {
    const fix = owner(`## RECENZE — oprav\n<!-- recenzent:${SHA} -->`, '2026-11-05T09:10:00Z');
    const w = sel(snapOf({ prs: [pr(40, { labels: ['ship-blocked'], comments: [] }), pr(41, { comments: [fix] }), pr(42, { labels: ['ship-blocked', 'needs-human'] }), pr(43, { labels: ['ship-blocked', 'opravar-2'] }), pr(44, { labels: ['needs-rebase'], comments: [] })] }));
    assert.deepEqual(w.candidates.filter((c) => c.druh === 'opravar').map((c) => c.target).sort(), [40, 41]);
    assert.deepEqual(w.candidates.filter((c) => c.druh === 'dorovnani').map((c) => c.target), [44]);
  });
  test('fork a cvičné PR se neberou nikdy', () => {
    const w = sel(snapOf({ prs: [pr(60, { head: { sha: SHA, repoFull: 'cizi/fork' }, labels: ['ship-blocked'] }), pr(469, { labels: ['needs-rebase'] })] }));
    assert.equal(w.candidates.length, 0);
  });
  test('kapitán neběžel > 2 h a čeká ready-to-ship → poznámka', () => {
    const w = sel(snapOf({ captain: { readyCount: 1, lastRunAt: '2026-11-05T07:00:00Z' } }));
    assert.ok(w.notes.some((n) => n.kind === 'kapitan'));
  });
});

describe('(b) model', () => {
  test('opravář: bezpečnostní cesta → opus; jinak sonnet; opravar-1 nebo hotfix → opus', () => {
    assert.equal(baseModel({ druh: 'opravar', files: [FORBIDDEN] }, { paths }), 'opus');
    assert.equal(baseModel({ druh: 'opravar', files: ['src/a.ts'] }, { paths }), 'sonnet');
    assert.equal(baseModel({ druh: 'opravar', files: ['src/a.ts'], secondAttempt: true }, { paths }), 'opus');
    assert.equal(baseModel({ druh: 'opravar', files: ['src/a.ts'], hotfix: true }, { paths }), 'opus');
  });
  test('implementátor forbidden → vždy opus (i hlavička sonnet / haiku), eskalace nad Opus nic (#999)', () => {
    for (const headerModel of ['sonnet', 'haiku', 'opus']) assert.equal(baseModel({ druh: 'implementator', forbidden: true, headerModel, touches: [FORBIDDEN] }, { wq, paths }), 'opus', headerModel);
    assert.equal(escalate('opus', 2, cfg), null, 'no downgrade and no further tier');
    assert.equal(baseModel({ druh: 'implementator', forbidden: true, headerModel: 'sonnet' }, { wq: { limits: { day: {} } }, paths }), null, 'without the table: fail closed');
  });
  test('implementátor: opusPaths → opus, jinak sonnet i pro hlavičku opus / haiku; recenzent B → opus', () => {
    assert.equal(baseModel({ druh: 'implementator', headerModel: 'haiku', touches: ['src/a.ts'] }, { wq, paths }), 'sonnet');
    assert.equal(baseModel({ druh: 'implementator', headerModel: 'opus', touches: ['src/a.ts'] }, { wq, paths }), 'sonnet', 'relabelled: Opus only for the Opus-only paths');
    assert.equal(baseModel({ druh: 'implementator', headerModel: 'sonnet', touches: ['CLAUDE.md'] }, { wq, paths }), 'opus');
    assert.equal(baseModel({ druh: 'recenzent', risk: 'B' }), 'opus');
  });
  test('eskalace po 2 neúspěších o stupeň; nad opusem nic; Routine jiného modelu není povolena', () => {
    assert.equal(escalate('sonnet', 1, cfg), 'sonnet');
    assert.equal(escalate('sonnet', 2, cfg), 'opus');
    assert.equal(escalate('opus', 2, cfg), null);
    assert.equal(routineFor('dorovnani', 'opus', cfg), null);
    assert.equal(routineFor('recenzent', 'opus', cfg, { risk: 'B' }), 'recenzent-b');
    assert.equal(routineFor('recenzent', 'opus', cfg), null, 'a reviewer without a risk = nothing (#1017)');
    for (const [k, r] of Object.entries(cfg.routines)) assert.equal(routineFor(r.druh, r.model, cfg, { risk: r.riziko ?? null }), r.enabled === false ? null : k);
  });
});

describe('#944 recenze: evidence hned po /fire, výjimka při čtení tokenu, náhrada Routine, stav', () => {
  test('výjimka po úspěšném /fire → řádek v evidenci existuje a další tick stejný klíč nespouští', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'disp-append-')), 'ledger.jsonl');
    const persist = (e) => appendLedgerEntry(file, e);
    const fired = [];
    const boom = async (routine, sec, n) => { fired.push(n); if (fired.length === 2) throw new Error('crash after the first start'); return { http: 200, vysledek: 'ceka' }; };
    const snap = snapOf({ prs: [pr(10), pr(11)] });
    await assert.rejects(tick({ snap, mode: 'live', fire: boom, persist }));
    const saved = readLedger(file);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].vysledek, 'ceka');
    const first = saved[0].target;
    const again = [];
    await tick({ snap, entries: saved, mode: 'live', fire: async (routine, sec, n) => { again.push(n); return { http: 200, vysledek: 'ceka' }; }, persist });
    assert.equal(again.includes(first), false, 'an already started key must not start again');
    assert.equal(readLedger(file).filter((e) => e.target === first).length, 1);
  });
  test('výjimka při čtení tokenu Routine → Routine přeskočena, tick nepadá', async () => {
    const t = await tick({ snap: snapOf({ prs: [pr(10)] }), mode: 'live', readSecret: () => { throw new Error('EACCES'); }, fire: async () => assert.fail('bez tokenu žádný /fire') });
    assert.equal(t.fired, 0);
    assert.ok(t.lines.some((l) => /token nejde přečíst/.test(l)));
  });
  test('V35: Routine bez tokenu → náhrada (dorovnani-haiku → dorovnani); obě bez tokenu → přeskočeno', async () => {
    const snap = snapOf({ prs: [pr(44, { labels: ['needs-rebase'], comments: [] })] });
    const fired = [];
    const t = await tick({ snap, mode: 'live', fire: async (routine) => { fired.push(routine); return { http: 200, vysledek: 'ceka' }; }, readSecret: (k) => (k === 'dorovnani-haiku' ? { ok: false, reason: 'token nejde přečíst' } : { ok: true, tokenMtime: 1 }) });
    const none = await tick({ snap, mode: 'live', readSecret: () => ({ ok: false, reason: 'token nejde přečíst' }), fire: async () => assert.fail('bez tokenu žádný /fire') });
    assert.deepEqual([fired, t.entries.at(-1).routine, none.fired], [['dorovnani'], 'dorovnani', 0]);
  });
  test('stav: důvod poznámky (text ≤ 90 znaků) jen u druhů bez textu z GitHubu; `bez START` z hlídače (#1092)', () => {
    const notes = [{ kind: 'ma-pr', target: 5, text: `#5: už má otevřené PR #7 ${'x'.repeat(200)}` }, { kind: 'nejde-overit-velke-touches', target: 8, text: '#8: TAJNY-NAZEV' }, { kind: 'neznamy', target: 9, text: 'TAJNY-TEXT' }];
    const out = stavText({ mode: 'shadow', entries: [], candidates: [], notes, now: NOW, cap: 3, noStart: [{ target: 1092 }, { target: 5 }] });
    assert.match(out, /^• ma-pr: #5: už má otevřené PR #7 x+$/m);
    assert.ok(out.split('\n').find((l) => l.startsWith('• ma-pr')).length <= 90 + '• ma-pr: '.length);
    assert.match(out, /• nejde-overit-velke-touches #8$/m);
    assert.match(out, /• neznamy #9$/m);
    assert.equal(out.includes('TAJNY'), false);
    assert.match(out, /^bez START: #1092, #5$/m);
    assert.equal(stavText({ mode: 'shadow', entries: [], candidates: [], notes: [], now: NOW, cap: 3 }).includes('bez START'), false);
  });
  test('stavText nese řádky stání (stalls)', () => {
    const out = stavText({ mode: 'shadow', entries: [], candidates: [], notes: [], now: NOW, cap: 3, stalls: ['⏸️ stojí: PR #7 je blokované'] });
    assert.ok(out.includes('⏸️ stojí: PR #7 je blokované'));
  });
  test('(h) maxInFlight: 5 běžících issue → nic dalšího', async () => {
    // port: the cap of the sample project is `limits.maxParallelSessions` (3), the upstream value 5 is the project's data
    const cap = wq.limits.maxParallelSessions;
    const bezi = Array.from({ length: cap }, (_, k) => issue(k + 1, { touches: `src/x${k + 1}.ts` }, ['prompt', 'prompt:bezi']));
    const t = await tick({ snap: snapOf({ issues: [...bezi, issue(9, { touches: 'src/x9.ts' })] }), mode: 'live', fire: async () => assert.fail('strop souběhu') });
    assert.equal(t.fired, 0);
    assert.match(t.lines.join('\n'), new RegExp(`běží už ${cap} session`));
  });
});

// DISPECER-AUTO-1 (#999): paths only for Opus (#1127: opusOnlyTouches) run automatically - the guards (1)-(8) must not change.
describe('(k) pojistky u cest jen pro Opus (#999, #1127)', () => {
  const forb = () => issue(2, { touches: FORBIDDEN });
  const fireOk = (seen) => async (routine, sec, n) => { seen.push(n); return { http: 200, vysledek: 'ceka' }; };
  test('🟢 live → implementator-opus s payloadem #N; 🟡 (priorita 2) / 🔴 / ⛔ → nic', async () => {
    const seen = [];
    const t = await tick({ snap: snapOf({ issues: [forb()] }), mode: 'live', fire: fireOk(seen), stage: '🟢' });
    assert.deepEqual(seen, [2]);
    assert.equal(t.entries.at(-1).routine, 'implementator-opus');
    for (const stage of ['🟡', '🔴', '⛔']) {
      const r = await tick({ snap: snapOf({ issues: [forb()] }), mode: 'live', fire: async () => assert.fail(`fire ve ${stage}`), stage });
      assert.equal(r.fired, 0, stage);
    }
  });
  test('(1)+(3) implementator.md: NIKDY 4 (neslučuj, ready-to-ship ne, nenasazuj) a draft PR beze změny', () => {
    // port: the Routine instruction is the template templates/cs/routines/implementator.md (placeholders {{labels.ready}}, {{defaultBranch}})
    const t = readFileSync(new URL('../../../templates/cs/routines/implementator.md', import.meta.url), 'utf8');
    assert.match(t, /4\. Neslučuj, nedávej `\{\{labels\.ready\}\}` ani jiný štítek PR, nenasazuj/);
    assert.match(t, /\*\*draft PR\*\* s base `\{\{defaultBranch\}\}`/);
    assert.doesNotMatch(t, /spouští je člověk/);
    assert.match(t, /jen jako Routine Opus s `N` od Dispečera/);
  });
  test('(2) Recenzent B dál jen s chat-ok:<SHA>', () => {
    const w = sel(snapOf({ issues: [forb()], prs: [pr(20, { risk: 'B', body: 'Refs #9' })] }));
    assert.equal(w.candidates.some((c) => c.druh === 'recenzent'), false);
    assert.ok(w.notes.some((n) => n.kind === 'ceka-na-chat'));
  });
  test('(4) workflow PR: kapitán max 1 za okno; (7) tapPaths beze změny', () => {
    assert.equal(MAX_WORKFLOW_PRS_PER_WINDOW, 1);
    assert.ok(Array.isArray(train.riskB?.tapPaths) && train.riskB.tapPaths.includes('src/index.ts'), 'the tap paths are the data of the train (sample: src/index.ts)');
  });
  test('(6) strop souběhu platí i pro forbidden; (8) dedupe klíče → jedno spuštění', async () => {
    const cap = wq.limits.maxParallelSessions;
    const bezi = Array.from({ length: cap }, (_, k) => issue(k + 3, { touches: `src/x${k + 3}.ts` }, ['prompt', 'prompt:bezi']));
    const full = await tick({ snap: snapOf({ issues: [...bezi, forb()] }), mode: 'live', fire: async () => assert.fail('strop'), stage: '🟢' });
    assert.equal(full.fired, 0);
    const seen = [];
    const t = await tick({ snap: snapOf({ issues: [forb()] }), mode: 'live', fire: fireOk(seen), stage: '🟢' });
    await tick({ snap: snapOf({ issues: [forb()] }), entries: t.entries, mode: 'live', fire: fireOk(seen), stage: '🟢' });
    assert.deepEqual(seen, [2]);
  });
});

// VETO-B2-3 (#1008): selection of Reviewer B with a code - tap unchanged (chat-ok), veto without chat-ok only with a veto plan and an allowed code.
describe('(l) Recenzent B s kódem (#1008)', () => {
  const tap = { ...train, riskB: { ...train.riskB, mode: 'tap' } };
  const veto = { ...train, riskB: { ...train.riskB, mode: 'veto' } };
  const chatOk = owner(`## RECENZE — OK\n<!-- chat-ok:${SHA} -->`, '2026-11-05T09:30:00Z');
  const pick = (prs, t, allowed = () => true) => sel(snapOf({ prs }), { train: t, codeAllowed: allowed });
  test('tap: bez chat-ok nic ani s vetoPlanOk; s chat-ok + vetoPlanOk → kod (stínový podpis); bez vetoPlanOk bez kódu', () => {
    assert.ok(pick([pr(20, { risk: 'B', vetoPlanOk: true })], tap).notes.some((n) => n.kind === 'ceka-na-chat'));
    const c = pick([pr(21, { risk: 'B', vetoPlanOk: true, comments: [owner('## REPORT pro Chat'), chatOk] })], tap).candidates;
    assert.deepEqual(c.map((x) => [x.target, x.kod, x.sha, x.chatOk]), [[21, true, SHA, true]]);
    assert.equal(pick([pr(22, { risk: 'B', comments: [owner('## REPORT pro Chat'), chatOk] })], tap).candidates[0].kod, undefined);
  });
  test('veto: vetoPlanOk + codeAllowed → kandidát bez chat-ok s kódem; codeAllowed false / vetoPlanOk false → ceka-na-chat', () => {
    const c = pick([pr(23, { risk: 'B', vetoPlanOk: true })], veto).candidates;
    assert.deepEqual(c.map((x) => [x.target, x.kod, x.chatOk]), [[23, true, false]]);
    for (const w of [pick([pr(24, { risk: 'B', vetoPlanOk: true })], veto, () => false), pick([pr(25, { risk: 'B', vetoPlanOk: false })], veto), pick([pr(26, { risk: 'B' })], veto)]) {
      assert.equal(w.candidates.length, 0);
      assert.ok(w.notes.some((n) => n.kind === 'ceka-na-chat'));
    }
    assert.equal(pick([pr(27, { risk: 'A', vetoPlanOk: true })], veto).candidates[0].kod, undefined, 'risk A never gets a code');
  });
});
