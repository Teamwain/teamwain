// Ported from <upstream> scripts/ops/__tests__/dispatch-chat.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); parity notes in work-helpers.mjs, T2l2 changes in docs/rozhodnuti/T2l2-vyber-prace.md
// SAMOCHOD-9 (#1159): Hlídka Chatu — chatCandidates (PR rizika B čeká na recenzi Chatu / Opravář nemá značku recenzent:<SHA>).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateDispatch } from '../dispatch-model.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const live = loadDispatch();
const cfg = { ...live, chat: { ...live.chat, waitMin: 15, minIntervalMin: 30 } };
const NOW = new Date('2026-11-12T12:00:00Z');
const SHA = 'a'.repeat(40);
const min = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const own = (body, ago, id = 1, login = OWNER) => ({ id, user: { login }, body, created_at: min(ago), updated_at: min(ago) });
const pr = (number, over = {}) => ({ number, draft: true, user: OWNER, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: min(120), risk: 'B', comments: [], ...over });
const run = (prs, extra = {}, c = cfg) => chatCandidates({ now: NOW, repo: REPO, prs }, { cfg: c, repair, now: NOW, actors: ACTORS, ...extra });
const report = (ago) => own('## REPORT pro Chat\nx', ago, 10);

describe('(a) REPORT čeká na recenzi Chatu', () => {
  test('REPORT 20 min bez recenze → kandidát; payload jen číslo PR, žádný text', () => {
    const c = run([pr(7, { comments: [report(20)] })]).candidates;
    assert.equal(c.length, 1);
    assert.equal(c[0].druh, 'chat'); assert.equal(c[0].target, 7); assert.deepEqual(c[0].prs, [7]); assert.equal(c[0].priority, 1);
    assert.match(c[0].keyPart, /^[0-9a-f]{16}$/);
  });
  test('REPORT 10 min → ne', () => assert.equal(run([pr(7, { comments: [report(10)] })]).candidates.length, 0));
  test('po `## RECENZE` OWNER → ne', () => assert.equal(run([pr(7, { comments: [report(30), own('## RECENZE — oprav\n<!-- recenzent:' + SHA + ' -->', 20, 11)] })]).candidates.length, 0));
  test('s chat-ok hlavy → ne', () => assert.equal(run([pr(7, { comments: [report(30), own(`## RECENZE — OK\n<!-- chat-ok:${SHA} -->`, 20, 12)] })]).candidates.length, 0));
  test('riziko A → ne', () => assert.equal(run([pr(7, { risk: 'A', comments: [report(30)] })]).candidates.length, 0));
  test('REPORT od cizího účtu se nepočítá; PR cizího autora / nedraft / fork ne', () => {
    assert.equal(run([pr(7, { comments: [own('## REPORT pro Chat\nx', 30, 10, 'cizi')] })]).candidates.length, 0);
    assert.equal(run([pr(7, { user: 'cizi', comments: [report(30)] })]).candidates.length, 0);
    assert.equal(run([pr(7, { draft: false, comments: [report(30)] })]).candidates.length, 0);
    assert.equal(run([pr(7, { head: { sha: SHA, repoFull: 'x/y' }, comments: [report(30)] })]).candidates.length, 0);
  });
  test('mutace: waitMin ze zadání se používá (waitMin 30 → REPORT 20 min nestačí; REPORT 0 min s výchozím 15 ne)', () => {
    assert.equal(run([pr(7, { comments: [report(20)] })], {}, { ...cfg, chat: { waitMin: 30, minIntervalMin: 30 } }).candidates.length, 0);
    assert.equal(run([pr(7, { comments: [report(0)] })]).candidates.length, 0);
  });
});

