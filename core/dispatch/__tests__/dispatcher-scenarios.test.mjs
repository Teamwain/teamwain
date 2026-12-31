// Ported from <upstream> scripts/ops/__tests__/{dispatch-scenarios,dispatch-strop,token-watch,usage-probe,stall-watch}.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) - the tests that were
// left out of T2l1b / T2l2 / T2l3 because they run the loop (runTick / stavText) or the systemd templates (T2l5; docs/rozhodnuti/T2l5-smycka-server.md). Titles are the upstream ones (the parity tool matches them).
// Port change: the sample project's data (work-helpers.mjs); the owner is the fixture actor; the unit files are the templates with placeholders (`@UNIT_PREFIX@`, `@USAGE_USER@`, `@USAGE_DIR@` ...).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { opusPaths, validateDispatch } from '../dispatch-model.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { inFlight } from '../dispatch-ledger.mjs';
import { assess } from '../token-watch.mjs';
import { runTick, stavText } from '../dispatcher-tick.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const train = trainConfig();
const paths = opusPaths(cfg, wq);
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

/** runTick with a stub of the Routine start; `seen` = the targets that were started. */
const tick = (o) => runTick({ entries: [], cfg, wq, now: new Date('2026-11-05T10:00:00Z'), paths, releaseLabels, train, repair, actors: ACTORS, ...o });

// SAMOCHOD-8 (#1139): separate concurrency caps - the Implementer (maxParallelSessions) and the helpers (tick.maxParallelHelpers).
describe('#1139: oddělené stropy souběhu a Recenzent B Sonnet', () => {
  const NOW = new Date('2026-11-05T10:00:00Z');
  const live = (druh, target) => ({ ts: '2026-11-05T09:50:00Z', mode: 'live', vysledek: 'ceka', druh, routine: 'x', target, key: `${druh}:x:${target}` });
  const many = (druh, from, n) => Array.from({ length: n }, (_, i) => live(druh, from + i));
  const prs = (...ns) => ns.map((n) => pr(n, { body: 'Refs #999', comments: [{ user: { login: OWNER }, body: '## REPORT pro Chat\n…', created_at: '2026-11-05T09:00:00Z' }] }));
  const run = async (issues, prList, entries, c = cfg) => {
    const seen = [];
    const t = await tick({ snap: snapOf({ issues, prs: prList }), entries, cfg: c, mode: 'live', readSecret: () => ({ ok: true, token: 't', url: 'u', tokenMtime: 1 }), fire: async (r, s, n) => { seen.push(n); return { http: 200, vysledek: 'ceka' }; } });
    return { seen, t };
  };
  const impl = (n) => issue(n, { touches: `src/x${n}.ts` });
  test('(a) 4 živí pomocníci, 0 implementátorů → Implementátor se spustí, další pomocník ne', async () => {
    const r = await run([impl(1)], prs(10), many('recenzent', 90, 4));
    assert.deepEqual(r.seen, [1]);
  });
  test('(b) 5 implementátorů v letu → pomocník se spustí, Implementátor ne', async () => {
    const r = await run([impl(1)], prs(10), many('implementator', 80, 5));
    assert.deepEqual(r.seen, [10]);
  });
  test('(c) 4 pomocníci v letu → další pomocník ne', async () => {
    assert.deepEqual((await run([], prs(10), many('opravar', 90, 4))).seen, []);
    assert.deepEqual((await run([], prs(10), many('opravar', 90, 3))).seen, [10]);
  });
  test('(d) bez maxParallelHelpers = společný strop maxParallelSessions; inFlight bez filtru = součet', async () => {
    const c = { ...cfg, tick: { ...cfg.tick, maxParallelHelpers: undefined } };
    assert.deepEqual((await run([impl(1)], prs(10), many('recenzent', 90, 5), c)).seen, []);
    assert.equal(inFlight([...many('recenzent', 90, 2), ...many('implementator', 80, 1)], [7]), 4);
    assert.equal(inFlight(many('recenzent', 90, 2), [7], { druh: 'implementator' }), 1);
    assert.throws(() => validateDispatch({ ...JSON.parse(JSON.stringify(cfg)), tick: { ...cfg.tick, maxParallelHelpers: 0 } }), /maxParallelHelpers/);
  });
  test('(e) maxFiresPerTick platí dál pro součet; stav ukazuje „v letu impl x/5 · pomocníci y/4“', async () => {
    const r = await run([impl(1), impl(2)], prs(10, 11), [], { ...cfg, tick: { ...cfg.tick, maxFiresPerTick: 3 } });
    assert.equal(r.seen.length, 3);
    const text = stavText({ mode: 'live', entries: [...many('implementator', 80, 2), live('recenzent', 90)], candidates: [], notes: [], now: NOW, cap: 5, helperCap: 4 });
    assert.match(text, /v letu impl 2\/5 · pomocníci 1\/4/);
  });
  test('Recenzent B Sonnet je zapnutý: B bez zásahu → recenzent-b-sonnet, se zásahem → recenzent-b', async () => {
    assert.equal(cfg.routines['recenzent-b-sonnet'].enabled, true);
    const okB = (n, over) => pr(n, { risk: 'B', comments: [{ user: { login: OWNER }, body: '## REPORT pro Chat', created_at: '2026-11-05T09:00:00Z' }, { user: { login: OWNER }, body: `## RECENZE — OK\n<!-- chat-ok:${'a'.repeat(40)} -->`, created_at: '2026-11-05T09:30:00Z', updated_at: '2026-11-05T09:30:00Z' }], ...over });
    const t = await tick({ snap: snapOf({ prs: [okB(30, { reviewOpus: false, reviewDuvod: '' }), okB(31, { reviewOpus: true, reviewDuvod: 'path of the project' })] }), mode: 'shadow', readSecret: () => assert.fail('shadow'), fire: () => assert.fail('shadow') });
    assert.deepEqual(t.entries.map((e) => `${e.target}:${e.routine}`).sort(), ['30:recenzent-b-sonnet', '31:recenzent-b']);
  });
});

