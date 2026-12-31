// Ported from <upstream> scripts/ops/__tests__/dispatch-scenarios.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); parity notes in work-helpers.mjs, T2l2 changes in docs/rozhodnuti/T2l2-vyber-prace.md
// Ported: the order-independence scenarios, the #986 criterion and the key cue, the label step in every order (labelStep itself, not runTick), the collisions with an open PR (DLUH-114) and the Opravář key.
// Not ported (they run the tick of the Dispatcher: runTick / stavText): #1139 separate caps, DLUH-173 unclaimed runs, the runTick variants of #1068 → #117 (docs/testy-parita-vynechano.json).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { opusPaths } from '../dispatch-model.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { selectWork, gateWorthy, opravarCandidates as cands } from '../dispatch-work.mjs';
import { keyBlocked } from '../dispatch-ledger.mjs';
import { labelStep } from '../label-step.mjs';
import { ACTORS, OWNER, REPO, labels, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const ctx = { cfg, wq, repair, labels, releaseLabels, actors: ACTORS };
const NOW = new Date('2026-11-06T18:00:00Z');
const T0 = Date.parse('2026-11-06T09:00:00Z');
const X = 'c'.repeat(40);

/** Všechna pořadí pole (n ≤ 6). */
const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
/** Pořadí, která dodrží omezení [před, po] (fakta, která v realitě pořadí mají — např. REPORT Dorovnání až po schválení). */
const orders = (events, before = []) => perms(events).filter((o) => before.every(([a, b]) => o.indexOf(a) < o.indexOf(b)));

/**
 * Snímek PR po událostech v daném pořadí. Událost dostane čas T0 + (i + 1) min a id = i + 1.
 * `merge` = merge masteru (nová H, X zůstává reálnou hlavou); `push` = nová vlastní hlava (reálná hlava i datum se mění, #1027);
 * ostatní události píší komentář vlastníka pro tehdejší hlavu.
 */
function snapAfter(order, { number = 986, risk = 'B', labels = [], draft = true, strict = false } = {}) {
  let heads = [X];
  let pushAt = null;
  const comments = [];
  const issueReports = [];
  const at = (i) => new Date(T0 + (i + 1) * 60_000).toISOString();
  order.forEach((ev, i) => {
    const c = (body) => ({ id: i + 1, user: { login: OWNER }, body, created_at: at(i), updated_at: at(i) });
    const h = heads.at(-1);
    if (ev === 'merge') heads.push((i + 1).toString(16).padStart(40, 'e'));
    else if (ev === 'push') { heads = [(i + 1).toString(16).padStart(40, 'd')]; pushAt = at(i); }
    else if (ev === 'report') comments.push(c('## REPORT pro Chat — Issue #1\n…'));
    else if (ev === 'issueReport') issueReports.push(c(`## REPORT pro Chat — PR #${number}\n…`));
    else if (ev === 'chatok') comments.push(c(`## RECENZE — OK (Chat, riziko B) — hlava \`${h.slice(0, 7)}\`\n\n<!-- chat-ok:${h} -->`));
    else if (ev === 'reviewB') comments.push(c(`## RECENZE — riziko B, review dělá Chat\n\n<!-- recenzent:${h} -->`));
    else if (ev === 'needsChat') comments.push(c(`## RECENZE — potřebuje Chat\n\n<!-- recenzent:${h} -->`));
    else if (ev === 'approved') comments.push(c(`## RECENZE — schváleno (riziko A)\n\n<!-- recenzent:${h} -->`));
    else if (ev === 'dorovnaniReport') comments.push(c('## REPORT pro Chat — Dorovnání\n…'));
    else throw new Error(`neznámá událost ${ev}`);
  });
  const H = heads.at(-1);
  // strikt = chování před #1004: jen [H], datum H (merge masteru = čas posledního merge).
  const lastMerge = Math.max(order.lastIndexOf('merge'), order.lastIndexOf('push'));
  const pr = {
    number, draft, title: 'T', body: 'Refs #1', labels, head: { sha: H, repoFull: REPO }, risk, statuses: [], files: ['src/x.ts'], comments, issueReports,
    acceptShas: strict ? [H] : [...heads].reverse(), headDate: strict && lastMerge >= 0 ? at(lastMerge) : pushAt ?? new Date(T0).toISOString(),
  };
  return { now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs: [pr], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } };
}