describe('(b) „oprav“ bez značky hlavy', () => {
  const fix = (ago, mark = '') => own(`## RECENZE — oprav\n${mark}`, ago, 20);
  test('bez značky 15 min → kandidát; 5 min → ne; se značkou → ne', () => {
    assert.equal(run([pr(8, { comments: [fix(15)] })]).candidates.length, 1);
    assert.equal(run([pr(8, { comments: [fix(5)] })]).candidates.length, 0);
    assert.equal(run([pr(8, { comments: [fix(15, `<!-- recenzent:${SHA} -->`)] })]).candidates.length, 0);
  });
  test('„oprav“ starší než hlava se nepočítá; cizí účet ne', () => {
    assert.equal(run([pr(8, { headDate: min(5), comments: [fix(15)] })]).candidates.length, 0);
    assert.equal(run([pr(8, { comments: [own('## RECENZE — oprav\n', 15, 20, 'cizi')] })]).candidates.length, 0);
  });
});

describe('výběr a pojistky', () => {
  const two = () => [pr(9, { comments: [report(30)] }), pr(7, { comments: [report(40)] })];
  test('dva PR → 1 kandidát, prs oba, target nejmenší', () => {
    const c = run(two()).candidates;
    assert.equal(c.length, 1); assert.deepEqual(c[0].prs, [7, 9]); assert.equal(c[0].target, 7);
  });
  test('stejný stav dvakrát → stejný klíč; jiný podnět → jiný', () => {
    assert.equal(run(two()).candidates[0].keyPart, run([...two()].reverse()).candidates[0].keyPart);
    assert.notEqual(run(two()).candidates[0].keyPart, run([pr(7, { comments: [report(40)] })]).candidates[0].keyPart);
  });
  test('minIntervalMin: živé spuštění chat před 10 min → nic; před 40 min → kandidát; stín se nepočítá', () => {
    const e = (ago, mode = 'live') => ({ mode, druh: 'chat', ts: min(ago) });
    assert.equal(run(two(), { entries: [e(10)] }).candidates.length, 0);
    assert.equal(run(two(), { entries: [e(40)] }).candidates.length, 1);
    assert.equal(run(two(), { entries: [e(10, 'shadow')] }).candidates.length, 1);
  });

  test('validateDispatch: cfg.chat kladná celá čísla; hlidka-chatu je zapnutá (VETO-ON-1 #1208)', () => {
    assert.throws(() => validateDispatch({ ...cfg, chat: { waitMin: 0, minIntervalMin: 30 } }), /chat/);
    assert.equal(cfg.routines['hlidka-chatu'].enabled, true);
    assert.equal(cfg.routines['hlidka-chatu'].druh, 'chat');
  });
});

// --- Evidence, tick, bezpečnost (recenze 1. kolo: testy přesunuty z dispatcher / token-watch testů kvůli limitu 350 ř.) ---
const { outcomeFromSnapshot, inFlight } = await import('../dispatch-ledger.mjs');
const { gateByStage, isSecure } = await import('../token-watch.mjs');
const { opusPaths, routineFor, baseModel } = await import('../dispatch-model.mjs');

describe('evidence druhu chat (outcomeFromSnapshot, inFlight)', () => {
  const e = { druh: 'chat', target: 7, key: 'chat:7:abcd', ts: min(30), mode: 'live', vysledek: 'ceka' };
  const out = (comments) => outcomeFromSnapshot(e, { prs: [pr(7, { comments })] });
  test('nová `## RECENZE` po spuštění → uspech', () => assert.equal(out([own('## RECENZE — OK', 10, 30)]), 'uspech'));
  test('doplněná značka SHA hlavy do staršího „oprav“ (PATCH, starý created_at) → uspech', () =>
    assert.equal(out([own(`## RECENZE — oprav\n<!-- recenzent:${SHA} -->`, 90, 31)]), 'uspech'));
  test('žádný výsledek → null; „oprav“ bez značky → null; starší RECENZE bez značky → null', () => {
    assert.equal(out([]), null);
    assert.equal(out([own('## RECENZE — oprav\nx', 90, 32)]), null);
    assert.equal(out([own('## REPORT pro Chat', 10, 33)]), null);
  });
  test('inFlight pomocníků počítá i chat', () => {
    assert.equal(inFlight([e], [], { druh: 'pomocnik' }), 1);
    assert.equal(inFlight([{ ...e, druh: 'implementator' }], [], { druh: 'pomocnik' }), 0);
  });
});