// DLUH-173 (#1365): runTick frees an unclaimed Implementer run and starts a new attempt the same day (shadow starts nothing).
describe('DLUH-173: nepřevzaté spuštění v ticku', () => {
  const stale = { ts: '2026-11-05T09:30:00Z', mode: 'live', http: 200, vysledek: 'ceka', druh: 'implementator', routine: 'implementator-sonnet', target: 1, key: 'implementator:1:old' };
  const run = async (mode) => {
    const seen = [];
    const t = await tick({ snap: snapOf({ issues: [issue(1, { touches: 'src/x1.ts' })] }), entries: [stale], mode, readSecret: () => ({ ok: true, token: 't', url: 'u', tokenMtime: 1 }), fire: async (r, s, n) => { seen.push(n); return { http: 200, vysledek: 'ceka' }; } });
    return { seen, t };
  };
  test('live: záznam → neprevzato, místo uvolněno, nový pokus 1×', async () => {
    const { seen, t } = await run('live');
    assert.equal(t.entries[0].vysledek, 'neprevzato');
    assert.deepEqual(seen, [1]);
  });
  test('shadow: nic se nespouští, živý záznam se jen označí v evidenci', async () => {
    const { seen, t } = await run('shadow');
    assert.deepEqual(seen, []);
    assert.equal(t.entries[0].vysledek, 'neprevzato');
  });
});

describe('dispatch-strop', () => {
  const NOW = new Date('2026-11-05T10:00:00Z');
  test('stavText: „(strop botem)“ jen při přepsání', () => {
    const base = { mode: 'live', entries: [], candidates: [], notes: [], now: NOW, cap: 4, helperCap: undefined };
    assert.match(stavText({ ...base, stropBot: true }), /v letu 0\/4 \(strop botem\)/);
    assert.doesNotMatch(stavText(base), /strop botem/);
  });
});

describe('token watch in the tick', () => {
  const tw = cfg.tokenWatch;
  const RESET = Date.parse('2026-11-02T00:00:00Z');
  const at = (days) => new Date(RESET + days * 86_400_000);
  const m = (pct, days) => ({ ts: at(days).toISOString(), pct });
  test('⛔ a pauza = 0 volání /fire', async () => {
    const a = assess({ tw, entries: [], now: at(3), control: { measurements: [m(30, 2.9)], paused: true } });
    assert.equal(a.stage, '⛔');
    const p = pr(10, { labels: ['ship-blocked'], headDate: at(2).toISOString(), comments: [], files: ['src/a.ts'] });
    const t = await tick({ snap: snapOf({ now: at(3), prs: [p] }), mode: 'live', now: at(3), stage: a.stage, readSecret: () => assert.fail('nic'), fire: () => assert.fail('fire při ⛔') });
    assert.equal(t.fired, 0);
  });
});

describe('the loop stays small', () => {
  test('dispatcher.mjs zůstává ≤ 350 řádků', () => {
    assert.ok(readFileSync(new URL('../dispatcher.mjs', import.meta.url), 'utf8').split('\n').length <= 351);
    for (const f of readdirSync(new URL('..', import.meta.url)).filter((x) => /^(dispatcher.*|recenzent-sign-daemon|daemon-closure)\.mjs$/.test(x))) assert.ok(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n').length <= 351, f);
  });
});

describe('usage probe: the server templates', () => {
  const dir = new URL('../../../templates/server/dispatcher/', import.meta.url);
  const read = (f) => readFileSync(new URL(f, dir), 'utf8');
  const service = read('@UNIT_PREFIX@-dispatch-usage.service');
  const timer = read('@UNIT_PREFIX@-dispatch-usage.timer');
  const install = read('install.sh');
  test('service: oneshot, uživatel sondy, bez shellu, zpevnění, cesta = paths.usagePct', () => {
    assert.match(service, /^Type=oneshot$/m);
    assert.match(service, /^User=@USAGE_USER@$/m);
    assert.ok(service.includes('ExecStart=@NODE@ @PREFIX@/usage-probe.mjs --out @USAGE_DIR@/pct\n'));
    for (const l of ['TimeoutStartSec=120', 'NoNewPrivileges=yes', 'PrivateTmp=yes', 'ProtectSystem=strict']) assert.match(service, new RegExp(`^${l}$`, 'm'));
    assert.match(service, /^ReadWritePaths=@USAGE_DIR@ @USAGE_HOME@\/\.claude( |$)/m);
    assert.doesNotMatch(service, /^OnFailure=/m);
  });
  test('timer: :05 a :35, Persistent', () => {
    assert.match(timer, /^OnCalendar=\*-\*-\* \*:05,35:00$/m);
    assert.match(timer, /^Persistent=true$/m);
    assert.match(timer, /^Unit=@UNIT_PREFIX@-dispatch-usage\.service$/m);
  });
  test('install.sh: jednotky, skript, zapnutí i odinstalace', () => {
    assert.match(install, /^UNITS=\([^)]*@UNIT_PREFIX@-dispatch-usage\.service @UNIT_PREFIX@-dispatch-usage\.timer[^)]*\)$/m);
    assert.match(install, /run install -m 644 -o root -g root "\$HERE\/usage-probe\.mjs" "\$PREFIX\/usage-probe\.mjs"/);
    assert.match(install, /sctl enable --now @UNIT_PREFIX@-dispatch-usage\.timer/);
    assert.match(install, /sctl disable --now @UNIT_PREFIX@-dispatch-usage\.timer \|\| true/);
  });
});
