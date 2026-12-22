// Ported from <upstream> scripts/ops/__tests__/dispatch-tempo.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the commands run over the core (`processCommands`) through bot-helpers.mjs (the sender check is the adapter's,
// the bot test of the notify adapter, bot.test.mjs), the data of the project (limits, ceiling, token-watch) come from the sample project. Rest 1:1. No network.
// DISPECER-TEMPO-1 (#1780): tempo Teamwain ve stupních — `/tempo usporne|normalne|naplno` (bot PM) a preset v adaptiveCaps.
// Čisté funkce nad syntetickými daty, bez sítě. Cesty se neuvádějí doslova (konfigurace přes loadDispatch / loadWorkQueue).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adaptiveCaps, tempoOf } from '../adaptive-cap.mjs';
import { planCaps } from '../dispatch-work.mjs';
import { readControl, writeControl, withStrop, tempoLevel, TEMPO_DEFAULT, TEMPO_LEVELS } from '../dispatch-control.mjs';
import { loadDispatch, wq } from './work-helpers.mjs';
import { processUpdates } from './bot-helpers.mjs';

const cfg = loadDispatch();
const NOW = new Date('2026-11-26T12:00:00Z'); // čtvrtek, reset v pondělí 30. 11. 22:00 Praha
const RESET = new Date('2026-11-23T21:00:00Z');
const FIXED = { impl: wq.limits.maxParallelSessions, helpers: cfg.tick.maxParallelHelpers };
// Incident 26. 11.: tokeny 36 % / plán 57 %, kapitán pomalý, zásobník plný → bez tempa souběh 1.
const watchOf = (o = {}) => ({ stage: '🟢', measured: true, used: 36, plan: 57, forecast: 50, pctPerUnit: 0.05, reset: RESET, ...o });
const caps = (o = {}) => adaptiveCaps({ watch: watchOf(), backlog: 7, throughput: 0.17, cfg, fixed: FIXED, now: NOW, unitsPerSession: 4, ...o });
const FUTURE = '2026-11-30T21:00:00.000Z';
const PAST = '2026-11-23T21:00:00.000Z';
const ctl = (level, until = FUTURE) => ({ level, until });
const ID = 7;
const msg = (text, id = 1) => ({ id, text, date: 1 });
const run = (texts, control = { measurements: [] }) => processUpdates(texts.map((t, i) => msg(t, i + 1)), control, { allowedId: ID, now: NOW, stav: () => 'stav', tempo: { maxImpl: 5, weekReset: cfg.tokenWatch.weekReset } }); // port: the reset of the week (zone of the project) is data

describe('konfigurace stupňů', () => {
  test('tři stupně, výchozí naplno; bot zná stejný výčet a výchozí', () => {
    const levels = Object.keys(cfg.adaptive.tempo).filter((k) => !k.startsWith('$'));
    assert.deepEqual(levels.sort(), [...TEMPO_LEVELS].sort());
    assert.equal(cfg.adaptive.defaultTempo, 'naplno');
    assert.equal(TEMPO_DEFAULT, cfg.adaptive.defaultTempo);
  });
  test('normálně = dnešní výchozí hodnoty kódu (20 / 15 / 3)', () => {
    assert.deepEqual(cfg.adaptive.tempo.normalne, { underPlanGapPct: 20, forecastMarginPct: 15, underPlanMinImpl: 3 });
  });
});

describe('(i) bot /tempo', () => {
  test('/tempo naplno → control.tempo do resetu + odpověď s účinkem', () => {
    const r = run(['/tempo naplno']);
    assert.deepEqual(r.control.tempo, { level: 'naplno', until: FUTURE });
    assert.equal(r.replies.length, 1);
    assert.match(r.replies[0], /^Tempo: naplno — Implementátoři bez stropu pod plánem \(drží jen kolize, pojistka, Hlídač, \/strop\), do resetu 30\. 11\. 22:00$/);
  });
  test('úsporně s diakritikou i velkým písmenem příkazu projde', () => {
    assert.equal(run(['/tempo úsporně']).control.tempo.level, 'usporne');
    assert.equal(run(['/Tempo normálně']).control.tempo.level, 'normalne');
    assert.equal(tempoLevel('NAPLNO'), 'naplno');
  });
  test('/tempo turbo → odpověď s výčtem, nic se neuloží', () => {
    const before = { measurements: [], tempo: ctl('usporne') };
    const r = run(['/tempo turbo'], before);
    assert.deepEqual(r.control.tempo, ctl('usporne'));
    assert.match(r.replies[0], /usporne \| normalne \| naplno/);
    assert.match(r.replies[0], /nic se nezměnilo/);
  });
  test('/tempo bez argumentu = zpět na výchozí', () => {
    const r = run(['/tempo'], { measurements: [], tempo: ctl('usporne') });
    assert.equal(r.control.tempo, null);
    assert.match(r.replies[0], /výchozí/);
  });
  test('neznámý příkaz vypíše /tempo', () => assert.match(run(['/rychle']).replies[0], /\/tempo usporne\|normalne\|naplno/));
  test('cizí odesílatel nic nezmění', () => {
    const r = processUpdates([{ ...msg('/tempo usporne'), foreign: true }], { measurements: [] }, { now: NOW, stav: () => '' }); // dropped by the adapter (sender 8 is not the allowed user)
    assert.equal(r.control.tempo, undefined);
    assert.equal(r.replies.length, 0);
  });
  test('control.json zachová tempo; neplatný tvar se zahodí; withStrop ho předá do wq.limits', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'tempo-')), 'control.json');
    writeControl(file, { measurements: [], tempo: ctl('usporne') });
    const c = readControl(file);
    assert.deepEqual(c.tempo, ctl('usporne'));
    writeControl(file, { measurements: [], tempo: { level: 'turbo', until: FUTURE } });
    assert.equal(readControl(file).tempo, null);
    assert.ok(!readFileSync(file, 'utf8').includes('turbo'));
    assert.deepEqual(withStrop(wq, cfg, c).limits.tempo, ctl('usporne'));
    assert.equal(withStrop(wq, cfg, { measurements: [] }), wq);
  });
});

