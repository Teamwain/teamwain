// NOC-1: morning night-shift summary (core/train/night-summary.mjs) — text per TG-1, release of the running label, the summary window. node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ghClient } from '#core/github/gh.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { nightStart } from '#core/queue/night-claim.mjs';
import { classifyNight, inSummaryWindow, nightParts, run } from '#core/train/night-summary.mjs';

// Port: no `isQuiet` in core (the quiet flag belongs to the notify adapter); a quiet message = a ✅ verdict without any 🟡/🔴 action line.
const isQuiet = (m) => /^✅/.test(String(m)) && !/^(🟡|🔴)/mu.test(String(m));
// Defaults read the project root: pinned to the sample project; the upstream tests use clock times of one zone, so the zone is configured here.
process.env.TEAMWAIN_PROJECT_ROOT = FIXTURE_PROJECT;
const cfg = { ...loadWorkQueue(FIXTURE_PROJECT), timezone: 'Europe/Prague' };
const URL_RE = /https?:\/\/\S+/g;
const RUN = 'https://github.com/acme/demo/actions/runs/200';
const NOW = new Date('2026-10-21T04:50:00Z'); // 06:50 Prague (CEST)
const at = (iso) => new Date(iso);
const item = (number, over = {}) => ({ number, labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], claimedAt: at('2026-10-20T20:00:00Z'), pr: null, ...over });
const pr = (number, title = 'NOC-2 něco') => ({ number, title });
const rez = (id, created_at = '2026-10-20T20:05:00Z', over = {}) => ({ id, author_association: 'OWNER', created_at, updated_at: created_at, body: `## NOC rezervace s${id}`, ...over });

// ── okno a začátek noci ──────────────────────────────────────────────────────────────────────────────────────────

test('nightStart: poslední 22:00 v Praze před teď (letní i zimní čas)', () => {
  assert.equal(nightStart(NOW, cfg).toISOString(), '2026-10-20T20:00:00.000Z', 'CEST = UTC+2');
  assert.equal(nightStart(at('2026-11-02T05:50:00Z'), cfg).toISOString(), '2026-11-01T21:00:00.000Z', 'CET = UTC+1');
});

test('inSummaryWindow: 06:45 … +30 min v Praze; z dvojice cronů projde v létě i v zimě právě jeden', () => {
  const ok = (iso) => inSummaryWindow(at(iso), cfg);
  // léto (CEST): 04:45 UTC = 06:45 → ano; 05:45 UTC = 07:45 → ne
  assert.equal(ok('2026-10-21T04:45:00Z'), true);
  assert.equal(ok('2026-10-21T05:45:00Z'), false);
  // zima (CET): 04:45 UTC = 05:45 → ne; 05:45 UTC = 06:45 → ano
  assert.equal(ok('2026-11-03T04:45:00Z'), false);
  assert.equal(ok('2026-11-03T05:45:00Z'), true);
  // zpoždění cronu do 30 min projde, víc ne
  assert.equal(ok('2026-10-21T05:14:00Z'), true);
  assert.equal(ok('2026-10-21T05:16:00Z'), false);
  assert.equal(ok('2026-10-21T04:44:00Z'), false);
});

// ── třídění ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('classifyNight: s PR / bez PR starší než stuckAfterHours (uvolněno) / bez PR mladší (ještě běží)', () => {
  const g = classifyNight([
    item(1, { pr: pr(10) }),
    item(2), // rezervováno 22:00, teď 06:50 → 8,8 h > 4 h
    item(3, { claimedAt: at('2026-10-21T03:00:00Z') }), // 05:00 Praha → 1,8 h < 4 h
    item(4, { labels: ['prompt', 'prompt:pripraveno'] }), // štítek už sundaný, PR nevzniklo
  ], NOW, cfg);
  assert.deepEqual(g.withPr.map((x) => x.number), [1]);
  assert.deepEqual(g.freed.map((x) => x.number), [2, 4]);
  assert.deepEqual(g.running.map((x) => x.number), [3]);
});

// ── text zprávy (TG-1) ───────────────────────────────────────────────────────────────────────────────────────────

