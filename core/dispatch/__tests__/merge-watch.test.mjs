// Ported from <upstream> scripts/ops/__tests__/merge-watch.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l3): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l3-hlidace.md
// ALARM-SLOUCENI-MIMO-KAPITANA (#1438): hlídač sloučení mimo kapitána — bez sítě, falešné gh, pevné hodiny.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyMerge, mergeWatchStep, mergeMessage, normalizeMerge, DEFAULT_ALLOWED } from '../merge-watch.mjs';
import { watchesTick } from '../stall-watch.mjs';

const T0 = Date.parse('2026-11-18T12:00:00Z');
const at = (min) => new Date(T0 + min * 60_000);
const iso = (min) => at(min).toISOString();
// Port: the default allows only the Actions bot; the owner's own workflow is project data (`mergeWatch.allowed`).
const ALLOWED = { ...DEFAULT_ALLOWED, OwnerBot: 'release-ship-workflows.yml' };
const cfg = { enabled: true, allowed: ALLOWED };
const RUN_PATH = '.github/workflows/release-ship-workflows.yml';
const run = (fromMin, toMin) => ({ path: RUN_PATH, created_at: iso(fromMin), updated_at: iso(toMin) });
const pr = (number, login, mergedMin, title = `PR ${number}`) => ({ number, title, merged_at: iso(mergedMin), merged_by: login === null ? null : { login } });

/** Falešné gh: výpis PR, detail PR, běhy workflow; zaznamená každé volání. */
function fakeGh({ prs = [], runs = [] } = {}) {
  const calls = [];
  const call = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (method !== 'GET') return {};
    if (path.startsWith('/pulls?')) return prs.map(({ merged_by: _m, ...rest }) => rest);
    const m = path.match(/^\/pulls\/(\d+)$/);
    if (m) return prs.find((p) => p.number === Number(m[1]));
    if (path.startsWith('/actions/workflows/release-ship-workflows.yml/runs?')) return { workflow_runs: runs };
    throw new Error(`neočekávaná cesta ${path}`);
  };
  return { gh: { repo: 'o/r', call, raw: call, paginate: async () => [] }, calls };
}
function harness() {
  const sent = []; const saved = [];
  return { sent, saved, send: async (text, silent) => { sent.push({ text, silent }); }, save: (st) => { saved.push(st); } };
}
const STATE = { since: iso(-60), seen: [] };

describe('classifyMerge', () => {
  test('(a) github-actions[bot] → ok', () => assert.equal(classifyMerge({ pr: pr(1, 'github-actions[bot]', 0), allowed: ALLOWED }).ok, true));
  test('(b) OwnerBot s během release-ship-workflows kolem merged_at → ok', () => {
    assert.equal(classifyMerge({ pr: pr(1, 'OwnerBot', 0), workflowRuns: [run(-5, 1)], allowed: ALLOWED }).ok, true);
    assert.equal(classifyMerge({ pr: pr(1, 'OwnerBot', 0), workflowRuns: [run(-5, -1)], allowed: ALLOWED }).ok, true, 'updated_at + 120 s');
  });
  test('(c) OwnerBot bez běhu → alarm (ruční brána?)', () => {
    const c = classifyMerge({ pr: pr(1, 'OwnerBot', 0), workflowRuns: [], allowed: ALLOWED });
    assert.equal(c.ok, false); assert.match(c.reason, /mimo release-ship-workflows \(ruční brána\?\)/);
    assert.equal(classifyMerge({ pr: pr(1, 'OwnerBot', 0), workflowRuns: [run(-30, -10)], allowed: ALLOWED }).ok, false, 'běh skončil dřív');
    assert.equal(classifyMerge({ pr: pr(1, 'OwnerBot', 0), workflowRuns: [run(1, 5)], allowed: ALLOWED }).ok, false, 'běh začal později');
    assert.equal(classifyMerge({ pr: pr(1, 'OwnerBot', 0), workflowRuns: [{ ...run(-5, 1), path: '.github/workflows/jiny.yml' }], allowed: ALLOWED }).ok, false, 'jiný workflow');
  });
  test('(d) jiný login / merged_by null → alarm', () => {
    assert.equal(classifyMerge({ pr: pr(1, 'mallory', 0), workflowRuns: [run(-5, 1)], allowed: ALLOWED }).ok, false);
    assert.equal(classifyMerge({ pr: pr(1, null, 0) }).ok, false);
    assert.equal(classifyMerge({ pr: { number: 1, merged_at: iso(0) } }).ok, false);
    assert.equal(classifyMerge({ pr: pr(1, 'toString', 0), allowed: ALLOWED }).ok, false, 'vlastnosti prototypu nejsou povolení');
  });
});

