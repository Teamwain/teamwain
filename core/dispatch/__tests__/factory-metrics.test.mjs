// Ported from <upstream> scripts/ops/__tests__/factory-metrics.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l3): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l3-hlidace.md
// V1-METRIKY-A (#1471): metriky Teamwain. Bez sítě (falešné `gh`).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_MARKS, computeMetrics, factsOf as factsOf0, loadMergedWeek as loadMergedWeek0, metricsLines, metricsStep, MAX_GETS } from '../factory-metrics.mjs';

// Port: the owner (upstream: the constant OWNER_LOGIN) = `actors`.
const ACTORS = ['OwnerBot'];
const factsOf = (o) => factsOf0({ actors: ACTORS, ...o });
const loadMergedWeek = (gh, o) => loadMergedWeek0(gh, { actors: ACTORS, ...o });

const NOW = new Date('2026-11-19T10:00:00Z');
const OWNER = 'OwnerBot';
const pr = (number, over = {}) => ({ number, title: `PR ${number}`, merged_at: '2026-11-18T10:00:00Z', updated_at: '2026-11-18T10:00:00Z', labels: [], ...over });
const f = (number, over = {}) => factsOf({ pr: pr(number, over.pr), commits: over.commits ?? [], comments: over.comments ?? [], events: over.events ?? [] });
const ev = (at, login = 'bot') => ({ event: 'labeled', label: { name: 'ready-to-ship' }, actor: { login }, created_at: at });
const entry = (model, units, over = {}) => ({ ts: '2026-11-17T10:00:00Z', mode: 'live', druh: 'implementator', model, odhadJednotek: units, ...over });

describe('computeMetrics', () => {
  test('M1: cena za sloučený PR a rozpad podle modelu; stín a starší běhy se nepočítají; 0 PR = null', () => {
    const entries = [entry('sonnet', 4), entry('opus', 10), entry('haiku', 2), entry('sonnet', 99, { mode: 'shadow' }), entry('sonnet', 99, { ts: '2026-11-01T10:00:00Z' })];
    const m = computeMetrics({ entries, merged: [f(1), f(2), f(3), f(4)], now: NOW });
    assert.equal(m.cena.jednotkyTydne, 16);
    assert.equal(m.cena.zaSloucenyPr, 4);
    assert.deepEqual(m.cena.podleModelu, { opus: 10, sonnet: 4, haiku: 2 });
    assert.equal(computeMetrics({ entries, merged: [], now: NOW }).cena.zaSloucenyPr, null);
  });
  test('M2: komentář chat-ok není zásah, commit vlastníka je', () => {
    const quiet = f(1, { comments: [{ user: { login: OWNER }, body: '<!-- chat-ok:abc -->\ntext' }] });
    const touched = f(2, { commits: [{ author: { login: OWNER } }] });
    const m = computeMetrics({ merged: [quiet, touched], now: NOW });
    assert.deepEqual(m.bezZasahu, { pocet: 1, z: 2, podil: 0.5 });
    assert.equal(m.zasahy.pocet, 1);
  });
  test('M3: revert titulek a štítek hotfix', () => {
    const m = computeMetrics({ merged: [f(1, { pr: { title: 'Revert "x"' } }), f(2, { pr: { labels: [{ name: 'hotfix' }] } }), f(3)], now: NOW });
    assert.equal(m.chyby.pocet, 2);
    assert.deepEqual(m.chyby.cisla, [1, 2]);
    assert.match(m.chyby.poznamka, /ruční rollback/);
  });
  test('M4: ručně přidaný ready-to-ship od vlastníka se počítá, klepnutí = null s důvodem', () => {
    const m = computeMetrics({ merged: [f(1, { events: [ev('2026-11-18T08:00:00Z', OWNER), ev('2026-11-18T09:00:00Z', 'bot')] })], now: NOW });
    assert.equal(m.zasahy.pocet, 1);
    assert.equal(m.zasahy.klepnuti, null);
    assert.match(m.zasahy.klepnutiDuvod, /není zdroj/);
  });
  test('M5: medián a max ze tří PR (poslední přidání štítku → sloučení)', () => {
    const ready = (n, at, mergedAt) => f(n, { pr: { labels: [{ name: 'ready-to-ship' }], merged_at: mergedAt }, events: [ev('2026-11-10T00:00:00Z'), ev(at)] });
    const m = computeMetrics({ merged: [ready(1, '2026-11-18T08:00:00Z', '2026-11-18T10:00:00Z'), ready(2, '2026-11-18T06:00:00Z', '2026-11-18T10:00:00Z'), ready(3, '2026-11-18T09:00:00Z', '2026-11-18T10:00:00Z'), f(4)], now: NOW });
    assert.deepEqual(m.cekani, { pocet: 3, medianH: 2, maxH: 4 });
    assert.equal(computeMetrics({ merged: [f(1)], now: NOW }).cekani, null);
  });
  test('(f) výstup neobsahuje text komentářů ani titulků', () => {
    const raw = factsOf({ pr: pr(1, { title: 'TAJNE-TITUL' }), commits: [], comments: [{ user: { login: OWNER }, body: 'TAJNE-123' }, { user: { login: 'x' }, body: 'TAJNE-123' }], events: [] });
    const m = computeMetrics({ merged: [raw], now: NOW });
    assert.doesNotMatch(JSON.stringify(m) + metricsLines(m).join('\n'), /TAJNE/);
  });
  test('důvod (strop) = metriky null, ne výjimka', () => {
    const m = computeMetrics({ merged: [], now: NOW, reason: 'strop 200 volání' });
    assert.equal(m.cena, null);
    assert.equal(m.duvod, 'strop 200 volání');
    assert.match(metricsLines(m)[0], /nejsou k dispozici/);
  });
});

