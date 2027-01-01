// Ported from <upstream> scripts/ops/__tests__/dispatch-ledger.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1a): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l1a-spousteni.md
// NONSTOP-1 (#1294): outcomeFromSnapshot pro běh Hlídky Chatu nad issue (DEN — STOP).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { outcomeFromSnapshot } from '../dispatch-ledger.mjs';

const e = { druh: 'chat', target: 9, ts: '2026-11-12T12:00:00Z', mode: 'live' };
const c = (body, at) => ({ body, created_at: at });

test('issue bez prompt:navrh → uspech', () => {
  assert.equal(outcomeFromSnapshot(e, { prs: [], issues: [{ number: 9, labels: ['prompt:pripraveno'], comments: [] }] }), 'uspech');
});
test('po běhu `## DEN — STOP → vlastník` / `## Revize fronty` → uspech', () => {
  for (const b of ['## DEN — STOP → vlastník\nx', '## Revize fronty (x)']) {
    assert.equal(outcomeFromSnapshot(e, { prs: [], issues: [{ number: 9, labels: ['prompt:navrh'], comments: [c(b, '2026-11-12T12:05:00Z')] }] }), 'uspech');
  }
});
test('nic nového / starý komentář / chybí issue → null', () => {
  assert.equal(outcomeFromSnapshot(e, { prs: [], issues: [{ number: 9, labels: ['prompt:navrh'], comments: [c('## Revize fronty', '2026-11-12T11:00:00Z')] }] }), null);
  assert.equal(outcomeFromSnapshot(e, { prs: [], issues: [] }), null);
});

test('T236: zpráva člověku o zastavené změně po běhu → uspech; starší nebo k jiné hlavě → null', () => {
  const sha = 'a'.repeat(40);
  const told = (at, s = sha) => ({ ...c(`🖐️\n<!-- hlidka-clovek:${s} -->`, at), user: { login: 'own' } });
  const go = (comment) => outcomeFromSnapshot(e, { prs: [{ number: 9, labels: [], head: { sha }, comments: [comment] }], issues: [] }, { actors: ['own'] });
  assert.equal(go(told('2026-11-12T12:05:00Z')), 'uspech');
  assert.equal(go(told('2026-11-12T11:55:00Z')), null);
  assert.equal(go(told('2026-11-12T12:05:00Z', 'b'.repeat(40))), null);
});

// DLUH-173 (#1365): nepřevzaté spuštění Implementátora uvolní místo a zkusí se 1× znovu. Pevné `now`, bez sítě a bez časovačů.
import { inFlight, keyBlocked, failuresOf, resolveUnclaimed, outcomeFromSnapshot as outcomeOf, VYSLEDKY } from '../dispatch-ledger.mjs';