describe('mergeWatchStep', () => {
  test('(e) první běh bez stavu → žádná zpráva ani API, since = now', async () => {
    const h = harness(); const f = fakeGh({ prs: [pr(5, 'mallory', -10)] });
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: undefined, cfg, send: h.send, save: h.save });
    assert.equal(h.sent.length, 0); assert.equal(f.calls.length, 0);
    assert.deepEqual(r.state, { since: iso(0), seen: [] }); assert.deepEqual(h.saved, [{ since: iso(0), seen: [] }]);
  });
  test('alarm: jedna zpráva, s notifikací, stav uložen před odesláním', async () => {
    const order = []; const f = fakeGh({ prs: [pr(7, 'mallory', -10, 'Titulek\nse dvěma řádky'), pr(8, 'github-actions[bot]', -5)] });
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: STATE, cfg, send: async (text, silent) => { order.push(['send', text, silent]); }, save: (st) => order.push(['save', st]) });
    assert.deepEqual(order.map((o) => o[0]), ['save', 'send']);
    assert.equal(order[1][2], false);
    assert.match(order[1][1], /^🚨 Sloučeno mimo kapitána: #7 „Titulek se dvěma řádky“ — sloučil mallory v \d\d:\d\d \(login mallory není povolený\)\. Pokud jste to sloučili ručně vy, nic nedělejte\.$/);
    assert.deepEqual(r.alarms.map((a) => a.number), [7]);
    assert.deepEqual(r.state.seen.sort(), [7, 8]);
  });
  test('OwnerBot: výpis běhů jen jednou, s během bez alarmu, bez běhu alarm', async () => {
    const f = fakeGh({ prs: [pr(9, 'OwnerBot', -10), pr(10, 'OwnerBot', -3)], runs: [run(-12, -9)] });
    const h = harness();
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: STATE, cfg, send: h.send, save: h.save });
    assert.deepEqual(r.alarms.map((a) => a.number), [10]);
    assert.equal(f.calls.filter((c) => c.includes('/actions/')).length, 1);
    assert.ok(f.calls.length <= 1 + 2 + 1, 'nejvýš 1 + nová PR + 1 volání');
    assert.match(h.sent[0].text, /sloučil OwnerBot mimo release-ship-workflows \(ruční brána\?\)/);
  });
  test('(f) PR v seen se nehlásí znovu; PR sloučené před since se nehlásí', async () => {
    const h = harness(); const f = fakeGh({ prs: [pr(7, 'mallory', -10), pr(6, 'mallory', -90)] });
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: { since: iso(-60), seen: [7] }, cfg, send: h.send, save: h.save });
    assert.equal(h.sent.length, 0); assert.deepEqual(r.alarms, []);
    assert.equal(f.calls.length, 1, 'jen výpis');
  });
  test('(g) selhání save → nic neodešle, stav se neposune', async () => {
    const h = harness(); const f = fakeGh({ prs: [pr(7, 'mallory', -10)] });
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: STATE, cfg, send: h.send, save: () => { throw new Error('disk plný'); } });
    assert.equal(h.sent.length, 0); assert.deepEqual(r.state, STATE);
    assert.ok(r.lines.some((l) => l.includes('stav nejde uložit')));
  });
  test('selhání notify kanálu → stav zůstane uložený, příští tick bez duplicity', async () => {
    const h = harness(); const f = fakeGh({ prs: [pr(7, 'mallory', -10)] });
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: STATE, cfg, send: async () => { throw new Error('502'); }, save: h.save });
    assert.ok(r.lines.some((l) => l.includes('notify selhal')));
    const r2 = await mergeWatchStep({ gh: f.gh, now: at(5), state: r.state, cfg, send: h.send, save: h.save });
    assert.equal(h.sent.length, 0); assert.deepEqual(r2.alarms, []);
  });
  test('(h) enabled:false → žádné volání API', async () => {
    const h = harness(); const f = fakeGh({ prs: [pr(7, 'mallory', -10)] });
    await mergeWatchStep({ gh: f.gh, now: at(0), state: STATE, cfg: { enabled: false }, send: h.send, save: h.save });
    await mergeWatchStep({ gh: f.gh, now: at(0), state: STATE, cfg: undefined, send: h.send, save: h.save });
    assert.equal(f.calls.length, 0); assert.equal(h.sent.length, 0);
  });
  test('(i) POST/PATCH přes gh → výjimka (readOnlyGh)', async () => {
    const seenGh = []; const f = fakeGh({ prs: [pr(7, 'mallory', -10)] });
    const evil = { ...f.gh, call: async (m, p) => { seenGh.push(m); if (m !== 'GET') return {}; return f.gh.call(m, p); } };
    const r = await mergeWatchStep({ gh: evil, now: at(0), state: STATE, cfg, send: null, save: null });
    assert.ok(seenGh.every((m) => m === 'GET'));
    assert.deepEqual(r.state, STATE, 'bez send se stav neposune');
    const { readOnlyGh } = await import('#core/approval/recenzent-signer.mjs');
    await assert.rejects(async () => readOnlyGh(evil).call('POST', '/statuses/x'), /zakázán/);
    await assert.rejects(async () => readOnlyGh(evil).call('PATCH', '/issues/1'), /zakázán/);
  });
  test('since se posouvá nejvýš na now − 24 h; seen max 200', async () => {
    const h = harness(); const f = fakeGh({ prs: [] });
    const r = await mergeWatchStep({ gh: f.gh, now: at(0), state: { since: iso(-3000), seen: Array.from({ length: 250 }, (_, i) => i + 1) }, cfg, send: h.send, save: h.save });
    assert.equal(r.state.since, iso(-1440));
    assert.equal(normalizeMerge({ seen: Array.from({ length: 250 }, (_, i) => i + 1) }).seen.length, 200);
  });
  test('mergeMessage: nejvýš 8 řádků, titulek do 60 znaků', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ number: i + 1, title: 'x'.repeat(80), login: 'mallory', mergedAt: iso(0), reason: 'r' }));
    const rows = mergeMessage(many).split('\n');
    assert.equal(rows.length, 8); assert.match(rows[7], /… a 3 dalších/);
    assert.ok(rows[0].includes(`„${'x'.repeat(59)}…“`));
  });
});