describe('loadMergedWeek', () => {
  const fakeGh = (prs, seen) => ({
    repo: 'o/r',
    call: async (method, path) => {
      seen.push(`${method} ${path}`);
      if (path.startsWith('/pulls?')) return prs;
      return [];
    },
    raw: async () => { throw new Error('nepoužít'); },
    paginate: async () => { throw new Error('nepoužít'); },
  });
  test('jen GET; bere jen PR sloučené v okně, strop 60 PR', async () => {
    const seen = [];
    const prs = Array.from({ length: 70 }, (_, i) => pr(i + 1));
    prs.push(pr(900, { merged_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' }), pr(901, { merged_at: null }));
    const r = await loadMergedWeek(fakeGh(prs, seen), { now: NOW });
    assert.equal(r.merged.length, 60);
    assert.ok(seen.every((s) => s.startsWith('GET ')));
    assert.ok(r.gets <= MAX_GETS, `GET ${r.gets}`);
  });
  test('(e) překročení stropu 200 GET → reason, ne výjimka', async () => {
    const seen = [];
    const big = fakeGh(Array.from({ length: 40 }, (_, i) => pr(i + 1)), seen);
    const call = big.call;
    big.call = async (m, p) => (p.includes('/events') || p.includes('/commits') ? Array.from({ length: 100 }, () => ({})) : call(m, p));
    const r = await loadMergedWeek(big, { now: NOW });
    assert.ok(r.reason);
    assert.deepEqual(r.merged, []);
    assert.ok(r.gets <= MAX_GETS + 1);
    assert.equal(computeMetrics({ merged: r.merged, now: NOW, reason: r.reason }).pocetSloucenych, null);
  });
});

describe('metricsStep', () => {
  const dir = mkdtempSync(join(tmpdir(), 'metrics-'));
  const file = join(dir, 'factory-metrics.json'); // Port: the path of the metrics file comes from the config (`metricsFile`), not from the ledger path
  const cfg = { metrics: { enabled: true, hour: 6 } };
  const mk = (calls) => async () => { calls.push(1); return { merged: [f(1)], gets: 4, reason: null }; };
  test('vypnuto = null; po 06:00 přepočte, ve stejný den znovu ne; po 20 h ano', async () => {
    assert.equal(await metricsStep({ client: {}, cfg: {}, file, now: NOW }), null);
    const calls = [];
    const lines = [];
    const m = await metricsStep({ client: {}, cfg, file, now: NOW, lines, load: mk(calls), actors: ACTORS });
    assert.equal(m.pocetSloucenych, 1);
    assert.ok(existsSync(file));
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).computedAt, NOW.toISOString());
    await metricsStep({ client: {}, cfg, file, now: new Date(NOW.getTime() + 3_600_000), load: mk(calls) });
    assert.equal(calls.length, 1);
    await metricsStep({ client: {}, cfg, file, now: new Date(NOW.getTime() + 21 * 3_600_000), load: mk(calls) });
    assert.equal(calls.length, 2);
  });
  test('chyba výpočtu = předchozí výsledek se stale: true, tick nepadá', async () => {
    const lines = [];
    const m = await metricsStep({ client: {}, cfg, file, now: new Date(NOW.getTime() + 48 * 3_600_000), lines, load: async () => { throw Object.assign(new Error('x'), { status: 502 }); } });
    assert.equal(m.stale, true);
    assert.equal(m.pocetSloucenych, 1);
    assert.match(lines[0], /selhal \(502\)/);
  });
});

describe('METRIKY-OPRAVA-1', () => {
  const own = (body) => ({ user: { login: OWNER }, body });
  const commit = (message = 'ruční', ref) => ({ author: { login: OWNER }, commit: { message } });
  const withRef = (n, commits, ref) => factsOf({ pr: { ...pr(n), head: { ref } }, commits, comments: [], events: [] });
  test('O1: komentář agenta od vlastníka není zásah, ruční je', () => {
    const m = computeMetrics({ merged: [f(1, { comments: [own('## REPORT pro Chat\nx')] }), f(2, { comments: [own('ruční poznámka')] })], now: NOW });
    assert.equal(m.zasahy.komentare, 1);
    assert.equal(m.bezZasahu.pocet, 1);
  });
  test('O2: commit na claude/* nebo s trailerem Claude není zásah, ruční je', () => {
    const m = computeMetrics({ merged: [withRef(1, [commit()], 'claude/x'), withRef(2, [commit('x\n\nClaude-Session: https://claude.ai/code/s')], 'main'), withRef(3, [commit()], 'main')], now: NOW });
    assert.equal(m.zasahy.commity, 1);
    assert.deepEqual(m.bezZasahu, { pocet: 2, z: 3, podil: 0.667 });
  });
  test('O3: všechna *Mark z pr-repair.json jsou pokryta seznamem značek agentů', () => {
    // Port: the protocol marks of the Reviewer (upstream read them from deploy/pr-repair.json › recenzent; the sample project has none, so they are listed here).
    const marks = { reportMark: '## REPORT pro Chat', approvedMark: '## RECENZE — schváleno (riziko A)', approvedNoLabelMark: '## RECENZE — schváleno (riziko A), bez štítku', fixMark: '## RECENZE — oprav', waitMark: 'recenzent-wait', skipMark: 'recenzent-skip', needsChatMark: '## RECENZE — potřebuje Chat', scopeAcceptedMark: '<!-- scope-accepted:', riskBMark: '## RECENZE — riziko B, review dělá Chat' };
    for (const [k, v] of Object.entries(marks)) {
      assert.ok(AGENT_MARKS.some((a) => v.includes(a) || a.includes(v)), `${k}: ${v}`);
    }
  });
  test('O4: kniha bez jednotek a bez unitsPerRun = není zdroj; s unitsPerRun cena > 0', () => {
    const e = (model) => ({ ts: '2026-11-17T10:00:00Z', mode: 'live', druh: 'implementator', model });
    const entries = [e('sonnet'), e('sonnet'), e('sonnet')];
    const none = computeMetrics({ entries, merged: [f(1)], now: NOW });
    assert.equal(none.cena.zdroj, false);
    assert.match(metricsLines(none)[0], /není zdroj/);
    const ok = computeMetrics({ entries, merged: [f(1)], now: NOW, tokenWatch: { unitsPerRun: { 'implementator:sonnet': 4 } } });
    assert.equal(ok.cena.jednotkyTydne, 12);
    assert.ok(ok.cena.zaSloucenyPr > 0);
  });
});