describe('token-watch: chat = bezpečnost', () => {
  test('🟢 / 🟡 Opus, 🔴 / ⛔ nic', () => {
    const c = { druh: 'chat', target: 1 };
    assert.equal(isSecure(c, []), true);
    for (const stage of ['🟢', '🟡']) assert.equal(gateByStage(c, { model: 'opus', base: 'opus', stage, paths: [] }), 'opus', stage);
    for (const stage of ['🔴', '⛔']) assert.equal(gateByStage(c, { model: 'opus', base: 'opus', stage, paths: [] }), null, stage);
  });
});

// T2l5: 'Hlídka Chatu v ticku Dispečera' (runTick) is below the model rule of the chat.
describe('Hlídka Chatu: model', () => {
  const paths = opusPaths(cfg, wq);
  test('základní model opus; vypnutá Routine → žádná Routine', () => {
    const off = { ...cfg, routines: { ...cfg.routines, 'hlidka-chatu': { ...cfg.routines['hlidka-chatu'], enabled: false } } };
    assert.equal(baseModel({ druh: 'chat' }, { paths, wq, cfg }), 'opus');
    assert.equal(routineFor('chat', 'opus', off), null);
  });
});

describe('NONSTOP-1 (#1294): podnět stop (DEN — STOP čeká na Hlídku)', () => {
  const stop = (ago, id = 50, over = {}) => ({ ...own('## DEN — STOP\nsoubory: x', ago, id), performed_via_github_app: { slug: 'claude' }, ...over });
  const issue = (number, comments, labels = ['prompt', 'prompt:navrh']) => ({ number, labels, comments });
  const runI = (issues, prs = [], extra = {}) => chatCandidates({ now: NOW, repo: REPO, prs, issues }, { cfg, repair, now: NOW, actors: ACTORS, ...extra });
  test('STOP od Claude po waitMin → kandidát chat s cílem issue, prs prázdné', () => {
    const c = runI([issue(9, [stop(20)])]).candidates;
    assert.equal(c.length, 1);
    assert.deepEqual([c[0].druh, c[0].target, c[0].prs], ['chat', 9, []]);
    assert.match(c[0].keyPart, /^[0-9a-f]{16}$/);
  });
  test('mladší než waitMin / bez prompt:navrh → nic', () => {
    assert.equal(runI([issue(9, [stop(5)])]).candidates.length, 0);
    assert.equal(runI([issue(9, [stop(20)], ['prompt', 'prompt:pripraveno'])]).candidates.length, 0);
  });
  test('mutace: bez performed_via_github_app (PAT) / jiná aplikace / cizí autor → nic', () => {
    assert.equal(runI([issue(9, [stop(20, 50, { performed_via_github_app: null })])]).candidates.length, 0);
    assert.equal(runI([issue(9, [stop(20, 50, { performed_via_github_app: { slug: 'jina' } })])]).candidates.length, 0);
    assert.equal(runI([issue(9, [stop(20, 50, { user: { login: 'cizi' } })])]).candidates.length, 0);
  });
  test('mutace: pozdější `## Revize fronty` nebo `## DEN — STOP → acme-owner` → nic', () => {
    assert.equal(runI([issue(9, [stop(30), own('## Revize fronty (x)', 20, 51)])]).candidates.length, 0);
    assert.equal(runI([issue(9, [stop(30), own('## DEN — STOP → acme-owner\nrozhodni', 20, 51)])]).candidates.length, 0);
    assert.equal(runI([issue(9, [stop(30), own('ruční odpověď vlastníka', 20, 52)])]).candidates.length, 0); // STOP musí být poslední komentář vlastníka
    assert.equal(runI([issue(9, [own('## DEN — STOP → acme-owner\nx', 30, 50, {})])]).candidates.length, 0);
  });
  test('dva STOPy → nejstarší; PR podnět má přednost; klíč na komentář', () => {
    assert.equal(runI([issue(12, [stop(20, 60)]), issue(9, [stop(40, 61)])]).candidates[0].target, 9);
    assert.equal(runI([issue(9, [stop(40)])], [pr(7, { comments: [report(20)] })]).candidates[0].target, 7);
    const a = runI([issue(9, [stop(20, 50)])]).candidates[0].keyPart;
    assert.equal(runI([issue(9, [stop(25, 50)])]).candidates[0].keyPart, a);
    assert.notEqual(runI([issue(9, [stop(20, 52)])]).candidates[0].keyPart, a);
  });
  test('hladovění: blokovaný klíč PR podnětu → STOP; bez záznamu → PR', () => {
    const prs = [pr(7, { comments: [report(20)] })];
    const key = `chat:7:${run(prs).candidates[0].keyPart}`;
    const blocked = [{ mode: 'live', druh: 'chat', ts: min(200), key, vysledek: 'beze-zmeny' }];
    assert.equal(runI([issue(9, [stop(40)])], prs, { entries: blocked }).candidates[0].target, 9);
    assert.equal(runI([issue(9, [stop(40)])], prs, { entries: [] }).candidates[0].target, 7);
  });
  test('minIntervalMin: nedávné živé spuštění chat → nic', () => {
    assert.equal(runI([issue(9, [stop(20)])], [], { entries: [{ mode: 'live', druh: 'chat', ts: min(5) }] }).candidates.length, 0);
  });
});

