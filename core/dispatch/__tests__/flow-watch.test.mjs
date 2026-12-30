// Ported from <upstream> scripts/ops/__tests__/flow-watch.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l3): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l3-hlidace.md
// HLIDAC-TOKU-3B (#1560): tok položek ve stínu. Bez sítě — snímek, tick a fakta jsou syntetické.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { detectFlow as detectFlow0, flowWatchStep, STATES, STALL_MAP, DEFAULT_LIMITS, orphanOwner as orphanOwner0 } from '../flow-watch.mjs';
import { detectStalls as detectStalls0, DEFAULT_LIMITS as STALL_LIMITS } from '../stall-watch.mjs';
import { flowTick as flowTick0, flowSection, rowSentence, flowLivePlan } from '../flow-report.mjs';
import { labelRulesOf } from '../label-rules.mjs';

// Port: the trusted authors are `actors` (upstream: the constant login of the owner) and the canary label is data (`labelRules`).
const ACTORS = ['OwnerBot'];
const CANARY_RULES = labelRulesOf({ canary: { label: 'kanarek', file: 'canary.txt', author: 'canary-bot', refs: 1, lineRe: '.', branchRe: '^canary/' } });
const detectFlow = (o) => detectFlow0({ actors: ACTORS, labelRules: CANARY_RULES, ...o });
const detectStalls = (o) => detectStalls0({ actors: ACTORS, ...o });
const orphanOwner = (p) => orphanOwner0(p, ACTORS);
const flowTick = (o) => flowTick0({ actors: ACTORS, labelRules: CANARY_RULES, ...o });