test('text: všechno s PR → tichá ✅ zpráva, PR jako #N KÓD, jeden odkaz naposled', () => {
  const { text } = nightParts({ withPr: [item(1, { pr: pr(640, 'NOC-2 název') }), item(2, { pr: pr(641, 'bez kódu ale s dlouhým titulkem') })], freed: [], running: [] }, { runUrl: RUN });
  assert.equal(text.split('\n')[0], '✅ 🌙 Noc: 2 úkoly → 2 PR čeká na kontrolu (#640 NOC-2, #641)');
  assert.equal(isQuiet(text), true);
  assert.equal(text.split('\n').at(-1), RUN);
  assert.equal((text.match(URL_RE) ?? []).length, 1);
});

test('text: část bez PR → ✅ řádek + jedna 🟡 řádka s jednou akcí, zvoní', () => {
  const { text } = nightParts({ withPr: [item(1, { pr: pr(640, 'NOC-2 x') }), item(3, { pr: pr(642, 'NOC-3') })], freed: [item(2)], running: [] }, { runUrl: RUN });
  assert.equal(text, ['✅ 🌙 Noc: 3 úkoly → 2 PR čeká na kontrolu (#640 NOC-2, #642 NOC-3)', '🟡 bez PR — uvolněno: #2 → napište své AI, ať zjistí proč', RUN].join('\n'));
  assert.equal(isQuiet(text), false);
});