describe('T233 (#1505): riziko A zastavené bez chat-ok', () => {
  const nc = (ago, id = 70, sha = SHA) => own(`## RECENZE — potřebuje Chat\n<!-- recenzent:${sha} -->`, ago, id);
  const a = (n, comments, over = {}) => pr(n, { risk: 'A', comments, ...over });
  const labels = { ready: 'ready-to-ship', blocked: 'ship-blocked' };
  const go = (prs, extra = {}) => run(prs, { labels, ...extra }).candidates;
  const done = (c, ago = 60, vysledek = 'bez-vysledku') => ({ mode: 'live', druh: 'chat', ts: min(ago), key: `chat:${c.target}:${c.keyPart}`, vysledek });
  test('„potřebuje Chat“ je poslední recenze hlavy → právě jeden podnět; do 10 min ne', () => {
    const c = go([a(7, [report(40), nc(15)])]);
    assert.equal(c.length, 1);
    assert.deepEqual([c[0].druh, c[0].target, c[0].prs], ['chat', 7, [7]]);
    assert.equal(go([a(7, [report(40), nc(5)])]).length, 0);
  });
  test('novější recenze, nová hlava, cizí účet → nic', () => {
    assert.equal(go([a(7, [nc(30), own(`## RECENZE — oprav\n<!-- recenzent:${SHA} -->`, 15, 71)])]).length, 0);
    assert.equal(go([a(7, [nc(30), own('## RECENZE — schváleno (riziko A)', 15, 71)])]).length, 0);
    assert.equal(go([a(7, [nc(15, 70, 'b'.repeat(40))])]).length, 0);
    assert.equal(go([a(7, [{ ...nc(15), user: { login: 'cizi' } }])]).length, 0);
  });
  test('na nikoho se nečeká: Rozhodnutí Chatu, štítky ready / blocked / needs-rebase / needs-human → nic', () => {
    assert.equal(go([a(7, [nc(30), own('## Rozhodnutí Chatu\nano', 15, 71)])]).length, 0);
    assert.equal(go([a(7, [own('## Rozhodnutí Chatu\nano', 30, 69), nc(15)])]).length, 1, 'starší rozhodnutí nic neřeší');
    for (const l of ['ready-to-ship', 'ship-blocked', 'needs-rebase', 'needs-human']) assert.equal(go([a(7, [nc(15)], { labels: [l] })]).length, 0, l);
  });
  test('T236: člověk už má zprávu pro tuto hlavu → nebudí; zpráva k jiné hlavě nic neznamená', () => {
    const told = (sha) => own(`🖐️ Potřebuje člověka\n<!-- hlidka-clovek:${sha} -->`, 20, 72);
    assert.equal(go([a(7, [nc(30), told(SHA)])]).length, 0);
    assert.equal(go([a(7, [nc(30), told('b'.repeat(40))])]).length, 1);
  });
  test('riziko B bez chat-ok i neznámé riziko → beze změny nic', () => {
    for (const risk of ['B', undefined]) assert.equal(go([pr(7, { risk, comments: [report(40), nc(15)] })]).length, 0);
  });
  test('tentýž komentář nebudí dvakrát, ani když jiná změna přibude a zmizí; nový komentář ano', () => {
    const [first] = go([a(7, [nc(60)])]);
    const entries = [done(first, 90)];
    assert.equal(go([a(7, [nc(60)])], { entries }).length, 0);
    const [second] = go([a(7, [nc(60)]), a(8, [nc(50, 80)])], { entries });
    assert.equal(second.target, 8);
    entries.push(done(second, 45));
    assert.equal(go([a(7, [nc(60)]), a(8, [nc(50, 80)])], { entries }).length, 0);
    assert.equal(go([a(8, [nc(50, 80)])], { entries }).length, 0);
    assert.equal(go([a(7, [nc(60), nc(20, 90)])], { entries }).length, 1);
  });
  test('riziko B má přednost a stejný klíč; blokovaný klíč B pustí změnu A a ta pustí STOP', () => {
    const b = pr(9, { comments: [report(30)] });
    const [alone] = go([b]);
    const both = [a(7, [nc(60)]), b];
    assert.deepEqual(go(both)[0], alone);
    const entries = [done(alone, 50, 'uspech')];
    const [next] = go(both, { entries });
    assert.equal(next.target, 7);
    const issues = [{ number: 5, labels: ['prompt', 'prompt:navrh'], comments: [{ ...own('## DEN — STOP\nx', 40, 50), performed_via_github_app: { slug: 'claude' } }] }];
    const all = (e) => chatCandidates({ now: NOW, repo: REPO, prs: both, issues }, { cfg, repair, now: NOW, actors: ACTORS, labels, entries: e }).candidates[0].target;
    assert.equal(all(entries), 7);
    assert.equal(all([...entries, done(next, 40)]), 5);
  });
});

describe('Hlídka Chatu v ticku Dispečera', () => {
  const paths = opusPaths(cfg, wq);
  const snap = () => ({ now: NOW, repo: cfg.repo ?? REPO, issues: [], closedOrMerged: new Set(), prs: [pr(60, { comments: [report(30)] })], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
  const on = { ...cfg, repo: REPO, routines: { ...cfg.routines, 'hlidka-chatu': { ...cfg.routines['hlidka-chatu'], enabled: true } } };
  const tickWith = (c, fire) => runTick({ snap: snap(), entries: [], cfg: c, wq, mode: 'live', now: NOW, paths, readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS });
  test('zapnutá Routine → payload jen číslo PR; ledger bez textu komentářů', async () => {
    const payloads = [];
    const sessions = { fire: async (a) => { payloads.push(a.payload); return { fired: true, http: 200 }; } };
    const r = await tickWith(on, (routine, _s, n, extra) => fireVia(sessions, routine, n, extra));
    assert.deepEqual(payloads, ['#60']);
    assert.equal(r.entries.at(-1).routine, 'hlidka-chatu');
    assert.ok(!JSON.stringify(r.entries).includes('REPORT pro Chat'));
  });
});
