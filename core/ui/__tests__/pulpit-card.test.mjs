// T23b (#452): the Pulpit cards - the usage trend of 4 weeks + the bar against the limit, and the tile "Passed on the first try" (retro ledger of T20a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LEDGER_FILE } from '#core/dispatch/ledger-path.mjs';
import { TREND_WEEKS, usageCard, usageProblems } from '../usage-card.mjs';
import { RETRO_CARD_FILE, buildRetro, retroCard, retroProblems } from '../retro-card.mjs';
import { validateStatus } from '../status.mjs';
import { render, STRINGS } from '../render.mjs';
import { sampleStatus } from './fixture.mjs';

const NOW = new Date('2026-12-16T12:00:00Z');
const WEEK = new Date('2026-12-14T00:00:00Z');
const row = (o) => ({ issue: 1, role: 'implementator', model: 'sonnet', pctWeek: 2, estimated: true, ts: '2026-12-15T09:00:00Z', run: 'r', ...o });
const rows = [
  row({ issue: 1, pctWeek: 4, run: 'a' }), row({ issue: 2, pctWeek: 2, run: 'b' }), // this week: 6 % on 2 tasks
  row({ issue: 3, pctWeek: 10, ts: '2026-12-09T09:00:00Z', run: 'c' }), // last week
  row({ issue: 4, pctWeek: 30, ts: '2026-11-25T09:00:00Z', run: 'd' }), // 3 weeks ago
];
const card = () => usageCard({ rows, repo: 'acme/demo', now: NOW, weekStart: WEEK });

