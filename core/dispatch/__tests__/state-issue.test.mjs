// Ported from <upstream> scripts/ops/__tests__/state-issue.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the zone of the project is a parameter, the source word of a value set by the bot is `bot`.
// SAMOCHOD-2 (#1120): tělo issue se stavem Teamwain a krok ticku. Bez sítě (falešný klient).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { controlLine, renderStateBody, stateIssueStep, MAX_BODY } from '../state-issue.mjs';
import { releaseLabels, repair, wq as WQ0 } from './work-helpers.mjs';

const TZ = 'Europe/Prague'; // port: the zone of the project is a parameter (upstream: `Praha` in the text)

const NOW = new Date('2026-11-12T10:00:00Z');
const fs = (over = {}) => ({
  now: NOW.toISOString(),
  prs: [{ number: 10, title: 'Titul <script>alert(1)</script> `x`', draft: true, labels: ['a'], refs: [1], head: 'abc', checks: { success: [], failure: [], pending: [], action_required: [] }, trainStatuses: [], next: 'čeká na REPORT' }],
  queue: [{ number: 20, label: 'prompt:pripraveno', model: 'sonnet', priority: 1 }],
  failedRuns: [], ...over,
});
const STAV = 'Teamwain: režim live, v letu 0\n• žádný kandidát\n• nespustitelne #20';
const input = (o = {}) => ({ timeZone: TZ, stav: `${STAV}\nTokeny: 🟢 12 %`, tokens: 'Tokeny: 🟢 12 %', stage: '🟢', factoryState: fs(), now: NOW, ...o });
const jsonOf = (body) => JSON.parse(/```json\n([\s\S]*?)\n```/.exec(body)[1]);