describe('watchesTick › hlídač sloučení', () => {
  const files = {};
  const read = (f) => files[f] ?? {}; const write = (f, o) => { files[f] = o; };
  const base = (mergeWatch, gh, calls) => ({ client: gh, entries: [], watchFile: '/w', read, write, snap: { issues: [], prs: [] }, tick: { candidates: [], notes: [] },
    cfg: { stallWatch: { enabled: false }, mergeWatch }, wq: { labels: { state: { bezi: 'prompt:bezi', pripraveno: 'prompt:pripraveno' } }, limits: {} }, train: {}, repair: {},
    notify: { ok: true, send: async (text, o) => { calls.push([text, o]); } }, live: true, now: at(0) });
  test('stav do watch.json › mergeWatch, alarm přes notify bez ticha', async () => {
    const calls = []; files['/w'] = { mergeWatch: STATE };
    const f = fakeGh({ prs: [pr(7, 'mallory', -10)] });
    const r = await watchesTick(base(cfg, f.gh, calls));
    assert.equal(calls.length, 1); assert.equal(calls[0][1].silent, false);
    assert.deepEqual(files['/w'].mergeWatch.seen, [7]); assert.deepEqual(r.state.mergeWatch.seen, [7]);
    assert.ok(r.lines.some((l) => l.startsWith('hlídač sloučení:')));
  });
  test('chyba API → řádek, tick nepadá, stav zůstane', async () => {
    const calls = []; files['/w'] = { mergeWatch: STATE };
    const gh = { repo: 'o/r', call: async () => { throw new Error('HTTP 500 ghp_TAJNE123'); }, raw: async () => ({}), paginate: async () => [] };
    const r = await watchesTick(base(cfg, gh, calls));
    const line = r.lines.find((l) => l.startsWith('hlídač sloučení: chyba'));
    assert.ok(line); assert.ok(!line.includes('ghp_TAJNE123'));
    assert.deepEqual(r.state.mergeWatch, STATE); assert.equal(calls.length, 0);
  });
  test('chybí config nebo enabled:false → žádné volání ani stav', async () => {
    const calls = []; files['/w'] = {};
    const f = fakeGh({ prs: [pr(7, 'mallory', -10)] });
    const r1 = await watchesTick(base(undefined, f.gh, calls));
    const r2 = await watchesTick(base({ enabled: false }, f.gh, calls));
    assert.equal(f.calls.length, 0); assert.equal(r1.state.mergeWatch, undefined); assert.equal(r2.state.mergeWatch, undefined);
  });
});