describe('(ii) adaptiveCaps podle stupně', () => {
  test('bez tempa (výchozí naplno) pod plánem → bez stropu (hardMax) a důvod', () => {
    const r = caps();
    assert.equal(r.impl, cfg.adaptive.hardMax);
    assert.match(r.reason, /tempo naplno/);
    assert.ok(r.helpers >= FIXED.helpers);
  });
  test('úsporně → impl ≤ 1 i hluboko pod plánem', () => {
    const r = caps({ tempo: ctl('usporne'), watch: watchOf({ used: 5, forecast: 10 }), throughput: 30, backlog: 0 });
    assert.ok(r.impl <= 1);
    assert.match(r.reason, /tempo usporne/);
    assert.ok(!r.reason.includes('pod plánem'));
  });
  test('normálně → dnešní chování: mezera 21 bodů → 3, mezera pod 20 → 1', () => {
    assert.equal(caps({ tempo: ctl('normalne') }).impl, 3);
    assert.equal(caps({ tempo: ctl('normalne'), watch: watchOf({ used: 45 }) }).impl, 1);
  });
  test('naplno → bez stropu i při mezeře 2 body (incident: souběh 1)', () => assert.ok(caps({ tempo: ctl('naplno'), watch: watchOf({ used: 55 }) }).impl >= 12));
  test('naplno: fixed.impl 5, propustnost 1, zásobník 5 → impl ≥ 12 (hardMax), pomocníci > 4', () => {
    const r = caps({ tempo: ctl('naplno'), throughput: 1, backlog: 5, fixed: { impl: 5, helpers: 4 } });
    assert.equal(r.impl, cfg.adaptive.hardMax);
    assert.ok(r.impl >= 12);
    assert.ok(r.helpers > 4);
  });
  test('maxFiresPerTick je v konfiguraci prakticky bez stropu', () => assert.ok(cfg.tick.maxFiresPerTick >= 30));
  test('normalne / usporne dál drží fixed.impl', () => {
    assert.equal(caps({ tempo: ctl('normalne'), fixed: { impl: 2, helpers: 4 } }).impl, 2);
    assert.equal(caps({ tempo: ctl('normalne') }).impl, 3);
  });
  test('planCaps bere tempo z wq.limits.tempo (control přes withStrop)', () => {
    const snap = { now: NOW, prs: [], recentPrs: [], issues: [] };
    const r = planCaps(snap, { cfg, wq: { ...wq, limits: { ...wq.limits, tempo: ctl('usporne') } }, watch: watchOf({ used: 5 }), entries: [], repair: {}, train: { labels: {} } });
    assert.ok(r.impl <= 1);
    assert.match(r.reason, /tempo usporne/);
  });
});

describe('(iii) platnost do resetu', () => {
  test('until v minulosti → výchozí tempo (naplno), ne uložený stupeň', () => {
    const r = caps({ tempo: ctl('usporne', PAST) });
    assert.equal(r.impl, cfg.adaptive.hardMax);
    assert.match(r.reason, /tempo naplno/);
  });
  test('neznámý stupeň / nečitelné until → výchozí', () => {
    assert.equal(tempoOf(cfg.adaptive, ctl('turbo'), NOW).level, 'naplno');
    assert.equal(tempoOf(cfg.adaptive, ctl('usporne', 'zítra'), NOW).level, 'naplno');
    assert.equal(tempoOf(cfg.adaptive, ctl('$comment'), NOW).level, 'naplno');
    assert.equal(tempoOf({ ...cfg.adaptive, tempo: undefined }, ctl('usporne'), NOW), null);
  });
});

describe('(iv) přednost pojistky, Hlídače, /strop a pauzy před naplno', () => {
  test('🔴 → ≤ 1', () => assert.ok(caps({ tempo: ctl('naplno'), watch: watchOf({ stage: '🔴' }) }).impl <= 1));
  test('⛔ (pojistka / pauza = stupeň ⛔ z Hlídače) → nic', () => {
    assert.deepEqual(caps({ tempo: ctl('naplno'), watch: watchOf({ stage: '⛔', paused: true }) }), { impl: 0, helpers: 0, reason: 'stupeň ⛔ — nic' });
  });
  test('🟡 → spodní mez se nepoužije', () => assert.equal(caps({ tempo: ctl('naplno'), watch: watchOf({ stage: '🟡' }) }).impl, 1));
  test('/strop 2 → 2 i v naplno', () => assert.equal(caps({ tempo: ctl('naplno'), manual: 2 }).impl, 2));
  test('🔴 → pomocníci se na maximum nezvedají', () => assert.ok(caps({ tempo: ctl('naplno'), watch: watchOf({ stage: '🔴' }), backlog: 0 }).helpers < FIXED.helpers));
});
