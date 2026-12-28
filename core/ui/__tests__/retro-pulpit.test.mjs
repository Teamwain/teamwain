// T20c (#483): the Pulpit shows the open rule proposals (T20b) in "Waiting for you" and the trend of STOPs / fix rounds on the retro card. OFFLINE: a fake API, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { RETRO_CAUSES } from '#core/dispatch/retro-ledger.mjs';
import { RULE_LABEL, ruleMark } from '#core/dispatch/retro-rules.mjs';
import { RETRO_TREND_WEEKS, retroCard, retroProblems, retroTrend } from '../retro-card.mjs';
import { MAX_RULES, RULE_CAUSES, buildRuleProposals, causeSentences, ruleProblems } from '../rules-card.mjs';
import { pulpitProblems } from '../pulpit.mjs';
import { validateStatus } from '../status.mjs';
import { render } from '../render.mjs';
import { sampleStatus, samplePulpit } from './fixture.mjs';

const NOW = new Date('2026-12-16T12:00:00Z');
const DAY = 86_400_000;
const ago = (days) => new Date(NOW.getTime() - days * DAY).toISOString();
const row = (o) => ({ issue: 1, pr: 11, outcome: 'merged', rounds: 1, causes: [], area: 'core/secret-area', ts: ago(1), ...o });
const issue = (n, over = {}) => ({ number: n, html_url: `https://github.com/acme/demo/issues/${n}`, title: `SECRET TITLE ${n}`, body: `<!-- prompt-meta v1\nlabel: X\nrisk: B\n-->\n${ruleMark('stop-missing-info', 'core/secret-area')}\nSECRET BODY`, labels: [{ name: 'prompt' }, { name: 'prompt:navrh' }, { name: RULE_LABEL }], ...over });
const apiOf = (list) => async (m, p) => { assert.equal(m, 'GET'); assert.match(p, new RegExp(`labels=${encodeURIComponent(RULE_LABEL)}`)); if (list instanceof Error) throw list; return list; };
const noQueue = fileURLToPath(new URL('../../../', import.meta.url)); // this repo has no deploy/work-queue.json
const withQueue = () => { const d = mkdtempSync(join(tmpdir(), 'rules-card-')); mkdirSync(join(d, 'deploy')); writeFileSync(join(d, CONFIG_FILE), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' } })); writeFileSync(join(d, 'deploy', 'work-queue.json'), JSON.stringify({ labels: { prompt: 'prompt', state: { navrh: 'prompt:navrh' } } })); return d; };
const root = withQueue();
test.after(() => rmSync(root, { recursive: true, force: true }));

test('retroTrend: 4 weeks oldest first; a task counts once as a stop; fix rounds = rounds - 1 of finished PRs; an empty week is zeros', () => {
  const rows = [
    row({ issue: 1, ts: ago(1), rounds: 3 }), row({ issue: 2, ts: ago(2), rounds: 1 }), // this week: 2 fix rounds
    row({ issue: 3, pr: null, outcome: 'stop', rounds: null, causes: ['unknown'], ts: ago(3) }), row({ issue: 3, pr: null, outcome: 'budget', rounds: null, causes: ['budget'], ts: ago(2) }), // one task, one stop
    row({ issue: 4, pr: null, outcome: 'stop', rounds: null, causes: ['unknown'], ts: ago(9) }), // last week
    row({ issue: 5, outcome: 'closed', rounds: 2, ts: ago(24) }), // oldest week: 1 fix round
    row({ issue: 6, ts: ago(40), rounds: 5 }), // out of the 4 weeks
  ];
  assert.deepEqual(retroTrend(rows, NOW), [{ stops: 0, fixRounds: 1 }, { stops: 0, fixRounds: 0 }, { stops: 1, fixRounds: 0 }, { stops: 1, fixRounds: 2 }]);
  assert.equal(retroTrend([], NOW).length, RETRO_TREND_WEEKS);
});

test('retroCard: the trend is numbers only - no cause, no area, no text reaches the public document', () => {
  const c = retroCard({ rows: [row({ issue: 1, causes: ['ci-failure'] }), row({ issue: 2, pr: null, outcome: 'stop', rounds: null, causes: ['stop-missing-info'] })], now: NOW });
  assert.deepEqual(Object.keys(c).sort(), ['month', 'trend', 'week']);
  const json = JSON.stringify(c);
  assert.doesNotMatch(json, /secret-area|ci-failure|stop-missing-info|core\//);
  assert.deepEqual(validateStatus({ ...sampleStatus(), retro: c }), []);
});

test('retroProblems: the trend is optional (an older document stays valid); a wrong length, an extra field or a text is refused', () => {
  const base = retroCard({ rows: [row({})], now: NOW });
  const { trend, ...old } = base; assert.ok(trend);
  assert.deepEqual(retroProblems({ retro: old }), []);
  const bad = (f) => retroProblems({ retro: f(structuredClone(base)) }).length > 0;
  assert.ok(bad((r) => { r.trend.pop(); return r; }));
  assert.ok(bad((r) => { r.trend[0].cause = 'ci-failure'; return r; }));
  assert.ok(bad((r) => { r.trend[1].stops = 'many'; return r; }));
  assert.ok(bad((r) => { r.trend[2].fixRounds = -1; return r; }));
  assert.ok(bad((r) => { r.trend = 'x'; return r; }));
});

test('buildRuleProposals: only open risk-B proposals in `navrh` with a known cause; title, body and area never leave; a failed call = none', async () => {
  const list = [
    issue(41), issue(40, { body: issue(40).body.replace('stop-missing-info', 'ci-failure') }),
    issue(42, { body: issue(42).body.replace('risk: B', 'risk: A') }), // not risk B
    issue(43, { labels: [{ name: RULE_LABEL }] }), // not in `navrh`
    issue(44, { body: issue(44).body.replace('stop-missing-info', 'made-up') }), // a cause outside the closed list
    issue(45, { body: issue(45).body.replace('stop-missing-info', 'unknown') }), // `unknown` is never public
    issue(46, { pull_request: {} }), issue(47, { html_url: 'http://github.com/acme/demo/issues/47' }), issue(48, { html_url: 'https://evil.example/48' }),
  ];
  const got = await buildRuleProposals({ api: apiOf(list), repo: 'acme/demo', root });
  assert.deepEqual(got.map((r) => r.number), [40, 41]);
  assert.deepEqual(got[0], { number: 40, url: 'https://github.com/acme/demo/issues/40', text: causeSentences('ci-failure') });
  assert.doesNotMatch(JSON.stringify(got), /SECRET|secret-area|prompt-meta|stop-missing-info/);
  assert.deepEqual((await buildRuleProposals({ api: apiOf(list), repo: 'acme/demo', root: noQueue })).map((r) => r.number), [40, 41, 43], 'no queue file: the state label is not required, everything else still is');
  assert.deepEqual(await buildRuleProposals({ api: apiOf(new Error('HTTP 403')), repo: 'acme/demo', root }), []);
  assert.deepEqual(await buildRuleProposals({ api: apiOf({ message: 'not a list' }), repo: 'acme/demo', root }), []);
  const many = Array.from({ length: 12 }, (_, i) => issue(100 + i));
  assert.equal((await buildRuleProposals({ api: apiOf(many), repo: 'acme/demo', root })).length, MAX_RULES);
});

test('every cause of the retro ledger (but `unknown`) has a human sentence in all 3 languages; the marker of T20b is understood', async () => {
  assert.deepEqual([...RULE_CAUSES].sort(), RETRO_CAUSES.filter((c) => c !== 'unknown').sort());
  for (const c of RULE_CAUSES) for (const l of LANGUAGES) {
    const s = causeSentences(c)[l].text;
    assert.ok(s.length > 20 && !s.startsWith('rules.cause'), `${c} ${l}`);
    assert.doesNotMatch(s, /\{|\}/);
  }
  for (const c of RULE_CAUSES) { // the marker written by `ruleMark` is the one read here (the two files cannot drift apart unnoticed)
    const got = await buildRuleProposals({ api: apiOf([issue(7, { body: `risk: B\n${ruleMark(c, 'core/dispatch')}` })]), repo: 'acme/demo', root });
    assert.deepEqual(got.map((r) => r.number), [7], c);
  }
});

test('pulpitProblems: `rules` is optional; a sentence outside the catalog, an extra field or a foreign link is refused', () => {
  const ok = [{ number: 41, url: 'https://github.com/acme/demo/issues/41', text: causeSentences('ci-failure') }];
  assert.deepEqual(pulpitProblems({ pulpit: samplePulpit() }), []);
  assert.deepEqual(pulpitProblems({ pulpit: { ...samplePulpit(), rules: ok } }), []);
  assert.deepEqual(validateStatus({ ...sampleStatus(), pulpit: { ...samplePulpit(), rules: ok } }), []);
  const bad = (f) => ruleProblems(f(structuredClone(ok))).length > 0;
  assert.ok(bad((r) => { r[0].text.en.text = 'The area core/dispatch keeps failing'; return r; }));
  assert.ok(bad((r) => { r[0].area = 'core/dispatch'; return r; }));
  assert.ok(bad((r) => { r[0].title = 'SECRET'; return r; }));
  assert.ok(bad((r) => { r[0].url = 'https://evil.example/1'; return r; }));
  assert.ok(bad((r) => { r[0].text.de = undefined; return r; }));
  assert.ok(bad(() => []));
  assert.ok(bad((r) => Array.from({ length: MAX_RULES + 1 }, () => r[0])));
});

test('render: the strip "Waiting for you" lists the proposals with the cause in human words and the link; the retro card shows the trend (3 languages); older documents draw neither', () => {
  const rules = [{ number: 41, url: 'https://github.com/acme/demo/issues/41', text: causeSentences('stop-missing-info') }];
  const st = { ...sampleStatus(), pulpit: { ...samplePulpit(), rules }, retro: retroCard({ rows: [row({ issue: 1, rounds: 2 })], now: NOW }) };
  const head = (lang) => { const h = render(st, lang); return h.slice(h.indexOf('id="need"'), h.indexOf('</section>', h.indexOf('id="need"'))); };
  assert.match(head('en'), /Decide on a rule proposal<\/strong> <span class="muted">Tasks keep stopping because the task text lacks[^<]*<\/span><\/span><a class="button[^"]*" href="https:\/\/github\.com\/acme\/demo\/issues\/41"|id="rule-41"><h3>Decide on a rule proposal<\/h3><p>Tasks keep stopping/);
  assert.match(head('cs'), /Rozhodni o návrhu pravidla[\s\S]*Zadání se opakovaně zastavují/);
  assert.match(head('de'), /Über einen Regelvorschlag entscheiden[\s\S]*Aufgaben bleiben immer wieder stehen/);
  const card = (lang) => { const h = render(st, lang); return h.slice(h.indexOf('id="firstpass"'), h.indexOf('</div>', h.indexOf('id="firstpass"'))); };
  assert.match(card('en'), /Stops and fix rounds, last 4 weeks[\s\S]*3 weeks ago[\s\S]*0 stops · 0 fix rounds[\s\S]*This week[\s\S]*0 stops · 1 fix rounds/);
  assert.match(card('cs'), /Zastavení a kola oprav[\s\S]*Před 3 týdny[\s\S]*Tento týden/);
  assert.match(card('de'), /Stopps und Korrekturrunden[\s\S]*Vor 3 Wochen[\s\S]*Diese Woche/);
  const old = { ...sampleStatus(), retro: { week: { tasks: 1, firstPass: 1, pct: 100 }, month: { tasks: 1, firstPass: 1, pct: 100 } }, pulpit: samplePulpit() };
  assert.doesNotMatch(render(old, 'en'), /Stops and fix rounds|rule proposal/);
  const forged = { ...st, pulpit: { ...st.pulpit, rules: [{ number: 5, url: 'javascript:alert(1)', text: causeSentences('timeout') }] } };
  assert.doesNotMatch(render(forged, 'en'), /javascript:|rule proposal/);
});

test('demo: `?demo=1` loads demo-status.json, a valid document that shows both new parts', () => {
  const demo = JSON.parse(readFileSync(new URL('../../../ui/demo-status.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateStatus(demo), []);
  assert.match(readFileSync(new URL('../../../ui/js/app.js', import.meta.url), 'utf8'), /demo=1[\s\S]*demo-status\.json/);
  const html = render(demo, 'en');
  assert.match(html, /Decide on a rule proposal/);
  assert.match(html, /Stops and fix rounds, last 4 weeks/);
  assert.doesNotMatch(JSON.stringify(demo), /sk-ant|ghp_|github_pat_/);
});