test('the trend has 4 weeks, oldest first, the last one is this week; a week with no rows is "0 tasks", not a made-up number', () => {
  const w = card().weeks;
  assert.equal(w.length, TREND_WEEKS);
  assert.deepEqual(w.map((x) => x.weekStart.slice(0, 10)), ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepEqual(w.map((x) => x.tasks), [1, 0, 1, 2]);
  assert.equal(w[1].total.pctWeek, null, 'no rows = unknown, not 0');
  assert.deepEqual(w[3].total, { tokens: null, pctWeek: 6 });
  assert.deepEqual(w[3].average, { tokens: null, pctWeek: 3 });
  assert.doesNotMatch(JSON.stringify(card()), /costUsd|usd/i, 'no money');
});

test('validateStatus: the trend is optional, but a wrong shape, an extra field or a 5th week is refused', () => {
  assert.deepEqual(validateStatus({ ...sampleStatus(), usage: card() }), []);
  const { weeks, ...old } = card(); assert.ok(weeks);
  assert.deepEqual(usageProblems({ usage: old }), [], 'an older document without the trend stays valid');
  const bad = (f) => usageProblems({ usage: f(structuredClone(card())) }).length > 0;
  assert.ok(bad((c) => { c.weeks.push(c.weeks[0]); return c; }));
  assert.ok(bad((c) => { c.weeks[0].title = 'x'; return c; }));
  assert.ok(bad((c) => { c.weeks[0].costUsd = 1; return c; }));
  assert.ok(bad((c) => { c.weeks[0].total.pctWeek = -1; return c; }));
  assert.ok(bad((c) => { c.weeks[0].weekStart = 'soon'; return c; }));
});

test('render: the bar of this week against the limit, the 4 weeks and the average - in en / cs / de, with labels for a screen reader', () => {
  for (const [lang, head] of [['en', 'Last 4 weeks'], ['cs', 'Poslední 4 týdny'], ['de', 'Letzte 4 Wochen']]) {
    const html = render({ ...sampleStatus(), usage: card() }, lang);
    assert.ok(html.includes(`<h4>${head}</h4>`), lang);
    assert.equal((html.match(/<ol class="trend">[\s\S]*?<\/ol>/)[0].match(/<progress/g) ?? []).length, 3, 'a bar only for the weeks that have a number');
    assert.match(html, /<progress class="bar" max="100" value="6" aria-label="[^"]+">/, lang); // this week 6 %
    assert.match(html, /aria-label="[^"]*2026-12-14[^"]*"/, lang);
    assert.doesNotMatch(html, /style=/, 'CSP style-src self: no inline style');
  }
  assert.match(render({ ...sampleStatus(), usage: card() }, 'cs'), /Tento týden se spotřebovalo 6 % týdenního limitu/);
});

test('render: a share above 100 % fills the bar to the end and the text keeps the real number; unknown percentage = a sentence, no bar of 0', () => {
  const over = structuredClone(card()); over.total.pctWeek = 140; over.weeks[3].total.pctWeek = 140;
  const html = render({ ...sampleStatus(), usage: over }, 'en');
  assert.match(html, /value="100"/); assert.ok(html.includes('140 %'));
  const tokens = structuredClone(card()); tokens.total.pctWeek = null; tokens.weeks.forEach((w) => { w.total.pctWeek = null; w.average.pctWeek = null; w.total.tokens = w.tasks ? 500 : null; w.average.tokens = w.tasks ? 250 : null; });
  const h2 = render({ ...sampleStatus(), usage: tokens }, 'en');
  assert.ok(h2.includes(STRINGS.en['usage.limit.unknown'])); assert.doesNotMatch(h2.match(/id="usage"[\s\S]*?<\/ol>/)[0], /<progress/);
  assert.ok(h2.includes('500 tokens in total'));
});

test('render: nothing from the document is injected - a hostile week date, number and role are escaped or dropped', () => {
  const evil = structuredClone(card()); evil.weeks[0].weekStart = '<img src=x onerror=1>'; evil.weeks[1].tasks = '<b>'; evil.top = [{ number: 1, kind: 'issue', url: null, roles: ['<script>'], runs: 1, value: 1 }];
  const html = render({ ...sampleStatus(), usage: evil }, 'en');
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>') && !html.includes('<b>'));
});

const retroRow = (o) => ({ issue: 10, pr: 11, outcome: 'merged', rounds: 1, causes: [], area: 'core/ui', ts: '2026-12-15T09:00:00Z', ...o });

test('retroCard: first try = merged after 1 round and no STOP / budget of the same task; windows of 7 and 30 days; no rows = null', () => {
  const r = [
    retroRow({ issue: 1 }), retroRow({ issue: 2, rounds: 2 }), // 1 of 2 this week
    retroRow({ issue: 3 }), retroRow({ issue: 3, outcome: 'stop', causes: ['unknown'], rounds: null }), // stopped once: not first try
    retroRow({ issue: 4, ts: '2026-12-01T09:00:00Z' }), // in the month only
    retroRow({ issue: 5, ts: '2026-10-01T09:00:00Z' }), // out of both
  ];
  const c = retroCard({ rows: r, now: NOW });
  assert.deepEqual(c.week, { tasks: 3, firstPass: 1, pct: 33 });
  assert.deepEqual(c.month, { tasks: 4, firstPass: 2, pct: 50 });
  assert.equal(retroCard({ rows: [], now: NOW }), null);
});

test('snapshot (T20b #459): after the reader and the definition were unified with the retro ledger the tile is exactly what it was', () => {
  const r = [
    retroRow({ issue: 1 }), retroRow({ issue: 2, rounds: 2 }), retroRow({ issue: 3, outcome: 'stop', pr: null, rounds: null, causes: ['stop-missing-info'] }),
    retroRow({ issue: 4, ts: '2026-12-01T09:00:00Z' }), retroRow({ issue: 5, ts: '2026-10-01T09:00:00Z' }),
  ];
  assert.deepEqual(retroCard({ rows: r, now: NOW }), { week: { tasks: 3, firstPass: 1, pct: 33 }, month: { tasks: 4, firstPass: 2, pct: 50 }, trend: [{ stops: 0, fixRounds: 0 }, { stops: 0, fixRounds: 0 }, { stops: 0, fixRounds: 0 }, { stops: 1, fixRounds: 1 }] }); // T20c (#483): the tile is unchanged, the trend is new
});

test('buildRetro reads the file next to the dispatch ledger; no file / damaged lines / a symlink = no data, never a throw', () => {
  const root = mkdtempSync(join(tmpdir(), 'retro-card-'));
  assert.equal(buildRetro({ config: {}, root, now: NOW }), null);
  const dir = join(root, '.teamwain/state'); mkdirSync(dir, { recursive: true });
  const file = join(root.toString(), DEFAULT_LEDGER_FILE.replace('dispatch-ledger.jsonl', RETRO_CARD_FILE));
  writeFileSync(file, `garbage\n${JSON.stringify(retroRow({}))}\n{"issue":"x"}\n`);
  assert.equal(buildRetro({ config: {}, root, now: NOW }).month.tasks, 1);
  const other = mkdtempSync(join(tmpdir(), 'retro-link-'));
  mkdirSync(join(other, '.teamwain/state'), { recursive: true });
  symlinkSync(file, join(other, '.teamwain/state', RETRO_CARD_FILE));
  assert.equal(buildRetro({ config: {}, root: other, now: NOW }), null, 'a symlink is refused');
});

test('the public document carries only counts: a cause, an area or a text in `retro` is refused', () => {
  const ok = { week: { tasks: 3, firstPass: 1, pct: 33 }, month: { tasks: 4, firstPass: 2, pct: 50 } };
  assert.deepEqual(validateStatus({ ...sampleStatus(), retro: ok }), []);
  assert.deepEqual(validateStatus({ ...sampleStatus(), retro: null }), []);
  const bad = (f) => retroProblems({ retro: f(structuredClone(ok)) }).length > 0;
  assert.ok(bad((r) => { r.week.causes = ['ci-failure']; return r; }));
  assert.ok(bad((r) => { r.area = 'core/ui'; return r; }));
  assert.ok(bad((r) => { r.month.firstPass = 9; return r; }), 'more first-try tasks than tasks');
  assert.ok(bad((r) => { r.week.pct = 101; return r; }));
  assert.ok(bad((r) => { r.week.pct = 12.5; return r; }));
});

test('render: the tile shows the percentages, and WITHOUT data it says "no data yet" - not 0 %', () => {
  const retro = { week: { tasks: 3, firstPass: 1, pct: 33 }, month: { tasks: 4, firstPass: 2, pct: 50 } };
  for (const [lang, head] of [['en', 'Passed on the first try'], ['cs', 'Prošlo napoprvé'], ['de', 'Beim ersten Mal durchgegangen']]) {
    const html = render({ ...sampleStatus(), retro }, lang);
    assert.ok(html.includes(`<h3>${head}</h3>`), lang); assert.match(html, /id="firstpass"/);
    assert.ok(html.includes('33 %') && html.includes('50 %'), lang);
    assert.match(html, /<progress class="bar" max="100" value="33" aria-label="[^"]+">/);
    const empty = render(sampleStatus(), lang);
    assert.ok(empty.includes(`<h3>${head}</h3>`) && empty.includes(STRINGS[lang]['firstpass.empty']), lang);
    assert.doesNotMatch(empty.match(/id="firstpass"[\s\S]*?<\/div>/)[0], /<progress|0 %/);
  }
  const noTasks = render({ ...sampleStatus(), retro: { week: { tasks: 0, firstPass: 0, pct: null }, month: { tasks: 4, firstPass: 2, pct: 50 } } }, 'en');
  assert.ok(noTasks.includes('Last 7 days: no tasks'));
});

test('the new texts exist in en / cs / de with the same keys and the same placeholders; the page has no colour of its own', () => {
  const P = createRequirePulpit();
  assert.deepEqual(Object.keys(P.en).sort(), Object.keys(P.cs).sort()); assert.deepEqual(Object.keys(P.en).sort(), Object.keys(P.de).sort());
  const ph = (t) => (t.match(/\{\w+\}/g) ?? []).sort().join();
  for (const k of Object.keys(P.en)) for (const l of ['cs', 'de']) { assert.ok(P[l][k].length > 0, `${l}.${k}`); assert.equal(ph(P[l][k]), ph(P.en[k]), `${l}.${k} placeholders`); }
  for (const l of ['en', 'cs', 'de']) assert.deepEqual(Object.keys(STRINGS[l]).sort(), Object.keys(STRINGS.en).sort());
  assert.doesNotMatch(Object.values(P.en).join(' '), /\$|USD|dollar/i, 'no money in the texts');
  const css = readFileSync(fileURLToPath(new URL('../../../ui/app.css', import.meta.url)), 'utf8');
  const after = css.slice(css.indexOf('/* T23b (#452)')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(after.includes('.trend'));
  assert.doesNotMatch(after, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, 'only var(--token) after the T23b marker');
});
function createRequirePulpit() { return STRINGS_PULPIT; }
import { createRequire } from 'node:module';
const STRINGS_PULPIT = createRequire(import.meta.url)('../../../ui/js/strings-pulpit.js');
const DESK = createRequire(import.meta.url)('../../../ui/js/render-desk.js');

// ── mutations: switch one protection off in a COPY of the source and the matching test must fail (a protection without a test that notices it is not a protection) ──
const HERE = fileURLToPath(new URL('.', import.meta.url));
const SRC = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
function mutate(src, from, to) { assert.equal(src.split(from).length, 2, `the mutated text must occur exactly once: ${from}`); return src.replace(from, to); }
/** Imports a mutated copy of a core/ui module (placed next to the tests so that `#core/...` resolves; removed at once). */
async function loadMutant(name, from, to) {
  const src = readFileSync(fileURLToPath(new URL(`../${name}.mjs`, import.meta.url)), 'utf8');
  const dir = name.includes('/') ? fileURLToPath(new URL(`../${name.slice(0, name.lastIndexOf('/'))}/`, import.meta.url)) : HERE.replace(/__tests__\/?$/, '');
  const file = join(name.includes('/') ? dir : HERE, `${name.split('/').pop()}.mut-${process.pid}.mjs`);
  writeFileSync(file, mutate(src, from, to).replaceAll("from './status.mjs'", "from '../status.mjs'"));
  try { return await import(`${file}?${Date.now()}`); } finally { rmSync(file, { force: true }); }
}
function loadRender(from, to) { // ui/js/render.js is a classic script: evaluate a mutated copy in memory
  const m = { exports: {} };
  new Function('module', 'require', mutate(readFileSync(fileURLToPath(new URL('../../../ui/js/render.js', import.meta.url)), 'utf8'), from, to))(m, (id) => (String(id).includes('render-desk') ? DESK : STRINGS)); // T28e: render.js also needs the Desk renderer
  return m.exports;
}
const retroRows = [
  retroRow({ issue: 1 }),
  retroRow({ issue: 1, pr: null, outcome: 'stop', rounds: null, causes: ['stop-missing-info'], ts: '2026-12-14T09:00:00Z' }),
  retroRow({ issue: 2 }),
];

test('mutation: a task that was stopped once still counts as first try -> the first-try test notices', async () => {
  assert.equal(retroCard({ rows: retroRows, now: NOW }).week.firstPass, 1);
  const m = await loadMutant('../dispatch/retro-ledger', ' && !stopped.has(r.issue)', '');
  assert.equal(m.retroSummary(retroRows, { now: NOW, days: 7 }).firstPass, 2, 'the mutant counts the stopped task');
});
test('mutation: "no tasks" becomes 0 % -> the no-tasks window is no longer null', async () => {
  const rowsMonthOnly = [retroRow({ issue: 4, ts: '2026-12-01T09:00:00Z' })];
  assert.equal(retroCard({ rows: rowsMonthOnly, now: NOW }).week.pct, null);
  const m = await loadMutant('../dispatch/retro-ledger', 'tasks.size === 0 ? null', 'tasks.size === 0 ? 0');
  assert.equal(m.retroSummary(rowsMonthOnly, { now: NOW, days: 7 }).pct, 0);
});
test('mutation: the validators lose a check -> a bad document passes (so the real checks are what refuses it)', async () => {
  const badRetro = { week: { tasks: 1, firstPass: 5, pct: 50 }, month: { tasks: 1, firstPass: 1, pct: 100 } };
  assert.ok(retroProblems({ retro: badRetro }).length > 0);
  const r = await loadMutant('retro-card', 'w.firstPass > (w?.tasks ?? 0)', 'false');
  assert.deepEqual(r.retroProblems({ retro: badRetro }), []);
  const badUsage = { usage: { ...card(), weeks: [...card().weeks, card().weeks[0]] } };
  assert.ok(usageProblems(badUsage).length > 0);
  const u = await loadMutant('usage-card', "if ('weeks' in u) {", 'if (false) {');
  assert.deepEqual(u.usageProblems(badUsage), []);
});
test('mutation: the bar is not capped at 100 -> the over-limit bar test notices; no money guard is not the only thing keeping dollars out', () => {
  const over = structuredClone(card()); over.total.pctWeek = 140;
  assert.match(render({ ...sampleStatus(), usage: over }, 'en'), /<progress class="bar" max="100" value="100"/);
  const R = loadRender('Math.min(100, Math.round(v))', 'Math.round(v)');
  assert.match(R.render({ ...sampleStatus(), usage: over }, 'en'), /value="140"/, 'the mutant draws a bar above its maximum');
});
test('mutation: the empty tile shows a 0 % bar instead of "no data" -> noticed', () => {
  const R = loadRender("var windows = r && typeof r === 'object' ?", "var windows = true ?");
  assert.throws(() => R.render(sampleStatus(), 'en'), 'the mutant breaks (or draws 0 %) without data, the real one says "no data yet"');
});