const sig = (w) => ({
  candidates: w.candidates.map((c) => `${c.druh}#${c.target}:${c.risk ?? ''}${c.relabel ? ':vrat-stitek' : ''}`).sort(),
  notes: w.notes.map((n) => `${n.kind}#${n.target}`).sort(),
});

// [název, události, omezení pořadí, volby PR, očekávání]
const SCENARIOS = [
  ['#986: merge masteru po chat-ok pro X a recenzi B, REPORT starší než H', ['report', 'chatok', 'reviewB', 'merge'], [['report', 'reviewB']], {}, { candidates: ['recenzent#986:B'], notes: [] }],
  ['#980 (vzor): chat-ok před i po recenzi B, dva merge masteru', ['report', 'chatok', 'reviewB', 'merge', 'merge'], [['report', 'reviewB']], { number: 980 }, { candidates: ['recenzent#980:B'], notes: [] }],
  ['#971 (vzor): riziko A, REPORT a merge masteru, bez recenze', ['report', 'merge', 'merge'], [], { number: 971, risk: 'A' }, { candidates: ['recenzent#971:A'], notes: [] }],
  ['#942 (vzor): REPORT jen v issue, merge masteru, chat-ok', ['issueReport', 'merge', 'chatok'], [], { number: 942 }, { candidates: ['recenzent#942:B'], notes: [] }],
  ['riziko B bez chat-ok: jen poznámka, nic se nespouští', ['report', 'merge', 'reviewB'], [['report', 'reviewB']], {}, { candidates: [], notes: ['ceka-na-chat#986'] }],
  ['štítek sundaný bez nové hlavy + REPORT Dorovnání po schválení (A) → vrať štítek', ['report', 'approved', 'merge', 'dorovnaniReport'], [['report', 'approved'], ['approved', 'dorovnaniReport']], { number: 990, risk: 'A' }, { candidates: ['recenzent#990:A:vrat-stitek'], notes: [] }],
  ['schváleno, štítek sundaný, bez nového REPORTu → nic (ruční sundání vlastníkem se nepřebije)', ['report', 'approved', 'merge'], [['report', 'approved']], { number: 991, risk: 'A' }, { candidates: [], notes: [] }],
  ['vrať štítek u B bez chat-ok → jen poznámka', ['report', 'approved', 'merge', 'dorovnaniReport'], [['report', 'approved'], ['approved', 'dorovnaniReport']], { number: 992 }, { candidates: [], notes: ['ceka-na-chat#992'] }],
  // #1027 (recenze bod 4): nová vlastní hlava po chat-ok, needs-human, ship-blocked.
  ['push nové hlavy (ne merge) po chat-ok a recenzi B → nic (chat-ok i REPORT patří staré hlavě)', ['report', 'chatok', 'reviewB', 'push'], [['report', 'reviewB'], ['report', 'push'], ['chatok', 'push'], ['reviewB', 'push']], { number: 994 }, { candidates: [], notes: [] }],
  ['needs-human → nic, ani s chat-ok a merge masteru', ['report', 'chatok', 'reviewB', 'merge'], [['report', 'reviewB']], { number: 995, labels: ['needs-human'] }, { candidates: [], notes: [] }],
  ['ship-blocked → jen Opravář, Recenzent ne', ['report', 'chatok', 'reviewB', 'merge'], [['report', 'reviewB']], { number: 996, labels: ['ship-blocked'] }, { candidates: ['opravar#996:B'], notes: [] }],
  ['nedraft v konfliktu (needs-rebase, bez ready) → Dorovnání + poznámka nedraft-bez-pece', ['report', 'merge'], [], { number: 993, draft: false, labels: ['needs-rebase'] }, { candidates: ['dorovnani#993:B'], notes: ['nedraft-bez-pece#993'] }],
];

describe('dispatch-scenarios: stejný kandidát pro všechna pořadí událostí', () => {
  for (const [name, events, before, opts, expected] of SCENARIOS) {
    test(name, () => {
      const all = orders(events, before);
      assert.ok(all.length >= 1);
      for (const o of all) assert.deepEqual(sig(selectWork(snapAfter(o, opts), ctx)), expected, `pořadí: ${o.join(' → ')}`);
    });
  }
});

