// Ported from <upstream> scripts/ops/__tests__/token-watch-v55.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l1b): see docs/rozhodnuti/T2l1b-model-tokeny.md
// V55-POJISTKA-ROUTINES (#2017): Dispečer pozná, že Routines nepřebírají práci (limit účtu 30. 11.), a zvedne owner stupeň na 🔴.
// Čisté funkce nad syntetickými daty s pevnými hodinami, bez sítě a bez souborů (kromě skutečné konfigurace přes loadDispatch).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { assess, routinesStall, stageMessage, tokensLine } from '../token-watch.mjs';
import { loadDispatch, ZONE } from './dispatch-helpers.mjs';

const cfg = loadDispatch();
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse('2026-11-30T10:30:00Z'); // pondělí 11:30 Praha (zimní čas), den incidentu
const ownerTw = { ...cfg.tokenWatch, mode: 'owner', safetyPct: 90 };
const iso = (t) => new Date(t).toISOString();
const meas = (ts, pct) => ({ ts: iso(ts), pct });
const fresh = { measurements: [meas(NOW - HOUR, 40)] };
/** Živý záznam knihy: spuštěn před `firedMin` min, výsledek před `resolvedMin` min (chybí = bez vysledekTs). */
const row = (firedMin, vysledek, { resolvedMin, druh = 'implementator', mode = 'live' } = {}) => ({
  ts: iso(NOW - firedMin * MIN), mode, druh, model: 'sonnet', http: 200, vysledek, ...(resolvedMin === undefined ? {} : { vysledekTs: iso(NOW - resolvedMin * MIN) }),
});
const fails = (n, { from = 60, druh = 'implementator', vysledek = 'neprevzato' } = {}) => Array.from({ length: n }, (_, i) => row(from + i * 10, vysledek, { resolvedMin: from - 20 + i * 10, druh }));
const run = ({ entries = [], control = fresh, tw = ownerTw, now = NOW } = {}) => assess({ tw, now: new Date(now), entries, control });