describe('DLUH-173: neprevzato', () => {
  const T0 = Date.parse('2026-11-16T10:00:00Z');
  const at = (min) => new Date(T0 + min * 60_000);
  const B = 'prompt:bezi';
  const P = 'prompt:pripraveno';
  const fire = (over = {}) => ({ ts: at(0).toISOString(), mode: 'live', http: 200, druh: 'implementator', routine: 'implementator-sonnet', target: 7, key: 'implementator:7:abc', vysledek: 'ceka', ...over });
  const snapOf = (labels = ['prompt', P]) => ({ issues: [{ number: 7, labels }] });
  const resolve = (entries, o = {}) => resolveUnclaimed(entries, o.snap ?? snapOf(), { now: o.now ?? at(25), bezi: B, pripraveno: P });
  const blocked = (entries, now) => keyBlocked(entries, 'implementator:7:abc', { now, cooldownMin: 30, mode: 'live' });

  test('(a) 25 min, cíl pripraveno bez bezi → neprevzato, inFlight(impl) = 0, keyBlocked = null', () => {
    const [r] = resolve([fire()]);
    assert.equal(r.vysledek, 'neprevzato');
    assert.equal(r.vysledekTs, at(25).toISOString());
    assert.ok(VYSLEDKY.includes('neprevzato'));
    assert.equal(inFlight([fire()], [], { druh: 'implementator' }), 1);
    assert.equal(inFlight([r], [], { druh: 'implementator' }), 0);
    assert.equal(blocked([r], at(25)), null);
  });
  test('(b) 19 min → beze změny', () => assert.equal(resolve([fire()], { now: at(19) })[0].vysledek, 'ceka'));
  test('(c) cíl má bezi → beze změny (mutace: bez podmínky !bezi by tento test shodila)', () => assert.equal(resolve([fire()], { snap: snapOf(['prompt', P, B]) })[0].vysledek, 'ceka'));
  test('(d) cíl review / zavřený (není ve snímku) → beze změny', () => {
    assert.equal(resolve([fire()], { snap: snapOf(['prompt', 'prompt:review']) })[0].vysledek, 'ceka');
    assert.equal(resolve([fire()], { snap: { issues: [] } })[0].vysledek, 'ceka');
  });
  test('(e) 2. neprevzato téhož klíče do 24 h → blokováno; po 24 h od prvního znovu smí (mutace: bez 24h počítadla by test shodila)', () => {
    const first = { ...fire(), vysledek: 'neprevzato', vysledekTs: at(25).toISOString() };
    const second = { ...fire({ ts: at(30).toISOString() }), vysledek: 'neprevzato', vysledekTs: at(55).toISOString() };
    assert.equal(blocked([first], at(26)), null, 'první nepřevzetí smí hned');
    assert.equal(blocked([first, second], at(56)), 'nepřevzato 2× — čeká na vlastníka');
    assert.equal(blocked([first, second], at(25 + 24 * 60 + 1)), null, 'první vypadlo z 24h okna');
  });
  test('(f) recenzent ceka 25 min → beze změny; stín a nehlídané záznamy také', () => {
    assert.equal(resolve([fire({ druh: 'recenzent' })])[0].vysledek, 'ceka');
    assert.equal(resolve([fire({ mode: 'shadow', http: undefined })])[0].vysledek, 'ceka');
    assert.equal(resolve([fire({ http: 429 })])[0].vysledek, 'ceka');
  });
  test('(g) neprevzato se nepočítá do failuresOf (maxFailuresPerHead / FAILED)', () => {
    const e = { ...fire(), vysledek: 'neprevzato', vysledekTs: at(25).toISOString() };
    assert.equal(failuresOf([e, { ...e, ts: at(30).toISOString() }], 'implementator', 7), 0);
  });
  test('POUCENI(#1365): uzavřené neprevzato se znovu nepřevádí a vstup se nemění', () => {
    const e = fire();
    const out = resolve([e]);
    assert.equal(e.vysledek, 'ceka');
    assert.equal(resolve(out, { now: at(40) })[0].vysledekTs, at(25).toISOString());
  });
});

// DISPECER-CEKA-TESTY-1 (#1925): `recenzent-wait:<SHA>` (čekání na PR testy) blokuje jen cooldown, pak smí tentýž klíč znovu.
describe('DISPECER-CEKA-TESTY-1: ceka-kontroly', () => {
  const H = 'b'.repeat(40);
  const T0 = Date.parse('2026-11-30T23:21:00Z');
  const at = (min) => new Date(T0 + min * 60_000);
  const key = `recenzent:1922:${H}:5`;
  const entry = { ts: at(0).toISOString(), mode: 'live', druh: 'recenzent', target: 1922, key, vysledek: 'ceka' };
  const snapWith = (body) => ({ prs: [{ number: 1922, labels: [], head: { sha: H }, comments: [{ user: { login: 'OwnerBot' }, body, created_at: at(5).toISOString() }] }], issues: [] });
  const blocked = (e, min) => keyBlocked([e], key, { now: at(min), cooldownMin: 30, mode: 'live' });
  test('wait:<SHA> → ceka-kontroly; blokuje do cooldownu, pak null (scénář #1922)', () => {
    assert.ok(VYSLEDKY.includes('ceka-kontroly'));
    const v = outcomeOf(entry, snapWith(`⏳ čekám na PR testy\n<!-- recenzent-wait:${H} -->`));
    assert.equal(v, 'ceka-kontroly');
    const done = { ...entry, vysledek: v };
    assert.ok(blocked(done, 10));
    assert.equal(blocked(done, 31), null);
  });
  test('wait:opus:<SHA> zůstává beze-zmeny a blokuje navždy', () => {
    const v = outcomeOf(entry, snapWith(`<!-- recenzent-wait:opus:${H} -->`));
    assert.equal(v, 'beze-zmeny');
    assert.ok(blocked({ ...entry, vysledek: v }, 600));
  });
});