describe('kritérium přijetí #986 a klíč s podnětem', () => {
  const order986 = ['report', 'chatok', 'reviewB', 'merge'];
  test('#986: kandidát vznikne z chat-ok pro X; strikt (před #1004) by nevznikl', () => {
    assert.deepEqual(sig(selectWork(snapAfter(order986), ctx)).candidates, ['recenzent#986:B']);
    assert.deepEqual(sig(selectWork(snapAfter(order986, { strict: true }), ctx)).candidates, [], 'kontrola modelu: dřív PR viselo');
  });
  test('klíč = recenzent:<N>:<H>:<podnět>; nový chat-ok pro tutéž hlavu = nový klíč, stejný snímek = stejný klíč', () => {
    const k1 = selectWork(snapAfter(order986), ctx).candidates[0].key;
    const k2 = selectWork(snapAfter([...order986, 'chatok']), ctx).candidates[0].key;
    assert.match(k1, /^recenzent:986:[0-9a-f]{40}:\d+$/);
    assert.notEqual(k1, k2);
    const ledger = [{ key: `opravar:1268:${k1}`, mode: 'live', vysledek: 'beze-zmeny', ts: '2026-11-10T09:30:00Z', druh: 'opravar', target: 1268 }];
    const kb = { now: new Date('2026-11-10T10:00:00Z'), cooldownMin: 30, mode: 'live' };
    assert.ok(keyBlocked(ledger, `opravar:1268:${k1}`, kb), 'stejná recenze zůstává zablokovaná');
    assert.equal(keyBlocked(ledger, `opravar:1268:${k2}`, kb), null, 'nová recenze = nový podnět');
    assert.equal(selectWork(snapAfter(order986), ctx).candidates[0].key, k1);
  });
  // #1027 (recenze bod 2): u rizika A jde chat-ok do podnětu — jinak by klíč zůstal `<H>:<REPORT>` a byl navždy „už uspělo“.
  test('riziko A: REPORT → běh uspech → potřebuje Chat → chat-ok → nový klíč → spuštění', () => {
    const opts = { number: 997, risk: 'A' };
    const first = selectWork(snapAfter(['report'], opts), ctx).candidates;
    assert.deepEqual(first.map((c) => `${c.druh}#${c.target}`), ['recenzent#997']);
    const ledger = [{ ts: '2026-11-06T09:02:00Z', mode: 'live', druh: 'recenzent', target: 997, key: first[0].key, vysledek: 'uspech' }];
    const kb = { now: NOW, cooldownMin: 30, mode: 'live' };
    assert.equal(keyBlocked(ledger, first[0].key, kb), 'už uspělo');
    assert.deepEqual(selectWork(snapAfter(['report', 'needsChat'], opts), ctx).candidates, [], 'bez chat-ok čeká na Chat');
    const after = selectWork(snapAfter(['report', 'needsChat', 'chatok'], opts), ctx).candidates;
    assert.equal(after.length, 1);
    assert.notEqual(after[0].key, first[0].key);
    assert.match(after[0].key, /:3$/, 'podnět = id komentáře chat-ok');
    assert.equal(keyBlocked(ledger, after[0].key, kb), null, 'nový klíč se spustí');
  });
  test('generátor pořadí: omezení se dodrží a počty sedí', () => {
    assert.equal(orders(['a', 'b', 'c']).length, 6);
    assert.deepEqual(orders(['a', 'b'], [['a', 'b']]), [['a', 'b']]);
  });
});

// DLUH-1B-STITEK (#1068): chat-ok pro hlavu + rozsah OK + zelená Docs Verify + PR testy → štítek od Dispečera i ve 🔴, bez LLM (žádné /fire).