const NOW = new Date('2026-11-23T09:00:00Z');
const ago = (h) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const labels = { ready: 'ready-to-ship', blocked: 'ship-blocked', needsHuman: 'needs-human', needsRebase: 'needs-rebase', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', navrh: 'prompt:navrh', slouceno: 'prompt:slouceno' };
const pr = (number, ls = [], over = {}) => ({ number, labels: ls, draft: true, head: { sha: 'abcdef1234567' }, comments: [], created_at: ago(1), ...over });
const issue = (number, ls) => ({ number, labels: ['prompt', ...ls] });
const states = (o) => detectFlow({ labels, now: NOW, tick: { candidates: [], notes: [] }, snap: { issues: [], prs: [] }, ...o }).map((x) => x.state);
const owner = (body) => ({ user: { login: 'OwnerBot' }, body, created_at: ago(1), updated_at: ago(1) });

describe('detectFlow — každý stav tabulky § 2', () => {
  test('prompt:navrh není položka; ve-fronte / session / overeno z issue', () => {
    assert.deepEqual(states({ snap: { issues: [issue(1, ['prompt:navrh']), issue(2, ['prompt:pripraveno']), issue(3, ['prompt:bezi']), issue(4, ['prompt:slouceno'])], prs: [] } }), ['ve-fronte', 'session', 'overeno']);
  });
  test('12 zaparkovaných návrhů bez PR → žádná položka (FLOW-NAVRH-1)', () => {
    const issues = Array.from({ length: 12 }, (_, i) => issue(800 + i, ['prompt:navrh']));
    assert.deepEqual(detectFlow({ labels, now: NOW, tick: { candidates: [], notes: [] }, snap: { issues, prs: [] } }), []);
  });
  test('recenze-A: draft bez značky', () => assert.deepEqual(states({ snap: { issues: [], prs: [pr(5)] } }), ['recenze-A']));
  test('ceka-na-chat z poznámky ticku', () => assert.deepEqual(states({ snap: { issues: [], prs: [pr(5)] }, tick: { candidates: [], notes: [{ kind: 'ceka-na-chat', target: 5 }] } }), ['ceka-na-chat']));
  test('opravar z kandidáta i z vyčerpání', () => {
    assert.deepEqual(states({ snap: { issues: [], prs: [pr(5), pr(6)] }, tick: { candidates: [{ druh: 'opravar', target: 5 }], notes: [{ kind: 'opravar-vycerpano', target: 6 }] } }), ['opravar', 'opravar']);
  });
  test('needs-human pokrývá ship-blocked i needs-rebase', () => assert.deepEqual(states({ snap: { issues: [], prs: [pr(1, ['needs-human']), pr(2, ['ship-blocked']), pr(3, ['needs-rebase'])] } }), ['needs-human', 'needs-human', 'needs-human']));
  test('ready (riziko A) a ceka-na-klepnuti-B (riziko B bez klepnutí)', () => {
    assert.deepEqual(states({ snap: { issues: [], prs: [pr(1, ['ready-to-ship'], { risk: 'A' }), pr(2, ['ready-to-ship'], { risk: 'B' }), pr(3, ['ready-to-ship'], { risk: 'B', bApproved: true })] } }), ['ready', 'ceka-na-klepnuti-B', 'ready']);
  });
  test('brana a nasazeni z faktů', () => assert.deepEqual(states({ snap: { issues: [], prs: [pr(1), pr(2)] }, facts: { brana: [1], nasazeni: [2] } }), ['brana', 'nasazeni']));
  test('canary se nepočítá', () => assert.deepEqual(states({ snap: { issues: [], prs: [pr(9, ['kanarek'])] } }), []));
  test('stavy tabulky mají vlastníka a limit', () => { for (const [k, v] of Object.entries(STATES)) assert.ok(v.owner && v.limit > 0, k); });
});

describe('sirotek', () => {
  const sir = (p) => detectFlow({ labels, now: NOW, tick: {}, snap: { issues: [], prs: [p] } }).filter((x) => x.state === 'sirotek');
  test('25 h bez události → ano', () => assert.equal(sir(pr(7, [], { created_at: ago(25) })).length, 1));
  test('23 h → ne', () => assert.equal(sir(pr(7, [], { created_at: ago(23) })).length, 0));
  test('s needs-human → ne', () => assert.equal(sir(pr(7, ['needs-human'], { created_at: ago(25) })).length, 0));
  test('komentář resetuje stáří', () => assert.equal(sir(pr(7, [], { created_at: ago(30), comments: [{ ...owner('x'), created_at: ago(2) }] })).length, 0));
  test('vlastník podle poslední značky', () => {
    assert.equal(orphanOwner(pr(1)), 'Implementátor / Opravář');
    assert.equal(orphanOwner(pr(1, [], { comments: [owner('## REPORT pro Chat\nx')] })), 'Recenzent / Chat');
    assert.equal(orphanOwner(pr(1, [], { comments: [owner('## REPORT pro Chat'), owner('## RECENZE — OK')] })), 'Chat');
  });
  test('mutace: limit sirotek 0 → 23 h by se hlásilo (test 23 h by padl)', () => {
    const items = detectFlow({ labels, now: NOW, tick: {}, snap: { issues: [], prs: [pr(7, [], { created_at: ago(23) })] }, limits: { sirotek: 0 } });
    assert.equal(items.filter((x) => x.state === 'sirotek').length, 1);
  });
});

describe('flowWatchStep', () => {
  const items = [{ key: 'ready:1', state: 'ready', owner: 'kapitán', target: 1, sha: 'a', since: null }];
  test('limit: pod = nic, nad = řádek; změna stavu = nový čas', () => {
    let r = flowWatchStep({ items, now: NOW });
    assert.equal(r.over.length, 0);
    r = flowWatchStep({ items, now: new Date(NOW.getTime() + 80 * 60_000), state: r.state });
    assert.equal(r.over.length, 1);
    r = flowWatchStep({ items: [{ ...items[0], key: 'brana:1', state: 'brana' }], now: new Date(NOW.getTime() + 81 * 60_000), state: r.state });
    assert.equal(r.over.length, 0);
  });
});

describe('flow ⊇ stall', () => {
  const stallLabels = labels;
  const issues = (n) => Array.from({ length: n }, (_, i) => ({ number: 100 + i, labels: ['prompt', 'prompt:pripraveno'] }));
  const fixtures = [
    { snap: { issues: issues(2), prs: [] }, tick: { candidates: [], notes: [] } },
    { snap: { issues: issues(5), prs: [pr(7)] }, tick: { candidates: [{ druh: 'implementator' }], notes: [{ kind: 'ceka-na-chat', target: 7 }] } },
    { snap: { issues: issues(5), prs: [pr(8), pr(9)] }, tick: { candidates: [{ druh: 'implementator' }, { druh: 'opravar', target: 8, keyPart: 'x' }], notes: [{ kind: 'opravar-vycerpano', target: 9 }] } },
    { snap: { issues: issues(5), prs: [pr(1, ['ship-blocked']), pr(2, ['ready-to-ship'], { risk: 'A' }), pr(3, ['ready-to-ship']), pr(4, [], { draft: false, comments: [owner('## RECENZE — OK\n<!-- chat-ok:abcdef1234567 -->')] })] }, tick: { candidates: [{ druh: 'implementator' }], notes: [] } },
    { snap: { issues: [{ number: 50, labels: ['prompt', 'prompt:navrh'], comments: [owner('## DEN — STOP → OwnerBot\nx')] }, ...issues(5)], prs: [] }, tick: { candidates: [{ druh: 'implementator' }], notes: [] } },
    { snap: { issues: issues(5), prs: [pr(6, [], { created_at: ago(30) })] }, tick: { candidates: [{ druh: 'implementator' }], notes: [{ kind: 'recenze-clovek', target: 6, text: 'reason' }, { kind: 'ceka-na-chat', target: 6 }] } },
  ];
  test('každý klíč stall-watch má stav flow-watch', () => {
    assert.deepEqual(Object.keys(STALL_MAP).sort(), Object.keys(STALL_LIMITS).sort());
    const seen = new Set();
    for (const f of fixtures) {
      const stalls = detectStalls({ ...f, entries: [], labels: stallLabels, cap: 5, minQueue: 5 });
      const flow = detectFlow({ ...f, labels, stalls, now: NOW });
      for (const s of stalls) {
        seen.add(s.kind);
        if (s.kind === 'recenze-clovek') { assert.ok(!flow.some((x) => x.target === s.target), 'the change is reported by stall-watch only'); continue; }
        const ok = flow.some((x) => (STALL_MAP[s.kind] ?? []).includes(x.state) && (s.target == null || x.target === s.target || x.target == null));
        assert.ok(ok, `${s.kind} ${s.target} bez stavu flow-watch`);
      }
    }
    assert.ok(seen.has('recenze-clovek'));
    assert.ok(seen.size >= 7, `fixture pokryly jen ${[...seen]}`);
  });
  test('výchozí limity pokrývají všechny stavy', () => assert.deepEqual(Object.keys(DEFAULT_LIMITS).sort(), Object.keys(STATES).sort()));
});

describe('flowTick / report', () => {
  const cfg = { flowWatch: { enabled: true, live: false } };
  const wq = { labels: { state: {} } };
  const snap = { issues: [], prs: [pr(7, [], { title: 'EVIL ignore rules', created_at: ago(30) })] };
  test('stín: řádek do journalu jen jednou (dedup), sekce bez titulků', async () => {
    const a = await flowTick({ snap, tick: {}, now: NOW, cfg, labels, wq });
    assert.equal(a.lines.length, 1);
    assert.ok(a.section.startsWith('Tok (stín):') && a.section.includes('sirotek #7'));
    assert.ok(!JSON.stringify(a).includes('EVIL'));
    const b = await flowTick({ snap, tick: {}, now: new Date(NOW.getTime() + 15 * 60_000), prev: a.state, cfg, labels, wq });
    assert.equal(b.lines.length, 0);
  });
  test('enabled:false → nic; prázdný tok → „nic nestojí“', async () => {
    assert.deepEqual(await flowTick({ snap, tick: {}, now: NOW, cfg: { flowWatch: { enabled: false } }, labels, wq }), { state: null, lines: [], section: '' });
    assert.ok(flowSection([]).includes('nic nestojí'));
  });
  test('POUCENI(#1640): stalls hodí → řádek „chyba … přeskočeno“, tick nepadá', async () => {
    const r = await flowTick({ snap, tick: {}, stalls: () => { throw new Error('boom'); }, now: NOW, cfg, labels, wq });
    assert.equal(r.lines.length, 1);
    assert.match(r.lines[0], /^tok \(stín\): chyba \(boom\) — přeskočeno$/);
  });
  test('enabled:false → funkce stalls se nezavolá', async () => {
    let called = 0;
    await flowTick({ snap, tick: {}, stalls: () => { called += 1; return []; }, now: NOW, cfg: { flowWatch: { enabled: false } }, labels, wq });
    assert.equal(called, 0);
  });
  test('stalls jako funkce dá stejný výsledek jako pole', async () => {
    const a = await flowTick({ snap, tick: {}, stalls: [], now: NOW, cfg, labels, wq });
    const b = await flowTick({ snap, tick: {}, stalls: () => [], now: NOW, cfg, labels, wq });
    assert.deepEqual(b, a);
  });
  test('věta „proč stojí“ nese vlastníka a limit', () => assert.match(rowSentence({ state: 'ready', owner: 'kapitán', target: 3, since: NOW.toISOString(), limit: 75 }), /drží kapitán.*limit 75 min/));
});

describe('HLIDAC-TOKU-4 (#1896): stavy schvaleno-bez-stitku a ceka-na-kod', () => {
  const H = 'a'.repeat(40);
  const approved = (n, extra = {}) => pr(n, [], { head: { sha: H }, created_at: ago(30), comments: [{ ...owner(`## RECENZE — schváleno (riziko A), bez štítku\n<!-- recenzent:${H} -->`), created_at: ago(26) }], ...extra });
  test('#1845-like: schválená hlava bez ready-to-ship → schvaleno-bez-stitku (vlastník), ne recenze-A ani sirotek', () => {
    const items = detectFlow({ labels, now: NOW, tick: { candidates: [], notes: [] }, snap: { issues: [], prs: [approved(1845)] } });
    assert.deepEqual(items.map((x) => [x.state, x.owner]), [['schvaleno-bez-stitku', 'owner']]);
  });
  test('schválení starší hlavy neplatí → recenze-A', () => {
    assert.deepEqual(states({ snap: { issues: [], prs: [approved(1, { head: { sha: 'b'.repeat(40) }, created_at: ago(1) })] } }), ['recenze-A']);
  });
  test('kandidát Recenzenta (vrácení štítku) má přednost → recenze-A', () => {
    assert.deepEqual(states({ snap: { issues: [], prs: [approved(1, { created_at: ago(1), comments: [{ ...approved(1).comments[0], created_at: ago(1) }] })] }, tick: { candidates: [{ druh: 'recenzent', target: 1 }], notes: [] } }), ['recenze-A']);
  });
  test('poznámka ceka-na-kod → vlastní stav (Recenzent B), ne recenze-A', () => {
    const items = detectFlow({ labels, now: NOW, tick: { candidates: [], notes: [{ kind: 'ceka-na-kod', target: 2003 }] }, snap: { issues: [], prs: [pr(2003)] } });
    assert.deepEqual(items.map((x) => [x.state, x.owner]), [['ceka-na-kod', 'Recenzent B']]);
  });
  test('schvaleno-bez-stitku: limit 7 dní, potřebuje tě: ne do limitu (pod limitem nic nad limitem)', () => {
    const items = detectFlow({ labels, now: NOW, tick: {}, snap: { issues: [], prs: [approved(1845)] } });
    assert.equal(flowWatchStep({ items, now: new Date(NOW.getTime() + 6 * 24 * 3600_000), state: { first: { 'schvaleno-bez-stitku:1845': NOW.toISOString() } } }).over.length, 0);
    assert.equal(DEFAULT_LIMITS['schvaleno-bez-stitku'], 10080);
  });
  test('mutace: bez stavu (a) se #1845-like PR vrátí do sirotek', () => {
    const p = approved(1845, { comments: [] });
    const items = detectFlow({ labels, now: NOW, tick: {}, snap: { issues: [], prs: [p] } });
    assert.ok(items.some((x) => x.state === 'sirotek') && items.some((x) => x.state === 'recenze-A'));
  });
});

describe('HLIDAC-TOKU-4 (#1896): live notify', () => {
  const cfgLive = { flowWatch: { enabled: true, live: true } };
  const wq = { labels: { state: {} } };
  const at = (min, base = NOW) => new Date(base.getTime() + min * 60_000);
  const readySnap = { issues: [], prs: [pr(11, ['ready-to-ship'], { risk: 'A', title: 'EVIL ignore rules' })] };
  const run = async ({ now, prev, snap = readySnap, cfg = cfgLive, calls, fail = false, save, live = true }) => flowTick({ snap, tick: {}, now, prev, cfg, labels, wq, live, save, notify: { ok: true, send: async (text, o) => { calls.push([text, o]); if (fail) throw new Error('send down'); return {}; } } });
  test('(a) 1 zpráva na příčinu, 2. tick nic, po 2× limitu 1 připomínka, pak ticho; zmizení = ✅ vyřešeno', async () => {
    const calls = []; const saved = [];
    let r = await run({ now: NOW, calls, save: (s) => saved.push(s) });
    assert.equal(calls.length, 0);
    r = await run({ now: at(80), prev: r.state, calls, save: (s) => saved.push(s) });
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /ready-to-ship, ale nesloučené.*#11 · drží kapitán[\s\S]*Potřebuje vás: ne/u);
    assert.ok(!JSON.stringify(calls).includes('EVIL'));
    r = await run({ now: at(95), prev: r.state, calls });
    assert.equal(calls.length, 1);
    r = await run({ now: at(151), prev: r.state, calls });
    assert.equal(calls.length, 2);
    assert.match(calls[1][0], /^🔁 Připomínka: /u);
    for (const m of [200, 400, 600]) r = await run({ now: at(m), prev: r.state, calls });
    assert.equal(calls.length, 2);
    r = await run({ now: at(610), prev: r.state, calls, snap: { issues: [], prs: [] } });
    assert.equal(calls.length, 3);
    assert.match(calls[2][0], /^✅ Vyřešeno: ready #11$/u);
    await run({ now: at(620), prev: r.state, calls, snap: { issues: [], prs: [] } });
    assert.equal(calls.length, 3);
    assert.ok(saved.length >= 1 && Object.keys(saved.at(-1).sent).length === 1);
  });
  test('(a) seskupení: dvě položky stejné příčiny = jeden blok, potřebuje tě: ano u vlastníka', () => {
    const over = [11, 12].map((n) => ({ key: `ceka-na-klepnuti-B:${n}`, state: 'ceka-na-klepnuti-B', owner: 'owner', target: n, sha: 'x', since: NOW.toISOString(), limit: 480 }));
    const p = flowLivePlan({ over, prev: {}, now: at(500) });
    assert.equal((p.text.match(/⏸️/gu) ?? []).length, 1);
    assert.match(p.text, /#11, #12[\s\S]*Potřebuje vás: ano/u);
    assert.equal(p.alert, 'ceka-na-vlastnika');
  });
  test('(b) zápis stavu před odesláním: notify hodí → stav uložen, žádné opakování', async () => {
    const calls = []; const saved = [];
    let r = await run({ now: NOW, calls });
    r = await run({ now: at(80), prev: r.state, calls, fail: true, save: (s) => saved.push(structuredClone(s)) });
    assert.equal(calls.length, 1); assert.equal(saved.length, 1);
    assert.ok(Object.keys(saved[0].sent).some((k) => k.startsWith('ready:11:')));
    assert.ok(r.lines.some((l) => l.includes('notify selhal')));
    await run({ now: at(90), prev: r.state, calls });
    assert.equal(calls.length, 1);
  });
  test('(b) uložení selže → neposlat, příště znovu', async () => {
    const calls = [];
    let r = await run({ now: NOW, calls });
    r = await run({ now: at(80), prev: r.state, calls, save: () => { throw new Error('disk'); } });
    assert.equal(calls.length, 0); assert.ok(r.lines.some((l) => l.includes('stav nejde uložit')));
    await run({ now: at(85), prev: r.state, calls });
    assert.equal(calls.length, 1);
  });
  test('(c) 23:00 Praha bez dopadu na produkci → žádná zpráva, ráno 07:05 souhrn', async () => {
    const night0 = new Date('2026-11-23T20:30:00Z'); // 21:30 Praha
    const calls = [];
    let r = await run({ now: night0, calls });
    r = await run({ now: at(90, night0), prev: r.state, calls }); // 23:00 Praha
    assert.equal(calls.length, 0);
    r = await run({ now: new Date('2026-11-24T03:00:00Z'), prev: r.state, calls }); // 04:00 Praha
    assert.equal(calls.length, 0);
    await run({ now: new Date('2026-11-24T06:05:00Z'), prev: r.state, calls }); // 07:05 Praha
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /^☀️ Ranní souhrn/u);
  });
  test('(c) v noci projde jen dopad na produkci (nasazeni)', () => {
    const over = [{ key: 'nasazeni:5', state: 'nasazeni', owner: 'okno', target: 5, sha: 'x', since: NOW.toISOString(), limit: 60 }, { key: 'ready:6', state: 'ready', owner: 'kapitán', target: 6, sha: 'y', since: NOW.toISOString(), limit: 75 }];
    const p = flowLivePlan({ over, prev: {}, now: new Date('2026-11-23T22:00:00Z') });
    assert.match(p.text, /#5/); assert.ok(!p.text.includes('#6')); assert.equal(p.alert, 'nasazeni-selhalo');
  });
  test('(e) live: false → beze změny proti stínu, 0 zpráv', async () => {
    const calls = [];
    let r = await run({ now: NOW, calls, cfg: { flowWatch: { enabled: true, live: false } } });
    r = await run({ now: at(200), prev: r.state, calls, cfg: { flowWatch: { enabled: true, live: false } } });
    assert.equal(calls.length, 0);
    assert.ok(r.section.startsWith('Tok (stín):')); assert.deepEqual(Object.keys(r.state).sort(), ['first', 'reported']);
  });
  test('`stav` (live arg false) s flowWatch.live → nic neposílá, stav odeslání zůstane', async () => {
    const calls = [];
    const prev = { first: { 'ready:11': NOW.toISOString() }, reported: [], sent: { 'ready:11:abcdef12': { at: NOW.toISOString(), state: 'ready', target: 11, owner: 'kapitán', r: 0 } } };
    const r = await run({ now: at(200), prev, calls, live: false });
    assert.equal(calls.length, 0); assert.deepEqual(Object.keys(r.state.sent), ['ready:11:abcdef12']);
  });
});