describe('V55 — routinesStall a stupeň owner', () => {
  test('konfigurace: mode owner, deploy/dispatch.json bez routinesStall → výchozí 120 min / 3', () => {
    assert.equal(cfg.tokenWatch.mode, 'owner');
    const rs = run().routinesStall;
    assert.equal(rs.windowMin, 120);
    assert.equal(rs.minFailed, 3);
  });

  test('(a) 3× neprevzato za 2 h, nic převzatého → 🔴 s důvodem', () => {
    const a = run({ entries: fails(3) });
    assert.equal(a.stage, '🔴');
    assert.equal(a.routinesStall.stalled, true);
    assert.equal(a.routinesStall.failed, 3);
    assert.deepEqual(a.reasons, ['Routines nepřebírají práci (3× bez převzetí za 2 h) — pravděpodobně limit účtu']);
  });

  test('(a2) bez-vysledku (pomocníci po inFlightTimeoutMin) se počítá stejně; řádky štítek a stín ne', () => {
    assert.equal(run({ entries: fails(3, { druh: 'recenzent', vysledek: 'bez-vysledku' }) }).stage, '🔴');
    const noise = [...fails(2), row(30, 'neprevzato', { resolvedMin: 10, druh: 'stitek' }), row(30, 'neprevzato', { resolvedMin: 10, mode: 'shadow' })];
    assert.equal(run({ entries: noise }).stage, '🟢');
  });

  test('(b) 3× neprevzato + 1× uspech v okně → 🟢', () => {
    const a = run({ entries: [...fails(3), row(100, 'uspech', { resolvedMin: 15 })] });
    assert.equal(a.stage, '🟢');
    assert.equal(a.routinesStall.stalled, false);
    assert.deepEqual(a.reasons, []);
  });

  test('(b2) převzato = uspech, beze-zmeny, ceka-kontroly, neuspech; ceka je neutrální', () => {
    for (const v of ['uspech', 'beze-zmeny', 'ceka-kontroly', 'neuspech']) assert.equal(run({ entries: [...fails(3), row(40, v, { resolvedMin: 5 })] }).stage, '🟢', v);
    assert.equal(run({ entries: [...fails(3), row(5, 'ceka')] }).stage, '🔴');
  });

  test('(c) 2× neprevzato → 🟢', () => {
    const a = run({ entries: fails(2) });
    assert.equal(a.stage, '🟢');
    assert.equal(a.routinesStall.failed, 2);
  });

  test('(d) 3 selhání starší než 2 h → 🟢 (stupeň se vrátí sám, bez uloženého stavu)', () => {
    const old = fails(3, { from: 160 }); // výsledky před 140–160 min
    assert.equal(run({ entries: old }).stage, '🟢');
    assert.equal(run({ entries: fails(3), now: NOW + 2 * HOUR }).stage, '🟢', 'stejná kniha o 2 h později');
  });

  test('(d2) čas záznamu = vysledekTs: spuštěno před 3 h, nepřevzato před 30 min → v okně', () => {
    const late = [0, 1, 2].map((i) => row(180 + i, 'bez-vysledku', { resolvedMin: 30 - i }));
    assert.equal(routinesStall(late, new Date(NOW)).stalled, true);
  });

  test('(e) ruční pauza + zaseknutí → ⛔', () => {
    const a = run({ entries: fails(3), control: { ...fresh, paused: true } });
    assert.equal(a.stage, '⛔');
    assert.deepEqual(a.reasons, ['ruční pauza (/teamwain start)']);
  });

  test('(e2) změřená pojistka + zaseknutí → 🔴 s oběma důvody, zpráva o tokenech', () => {
    const a = run({ entries: fails(3), control: { measurements: [meas(NOW - HOUR, 98)] } }); // pondělí před resetem = závěr týdne, pojistka 97 %
    assert.equal(a.stage, '🔴');
    assert.equal(a.reasons.length, 2);
    assert.ok(stageMessage(a).startsWith('🔴 Tokeny 98 %'), stageMessage(a));
  });

  test('(f) stageMessage zaseknutí: čísla a čas v Praze, bez undefined', () => {
    const a = run({ entries: fails(3) });
    const msg = stageMessage(a, { timeZone: ZONE }); // port: the zone comes from the config (upstream hard-wired Europe/Prague)
    const last = new Date(Date.parse(a.routinesStall.lastTs)).toLocaleTimeString('cs-CZ', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    assert.equal(last, '10:50'); // poslední výsledek před 40 min = 09:50 UTC
    assert.equal(msg, `🔴 Routines nepřebírají práci (3× za 2 h, poslední ${last}) — pravděpodobně limit účtu. Spouští se jen bezpečnost; po 2 h bez chyb se Teamwain rozjede sama. Stav limitu: /limit NN.`);
    assert.equal(/undefined|NaN/.test(msg), false);
    assert.match(stageMessage(a), /poslední 09:50\)/); // port: without a zone option the text is UTC
    assert.equal(/undefined|NaN/.test(stageMessage({ ...a, routinesStall: { stalled: true } })), false, 'neúplný vstup bez undefined');
  });

  test('(g) tokensLine: měření 37 h → upozornění, stupeň 🟢; čerstvé měření bez upozornění; zaseknutí v řádku', () => {
    const a = run({ control: { measurements: [meas(NOW - 37 * HOUR, 20)] } });
    assert.equal(a.stage, '🟢');
    const line = tokensLine(a, new Date(NOW));
    assert.ok(line.includes('měřeno před 37 h'), line);
    assert.ok(line.endsWith(' · ⚠️ měření staré, pošlete /limit NN'), line);
    assert.equal(tokensLine(run(), new Date(NOW)).includes('⚠️'), false);
    assert.ok(tokensLine(run({ entries: fails(3) }), new Date(NOW)).endsWith(' · ⚠️ Routines nepřebírají práci'));
  });

  test('(h) neplatné tw.routinesStall → výchozí hodnoty; platné se použijí', () => {
    for (const bad of [null, 'x', 5, [], { windowMin: -5, minFailed: 0 }, { windowMin: 1.5, minFailed: '2' }, { windowMin: Infinity }]) {
      const a = run({ entries: fails(3), tw: { ...ownerTw, routinesStall: bad } });
      assert.equal(a.routinesStall.windowMin, 120, JSON.stringify(bad));
      assert.equal(a.routinesStall.minFailed, 3, JSON.stringify(bad));
      assert.equal(a.stage, '🔴', JSON.stringify(bad));
    }
    const strict = run({ entries: fails(2), tw: { ...ownerTw, routinesStall: { windowMin: 90, minFailed: 2 } } });
    assert.equal(strict.stage, '🔴');
    assert.ok(strict.reasons[0].includes('za 90 min'), strict.reasons[0]);
  });

  test('mimo owner beze změny: stará větev prahů zaseknutí nepočítá', () => {
    const a = run({ entries: fails(3), tw: { ...ownerTw, mode: undefined } });
    assert.equal(a.mode, undefined);
    assert.equal(a.routinesStall, undefined);
    assert.equal(a.reasons.some((r) => r.includes('Routines')), false);
  });
});