// DLUH-1B-STITEK (#1068): chat-ok pro hlavu + rozsah OK + zelená Docs Verify + PR testy → štítek od Dispečera i ve 🔴, bez LLM. Here the label step itself (upstream drove it through runTick).
describe('#1068: štítek po chat-ok skriptem ve všech pořadích', () => {
  const facts = (snap, over = {}) => { for (const p of snap.prs) Object.assign(p, { labelScope: { status: 'ok', outside: [] }, docsVerify: { count: 1, completed: true, success: true }, prTests: { count: 1, completed: true, success: true }, ...over }); return snap; };
  const fakeClient = (snap) => {
    const writes = [];
    const call = async (m, path) => { if (m === 'GET') { const p = snap.prs[0]; return { state: 'open', draft: true, head: { sha: p.head.sha }, labels: [] }; } writes.push(`${m} ${path}`); return {}; };
    return { repo: REPO, call, raw: call, paginate: async () => [], writes };
  };
  const step = (snap, c, stage) => labelStep({ client: c, snap, entries: [], now: NOW, mode: 'live', stage, write: true, repair, labels, actors: ACTORS });
  for (const stage of ['🟢', '🟡', '🔴']) {
    test(`stupeň ${stage}: report + chat-ok (libovolné pořadí) → štítek ready-to-ship, Recenzent B se při labelLive nespouští`, async () => {
      for (const o of orders(['report', 'chatok'])) {
        const snap = facts(snapAfter(o, { number: 1068 }));
        const c = fakeClient(snap);
        await step(snap, c, stage);
        assert.deepEqual(c.writes, ['POST /issues/1068/labels', 'POST /issues/1068/comments'], o.join(' → '));
        assert.deepEqual(selectWork(snap, { ...ctx, labelLive: true }).candidates.filter((x) => x.druh === 'recenzent'), [], o.join(' → '));
      }
    });
  }
  test('⛔ → nic; chybí rozsah / Docs Verify / PR testy / riziko A → nic', async () => {
    const cases = [[facts(snapAfter(['report', 'chatok'], { number: 1068 })), '⛔', {}], [facts(snapAfter(['report', 'chatok'], { number: 1068 })), '🟢', { labelScope: { status: 'unknown', outside: [] } }],
      [facts(snapAfter(['report', 'chatok'], { number: 1068 })), '🟢', { docsVerify: { count: 1, completed: true, success: false } }], [facts(snapAfter(['report', 'chatok'], { number: 1068 })), '🟢', { prTests: undefined }],
      [facts(snapAfter(['report', 'chatok'], { number: 1068, risk: 'A' })), '🟢', {}]];
    for (const [snap, stage, over] of cases) {
      facts(snap, over);
      const c = fakeClient(snap);
      await step(snap, c, stage);
      assert.deepEqual(c.writes, []);
    }
  });
});

// DLUH-114 (#1172): kolize touches s otevřeným PR respektuje `shared:` — syntetické issue a PR.
const paths = opusPaths(cfg, wq);

// DLUH-114 (#1172): kolize touches s otevřeným PR respektuje `shared:` — syntetické issue a PR (vzor `dispatcher.test.mjs`).
const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
function issueBody({ touches = 'src/a.ts', shared = '' } = {}) {
  const head = `label: X\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: ${touches}${shared ? `\nshared: ${shared}` : ''}\nbudget: 60`;
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', 'MODEL: Sonnet', '', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
}
const review = (b) => ({ id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-11-05T08:00:00Z', updated_at: '2026-11-05T08:00:00Z', body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') });
const issue = (number, opts = {}, labels = ['prompt', 'prompt:pripraveno']) => { const b = issueBody(opts); return { number, state: 'open', body: b, labels, author_association: 'OWNER', user: { login: OWNER }, comments: [review(b)] }; };
const pr = (number, over = {}) => ({
  number, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: 'a'.repeat(40), repoFull: REPO }, headDate: '2026-11-05T08:30:00Z',
  comments: [{ user: { login: OWNER }, body: '## REPORT pro Chat\n…', created_at: '2026-11-05T09:00:00Z' }], files: ['src/a.ts'], risk: 'A', statuses: [], ...over,
});
const snapOf = (over = {}) => ({ now: new Date('2026-11-05T10:00:00Z'), repo: REPO, issues: [], closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: '2026-11-05T10:00:00Z' }, ...over });