describe('renderStateBody', () => {
  test('deterministické pro fixní vstup + hlavička', () => {
    const a = renderStateBody(input());
    assert.equal(a, renderStateBody(input()));
    assert.match(a, /2026-11-12T10:00:00.000Z UTC · 12\. 11\. 11:00 Europe\/Prague · stupeň 🟢/);
    assert.equal(a.split('\n').filter((l) => l.startsWith('Tokeny:')).length, 1);
  });
  test('JSON blok je platný a má řádky pr / fronta / souhrn', () => {
    const rows = jsonOf(renderStateBody(input()));
    assert.deepEqual(rows.map((r) => r.typ), ['pr', 'fronta', 'souhrn']);
    assert.equal(rows[1].duvod, 'nespustitelne');
    assert.equal(rows[1].priorita, 1);
  });
  test('titul bez < > a backticků, ≤ 80 znaků', () => {
    const rows = jsonOf(renderStateBody(input({ factoryState: fs({ prs: [{ ...fs().prs[0], title: `<script>\`${'x'.repeat(200)}` }] }) })));
    assert.doesNotMatch(rows[0].titul, /[<>`]/);
    assert.ok(rows[0].titul.length <= 80);
    assert.doesNotMatch(JSON.stringify(jsonOf(renderStateBody(input()))), /<script>/);
  });
  test('> 60 000 znaků se ořízne a JSON zůstane platný', () => {
    const prs = Array.from({ length: 2000 }, (_, i) => ({ ...fs().prs[0], number: i, title: 'T'.repeat(80), next: 'N'.repeat(120) }));
    const body = renderStateBody(input({ factoryState: fs({ prs }) }));
    assert.ok(body.length <= MAX_BODY);
    assert.match(body, /ořezán/);
    assert.equal(jsonOf(body).at(-1).typ, 'souhrn');
  });
});

const client = (fail) => {
  const calls = [];
  return { calls, call: async (m, p, b) => { calls.push({ m, p, b }); if (fail) { const e = new Error('x'); e.status = fail; throw e; } return {}; }, paginate: async () => [], raw: async () => ({}) };
};
const buildOptions = { labels: releaseLabels, repair, wq: WQ0 }; // port: the project files buildState reads by default come from the fixture project
const step = (c, o = {}) => stateIssueStep({ timeZone: TZ, buildOptions, client: c, cfg: { stateIssue: { number: 99 } }, stav: STAV, tokens: 'Tokeny: x', stage: '🟢', now: NOW, live: true, factory: async () => fs(), ...o });

describe('stateIssueStep', () => {
  test('number null → nic', async () => {
    const c = client();
    const r = await step(c, { cfg: { stateIssue: { number: null } } });
    assert.deepEqual(r.lines, []);
    assert.equal(c.calls.length, 0);
  });
  test('změna → 1 PATCH jen s body; beze změny → žádný', async () => {
    const c = client();
    const r = await step(c);
    assert.equal(c.calls.length, 1);
    assert.equal(c.calls[0].m, 'PATCH');
    assert.equal(c.calls[0].p, '/issues/99');
    assert.deepEqual(Object.keys(c.calls[0].b), ['body']);
    const r2 = await step(c, { prevHash: r.hash });
    assert.equal(c.calls.length, 1);
    assert.deepEqual(r2.lines, []);
  });
  test('shadow → jen řádek, bez PATCH', async () => {
    const c = client();
    const r = await step(c, { live: false });
    assert.equal(c.calls.length, 0);
    assert.match(r.lines[0], /^stín: stav issue #99/);
  });
  test('403 → řádek, tick dál, otisk se nemění', async () => {
    const r = await step(client(403), { prevHash: 'old' });
    assert.match(r.lines[0], /zápis selhal \(HTTP 403\)/);
    assert.equal(r.hash, 'old');
  });
  test('token ve stav i v titulu PR je v těle zamaskován', async () => {
    const tok = [`ghp_${'a'.repeat(30)}`, `github_pat_${'B1_'.repeat(10)}`, `sk-ant-${'c'.repeat(20)}`];
    const prs = [{ ...fs().prs[0], title: `Oprava ${tok[0]} a ${tok[1]}`, next: tok[2] }];
    const c = client();
    await step(c, { stav: `${STAV}\n${tok.join(' ')}`, factory: async () => fs({ prs }) });
    const body = c.calls[0].b.body;
    for (const t of tok) assert.ok(!body.includes(t.slice(0, 12)), t.slice(0, 8));
    assert.match(body, /\[skryto\]/);
  });
  test('lines se připojí do pole ticku', async () => {
    const tl = [];
    await step(client(), { lines: tl });
    assert.equal(tl.length, 1);
  });
});

describe('V1-METRIKY-A (#1471): sekce Metriky', () => {
  const metrics = {
    okno: { od: '2026-11-12T10:00:00.000Z', do: '2026-11-19T10:00:00.000Z' }, pocetSloucenych: 3, computedAt: '2026-11-19T10:00:00.000Z',
    cena: { jednotkyTydne: 12, zaSloucenyPr: 4, podleModelu: { opus: 0, sonnet: 12, haiku: 0 } }, bezZasahu: { pocet: 2, z: 3, podil: 0.667 },
    chyby: { pocet: 1, cisla: [7], poznamka: 'x' }, zasahy: { pocet: 5, klepnuti: null, klepnutiDuvod: 'x', poznamka: 'x' }, cekani: { pocet: 2, medianH: 3, maxH: 5 }, duvod: null,
  };
  test('sekce se vykreslí (5 řádků) a souhrn nese objekt metriky', () => {
    const body = renderStateBody(input({ metrics }));
    assert.match(body, /## Metriky \(7 dní, 19\. 11\. 11:00 Europe\/Prague\)/);
    assert.equal(body.split('\n').filter((l) => /^[1-5]\. /.test(l)).length, 5);
    assert.match(body, /1\. Cena za sloučený PR: 4 j\./);
    const rows = jsonOf(body);
    assert.equal(rows.at(-1).typ, 'souhrn');
    assert.equal(rows.at(-1).metriky.cena.zaSloucenyPr, 4);
  });
  test('bez metrik se sekce nevykreslí (zpětně kompatibilní)', () => {
    const body = renderStateBody(input());
    assert.doesNotMatch(body, /Metriky/);
    assert.equal(jsonOf(body).at(-1).metriky, undefined);
  });
  test('limit 60 000 znaků drží i s metrikami', () => {
    const prs = Array.from({ length: 2000 }, (_, i) => ({ ...fs().prs[0], number: i, title: 'T'.repeat(80), next: 'N'.repeat(120) }));
    const body = renderStateBody(input({ factoryState: fs({ prs }), metrics }));
    assert.ok(body.length <= MAX_BODY);
    assert.equal(jsonOf(body).at(-1).typ, 'souhrn');
  });
});

// PULPIT-V2-RIZENI-1 (#1704): řádek „Řízení“ — jen čísla, výčet a datum; pod řádkem `Teamwain:`.
describe('controlLine + renderStateBody(control)', () => {
  const CFG = { adaptive: { enabled: true }, tokenWatch: { safetyPct: 90, weekReset: { timezone: 'Europe/Prague' } }, bot: { maxParallelSessionsCeiling: 6 } };
  const WQ = { limits: { maxParallelSessions: 5 } };
  const line = (control, o = {}) => controlLine({ control, cfg: CFG, wq: WQ, now: NOW, ...o });
  test('vše výchozí', () => {
    assert.equal(line({ measurements: [], paused: false, offset: 0 }), 'Řízení: pauza ne · strop auto (konfigurace) · pojistka 90 % (konfigurace)');
    assert.equal(line({ paused: false }, { cfg: { ...CFG, adaptive: { enabled: false } } }), 'Řízení: pauza ne · strop 5 (konfigurace) · pojistka 90 % (konfigurace)');
  });
  test('strop a pojistka z bota s platností', () => {
    const c = { paused: false, maxParallelSessions: 2, safetyPctOverride: { pct: 97, until: '2026-11-16T21:00:00.000Z' } };
    assert.equal(line(c), 'Řízení: pauza ne · strop 2 (bot) · pojistka 97 % (bot, do 16. 11. 22:00)');
    assert.equal(line({ ...c, maxParallelSessions: 3 }), 'Řízení: pauza ne · strop 3 (bot) · pojistka 97 % (bot, do 16. 11. 22:00)');
    assert.match(line({ ...c, safetyPctOverride: { pct: 97, until: '2026-11-01T00:00:00Z' } }), /pojistka 90 % \(konfigurace\)$/, 'prošlý override = konfigurace');
    assert.match(line({ ...c, maxParallelSessions: 99 }), /strop auto \(konfigurace\)/, 'strop nad stropem stropu = konfigurace');
  });
  test('pauza a nečitelný control.json', () => {
    assert.match(line({ paused: true }), /^Řízení: pauza ano · /);
    assert.equal(line({ measurements: [], paused: true, offset: 0, corrupt: true }), 'Řízení: pauza ano (control.json nečitelný) · strop auto (konfigurace) · pojistka 90 % (konfigurace)');
  });
  test('řádek jde hned pod Teamwain:, starý Řízení: se nezdvojí', () => {
    const body = renderStateBody(input({ stav: `${STAV}\nŘízení: stará`, control: line({ paused: false }) }));
    const ls = body.split('\n');
    assert.equal(ls[ls.findIndex((l) => l.startsWith('Teamwain:')) + 1], line({ paused: false }));
    assert.equal(ls.filter((l) => l.startsWith('Řízení:')).length, 1);
  });
  test('stateIssueStep s control zapíše řádek do těla', async () => {
    const c = client();
    await step(c, { cfg: { ...CFG, stateIssue: { number: 99 } }, wq: WQ, control: { paused: true } });
    assert.match(c.calls[0].b.body, /\nŘízení: pauza ano · strop auto \(konfigurace\)/);
  });
});