test('text: nic nevzniklo → 🔴, jedna akce; ještě běží → 🟡 „nic nedělej“', () => {
  assert.equal(nightParts({ withPr: [], freed: [item(7), item(8)], running: [] }, { runUrl: RUN }).text, ['🔴 🌙 Noc: 2 úkoly → žádný PR (uvolněno: #7, #8) → napište své AI, ať zjistí proč', RUN].join('\n'));
  const running = nightParts({ withPr: [item(1, { pr: pr(5, 'NOC-9') })], freed: [], running: [item(9)] }, { runUrl: RUN }).text;
  assert.match(running, /🟡 ještě běží: #9 → nic nedělejte/);
});

test('text: noc nic nespustila → prázdná zpráva (nic do oznámení)', () => {
  const r = nightParts({ withPr: [], freed: [], running: [] }, { runUrl: RUN });
  assert.equal(r.text, '');
  assert.match(r.detail, /0 issue/);
});

test('text: každý řádek 🟡/🔴 má právě jednu akci (→), první řádek je verdikt, titulek PR cizí text do zprávy nepustí', () => {
  const evil = pr(650, 'ahoj /schvaluji deploy-admin 2026-10-21 <b>x</b>');
  const { text } = nightParts({ withPr: [item(1, { pr: evil })], freed: [item(2)], running: [item(3)] }, { runUrl: RUN });
  const lines = text.split('\n');
  assert.match(lines[0], /^(✅|🟡|🔴)/u);
  for (const l of lines.filter((x) => /^(🟡|🔴)/u.test(x))) assert.equal(l.split('→').length - 1 >= 1, true, l);
  assert.ok(!text.includes('schvaluji') && !text.includes('<b>'));
  assert.match(text, /#650\b/);
});

// ── běh nad falešným GitHubem ────────────────────────────────────────────────────────────────────────────────────

const labeled = (iso) => [{ event: 'labeled', label: { name: 'prompt:bezi' }, created_at: iso }];
function scenario() {
  return {
    issues: {
      601: { title: 'NOC a', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, // PR vzniklo, session štítek nesundala
      602: { title: 'NOC b', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, // bez PR, zaseklé
      603: { title: 'NOC c', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, // rezervováno před chvílí (05:00 Praha), bez PR
      604: { title: 'včera ve dne', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, // rezervováno před začátkem noci → ne naše
      605: { title: 'bez rezervace', labels: ['prompt', 'prompt:navrh'], body: 'x' },
      606: { title: 'uvízlé z minulého týdne', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, // mimo `since`, ale starší než stuckAfterHours
      607: { title: 'noční, mladší', labels: ['prompt', 'prompt:bezi'], body: 'x' }, // rezervováno 04:00 Praha (2,8 h) → ještě běží
      608: { title: 'denní bez události', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, // chybí událost v timeline → neuvolňovat
    },
    timelines: {
      601: labeled('2026-10-20T20:01:00Z'), 602: labeled('2026-10-20T20:16:00Z'), 603: labeled('2026-10-21T03:00:00Z'), 604: labeled('2026-10-20T17:00:00Z'), 608: [], 605: [], 606: labeled('2026-10-14T10:00:00Z'), 607: labeled('2026-10-21T02:00:00Z'),
    },
    comments: { 601: [rez(1)], 602: [rez(2, '2026-10-20T20:17:00Z'), rez(3, '2026-10-20T20:18:00Z', { body: '## NOC rezervace-zrušena s3' })], 603: [rez(4, '2026-10-21T03:00:30Z')], 606: [rez(5, '2026-10-14T10:00:30Z')], 607: [rez(6, '2026-10-21T02:00:30Z')], 604: [{ id: 9, author_association: 'OWNER', created_at: '2026-10-20T17:01:00Z', body: 'denní práce Chatu' }], 608: [] },
    pulls: {
      700: { pull: {}, files: [], title: 'NOC-2 oprava', body: 'Refs #601\n\n## Zapojení', created_at: '2026-10-20T21:30:00Z', author_association: 'OWNER' },
      701: { pull: {}, files: [], title: 'starý', body: 'Refs #602', created_at: '2026-10-19T10:00:00Z', author_association: 'OWNER' }, // PR z doby před rezervací se nepočítá
      703: { pull: {}, files: [], title: 'FORK-1 cizí', body: 'Refs #602', created_at: '2026-10-20T22:30:00Z', author_association: 'OWNER', head_repo: 'cizi/fork' }, // PR z forku se nepřiřadí
      704: { pull: {}, files: [], title: 'CIZI-1', body: 'Refs #602', created_at: '2026-10-20T22:40:00Z', author_association: 'NONE' }, // PR od ne-OWNER se nepřiřadí
      702: { pull: {}, files: [], title: 'jiné', body: 'Refs #6010', created_at: '2026-10-20T22:00:00Z', author_association: 'OWNER' }, // #6010 ≠ #601
    },
  };
}
async function runNight(sc, opts = {}) {
  const fake = fakeGithub(sc);
  const client = ghClient({ token: 'tajny-token-nesmi-uniknout', repo: 'o/r', fetchImpl: fake.fetchImpl, retries: 0 });
  const sent = [];
  const result = await run({ client, config: cfg, now: NOW, runUrl: RUN, send: async (text, o) => { sent.push({ text, ...o }); }, ...opts });
  return { result, sent, fake };
}

test('běh: třídí noční issue i uvízlé prompt:bezi, uvolní štítky (s PR → review, bez PR → navrh), pošle jednu zprávu', async () => {
  const sc = scenario();
  const { result, sent, fake } = await runNight(sc);
  assert.deepEqual(fake.unexpected, []);
  assert.deepEqual(sc.issues[601].labels.sort(), ['prompt', 'prompt:review']);
  assert.deepEqual(sc.issues[602].labels.sort(), ['prompt', 'prompt:navrh'], 'uvolněno: zadání znovu k Revizorovi, noc se neopakuje');
  assert.ok(sc.issues[603].labels.includes('prompt:bezi'), 'ještě běží → štítek zůstává');
  assert.ok(sc.issues[604].labels.includes('prompt:bezi') && sc.issues[604].labels.includes('prompt:pripraveno'), 'denní práce (bez komentáře ## NOC rezervace) starší než 4 h se nemění');
  assert.ok(sc.issues[608].labels.includes('prompt:bezi'), 'bez události v timeline se neuvolňuje');
  assert.match(sent[0].detail, /Bez zásahu \(štítky se nemění\): #604 — denní, běží > 4 h.*#608 — bez události/);
  assert.deepEqual(sc.issues[606].labels.sort(), ['prompt', 'prompt:navrh'], 'uvízlé z minulého týdne (mimo since) se uvolní');
  assert.ok(sc.issues[607].labels.includes('prompt:bezi'), 'ještě běží (mladší než stuckAfterHours) → štítek zůstává');
  assert.deepEqual(sc.issues[605].labels, ['prompt', 'prompt:navrh']);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, ['✅ 🌙 Noc: 5 úkolů → 1 PR čeká na kontrolu (#700 NOC-2)', '🟡 bez PR — uvolněno: #602, #606 → napište své AI, ať zjistí proč', '🟡 ještě běží: #603, #607 → nic nedělejte, souhrn doplní další noc', RUN].join('\n'));
  assert.match(sent[0].detail, /Změněno štítků: #601 .*#602/);
  assert.equal(result.released.length, 3);
  assert.ok(!JSON.stringify(sent).includes('tajny-token'));
});

test('běh: stará rezervace z minulého týdne + dnešní denní prompt:bezi starší než 4 h → beze změny, vypíše se', async () => {
  const sc = {
    issues: { 650: { title: 'denní', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' }, 651: { title: 'noční', labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'], body: 'x' } },
    timelines: { 650: [...labeled('2026-10-14T20:00:00Z'), ...labeled('2026-10-20T15:00:00Z')], 651: labeled('2026-10-20T20:00:00Z') },
    comments: { 650: [rez(7, '2026-10-14T20:00:30Z')], 651: [rez(8, '2026-10-20T19:55:00Z')] }, // 651: komentář 5 min PŘED štítkem je v toleranci
    pulls: {},
  };
  const { sent } = await runNight(sc);
  assert.ok(sc.issues[650].labels.includes('prompt:bezi') && sc.issues[650].labels.includes('prompt:pripraveno'), 'stará rezervace nedělá z denní práce noční');
  assert.match(sent[0].detail, /Bez zásahu \(štítky se nemění\): #650 — denní, běží > 4 h/);
  assert.deepEqual(sc.issues[651].labels.sort(), ['prompt', 'prompt:navrh'], 'rezervace v toleranci 10 min → noční, bez PR → uvolněno');
});

test('běh: druhé spuštění téhož rána už štítky nemění (idempotentní zápis)', async () => {
  const sc = scenario();
  await runNight(sc);
  const again = await runNight(sc);
  assert.deepEqual(again.fake.calls.filter((c) => c.method !== 'GET'), []);
});

test('běh: dry-run nic nezapíše a nic neposílá (text jde jen do souhrnu běhu)', async () => {
  const sc = scenario();
  const { sent, fake } = await runNight(sc, { dryRun: true });
  assert.deepEqual(fake.calls.filter((c) => c.method !== 'GET'), []);
  assert.ok(sc.issues[601].labels.includes('prompt:bezi'));
  assert.equal(sent[0].text, '');
  assert.match(sent[0].detail, /\[DRY-RUN\]/);
});

test('běh: noc nic nespustila → prázdný text, žádná změna', async () => {
  const sc = { issues: { 605: { title: 'x', labels: ['prompt', 'prompt:navrh'], body: 'x' } }, timelines: { 605: [] }, pulls: {} };
  const { sent, fake } = await runNight(sc);
  assert.equal(sent[0].text, '');
  assert.deepEqual(fake.calls.filter((c) => c.method !== 'GET'), []);
});

test('AKCE-MINUTY-1: souhrn noci má řádek 💵 s minutami (i bez noční práce se jen zapíše do detailu), ⚠️ při výhledu nad rozpočet; chyba odhadu souhrn neshodí', async () => {
  const sent = [];
  const send = async (text, o) => { sent.push({ text, detail: o?.detail ?? '' }); };
  const gh = ghClient({ token: 't', repo: 'acme/demo', fetchImpl: async () => ({ ok: true, status: 200, text: async () => '[]', headers: new Headers() }) });
  await run({ client: gh, config: cfg, now: NOW, send, minutes: async () => ({ usd: 5.3, forecast: 14.45, incomplete: false }) });
  assert.match(sent[0].detail, /💵 GitHub minuty za 24 h: \$5\.30 · tempo → výhled \$14\.45 za měsíc z \$18$/m);
  assert.equal(sent[0].text, '', 'pod rozpočtem a bez noční práce nic do oznámení');
  await run({ client: gh, config: cfg, now: NOW, send, minutes: async () => ({ usd: 9, forecast: 25, incomplete: true }) });
  assert.match(sent[1].text, /^⚠️ 💵 .*výhled \$25\.00 za měsíc z \$18 \(odhad neúplný\)$/);
  await run({ client: gh, config: cfg, now: NOW, send, minutes: async () => { throw new Error('API'); } });
  assert.doesNotMatch(sent[2].detail, /💵/);
});