describe('DLUH-114: kolize s otevřeným PR a shared', () => {
  test('DLUH-114: kolize s otevřeným PR respektuje shared — implementatorCandidates (a) oba shared → kandidát, (b) jen jedna strana → kolize-pr, (c) jiný soubor → kolize-pr', () => {
    const DOC = 'docs/routines.md';
    const run = (mine, theirs) => {
      const w = selectWork(snapOf({ issues: [issue(1, mine), issue(9, theirs, ['prompt', 'prompt:review'])], prs: [pr(50, { body: 'Refs #9', comments: [] })] }), ctx);
      return { targets: w.candidates.filter((c) => c.druh === 'implementator').map((c) => c.target), collide: w.notes.some((n) => n.kind === 'kolize-pr' && n.target === 1) };
    };
    const a = run({ touches: DOC, shared: DOC }, { touches: DOC, shared: DOC });
    assert.deepEqual(a, { targets: [1], collide: false }, '(a) soubor v shared u obou');
    const b1 = run({ touches: DOC, shared: DOC }, { touches: DOC });
    const b2 = run({ touches: DOC }, { touches: DOC, shared: DOC });
    for (const b of [b1, b2]) assert.deepEqual(b, { targets: [], collide: true }, '(b) shared jen u jedné strany');
    const other = 'docs/other.md';
    const c = run({ touches: `${DOC}, ${other}`, shared: DOC }, { touches: `${DOC}, ${other}`, shared: DOC });
    assert.deepEqual(c, { targets: [], collide: true }, '(c) druhý společný soubor mimo shared');
  });
  test('DLUH-114: gateWorthy stejně — (d) oba shared → brána se počítá, jen jedna strana → ne', () => {
    const DOC = 'docs/routines.md';
    const worthy = (mine, theirs) => {
      const snap = snapOf({ issues: [issue(1, mine), issue(9, theirs, ['prompt', 'prompt:review'])], prs: [pr(50, { body: 'Refs #9', comments: [] })] });
      return gateWorthy(snap.issues[0], snap, { wq, stage: '🟢', paths, releaseLabels, actors: ACTORS });
    };
    assert.equal(gateWorthy(issue(1, { touches: DOC }), snapOf({ issues: [issue(1, { touches: DOC })] }), { wq, stage: '🟢', paths, releaseLabels, actors: ACTORS }), true, 'základ bez PR');
    assert.equal(worthy({ touches: DOC, shared: DOC }, { touches: DOC, shared: DOC }), true, 'shared u obou');
    assert.equal(worthy({ touches: DOC, shared: DOC }, { touches: DOC }), false, 'shared jen u issue');
    assert.equal(worthy({ touches: DOC }, { touches: DOC, shared: DOC }), false, 'shared jen u PR-issue');
    assert.equal(worthy({ touches: DOC }, { touches: DOC }), false, 'bez shared');
  });
});

// SAMOCHOD-8 (#1139): oddělené stropy souběhu — Implementátor (maxParallelSessions) a pomocníci (tick.maxParallelHelpers).

describe('opravar: klíč kandidáta nese id poslední recenze (#1282)', () => {
  const dcfg = { ...loadDispatch(), repo: REPO };
  const rep = repair;
  const dctx = { cfg: dcfg, wq, repair: rep, labels: { blocked: 'ship-blocked', ready: 'ready-to-ship', hotfix: 'hotfix' }, actors: ACTORS };
  const SHA = 'd'.repeat(40);
  const review = (id) => ({ id, user: { login: OWNER }, body: `## RECENZE — oprav\n1. ❌ x\n<!-- recenzent:${SHA} -->`, created_at: `2026-11-10T09:0${id % 10}:00Z` });
  const mk = (over) => ({ now: new Date('2026-11-10T10:00:00Z'), repo: REPO, issues: [], closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0, lastRunAt: '2026-11-10T10:00:00Z' },
    prs: [{ number: 1268, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-10T08:30:00Z', comments: [], files: ['src/a.ts'], risk: 'B', statuses: [], ...over }] });
  const keyOf = (over) => cands(mk(over), dctx).candidates[0]?.keyPart;
  test('(a) R1 → K1, nová R2 na stejné hlavě → K2 ≠ K1', () => {
    const k1 = keyOf({ comments: [review(101)] });
    const k2 = keyOf({ comments: [review(101), review(102)] });
    assert.equal(k1, `${SHA}:101`);
    assert.equal(k2, `${SHA}:102`);
    assert.notEqual(k1, k2);
  });
  test('(b) bez nové recenze → stejný klíč', () => {
    assert.equal(keyOf({ comments: [review(101)] }), keyOf({ comments: [review(101)] }));
  });
  test('(c) ship-blocked bez recenze → :blocked', () => {
    assert.equal(keyOf({ labels: ['ship-blocked'] }), `${SHA}:blocked`);
  });
  test('(d) štítek posledního pokusu / needs-human → žádný kandidát', () => {
    assert.equal(cands(mk({ comments: [review(101)], labels: [rep.labels.opravarAttempts.at(-1)] }), dctx).candidates.length, 0);
    assert.equal(cands(mk({ comments: [review(101)], labels: [rep.labels.needsHuman] }), dctx).candidates.length, 0);
  });
});
