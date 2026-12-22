// T23a (#418): the "Usage" card of status.json — built from the ledger rows, no money, no text, validated, rendered in 3 languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendUsage, usageLedgerPath } from '#core/dispatch/usage-ledger.mjs';
import { DEFAULT_LEDGER_FILE } from '#core/dispatch/ledger-path.mjs';
import { buildUsage, usageCard, usageProblems, weekStartOf } from '../usage-card.mjs';
import { validateStatus } from '../status.mjs';
import { render } from '../render.mjs';
import { sampleStatus } from './fixture.mjs';

const NOW = new Date('2026-12-15T12:00:00Z');
const WEEK = new Date('2026-12-14T00:00:00Z');
const row = (o) => ({ issue: 418, role: 'implementator', model: 'sonnet', tokensIn: 1000, tokensOut: 500, costUsd: 4.2, ts: '2026-12-15T09:00:00Z', run: 'r', ...o });
const rows = [
  row({ issue: 1, run: 'a' }), row({ issue: 1, role: 'opravar', tokensIn: 2000, run: 'b' }), row({ issue: 2, tokensIn: 100, tokensOut: 50, run: 'c' }),
  row({ issue: 3, tokensIn: 99999, run: 'old', ts: '2026-12-01T00:00:00Z' }), // last week: not counted
  row({ issue: undefined, pr: 9, tokensIn: 10, tokensOut: 10, run: 'd' }),
];

test('the card sums this week only, ranks by tokens when no percentage exists, and contains NO dollars', () => {
  const c = usageCard({ rows, repo: 'acme/demo', now: NOW, weekStart: WEEK });
  assert.equal(c.runs, 4); assert.equal(c.tasks, 3);
  assert.equal(c.metric, 'tokens');
  assert.deepEqual(c.top.map((i) => [i.number, i.kind, i.runs, i.value]), [[1, 'issue', 2, 4000], [2, 'issue', 1, 150], [9, 'pr', 1, 20]]);
  assert.deepEqual(c.top[0].roles, ['implementator', 'opravar']);
  assert.equal(c.top[0].url, 'https://github.com/acme/demo/issues/1');
  assert.doesNotMatch(JSON.stringify(c), /costUsd|4\.2|usd/i);
  assert.deepEqual(c.average, { tokens: 1390, pctWeek: null });
});
test('estimated rows (percentage of the week) rank by the percentage; the card says it is an estimate', () => {
  const est = [row({ issue: 5, tokensIn: undefined, tokensOut: undefined, costUsd: undefined, pctWeek: 3, estimated: true, run: 'e1' }), row({ issue: 6, tokensIn: undefined, tokensOut: undefined, costUsd: undefined, pctWeek: 1, estimated: true, run: 'e2' })];
  const c = usageCard({ rows: est, repo: 'acme/demo', now: NOW, weekStart: WEEK });
  assert.equal(c.metric, 'pctWeek'); assert.equal(c.estimated, true);
  assert.deepEqual(c.top.map((i) => i.number), [5, 6]);
  assert.equal(c.total.tokens, null, 'unknown stays null, not 0');
});
test('only the top 5; nothing measured this week = no card', () => {
  const many = Array.from({ length: 8 }, (_, i) => row({ issue: 100 + i, tokensIn: 100 + i, run: `m${i}` }));
  assert.equal(usageCard({ rows: many, repo: 'acme/demo', now: NOW, weekStart: WEEK }).top.length, 5);
  assert.equal(usageCard({ rows: [], repo: 'acme/demo', now: NOW, weekStart: WEEK }), null);
  assert.equal(usageCard({ rows: [row({ ts: '2026-11-01T00:00:00Z' })], repo: 'acme/demo', now: NOW, weekStart: WEEK }), null);
});
test('weekStartOf: the real weekly reset when configured, else the Monday 00:00 UTC', () => {
  assert.equal(weekStartOf(NOW, null).toISOString(), WEEK.toISOString());
  const reset = weekStartOf(NOW, { weekday: 1, time: '22:00', timezone: 'Europe/Prague' });
  assert.equal(reset.toISOString(), '2026-12-14T21:00:00.000Z');
});
test('buildUsage reads the file next to the dispatch ledger; no file / damaged = null (no card)', () => {
  const root = mkdtempSync(join(tmpdir(), 'usage-card-'));
  assert.equal(buildUsage({ config: {}, root, repo: 'acme/demo', now: NOW }), null);
  mkdirSync(join(root, '.teamwain/state'), { recursive: true });
  appendUsage(usageLedgerPath(join(root, DEFAULT_LEDGER_FILE)), rows);
  assert.equal(buildUsage({ config: {}, root, repo: 'acme/demo', now: NOW }).runs, 4);
  writeFileSync(usageLedgerPath(join(root, DEFAULT_LEDGER_FILE)), 'garbage\n');
  assert.equal(buildUsage({ config: {}, root, repo: 'acme/demo', now: NOW }), null);
});
test('validateStatus accepts the card and refuses extra fields, a javascript: link, a title-like field and money', () => {
  const card = usageCard({ rows, repo: 'acme/demo', now: NOW, weekStart: WEEK });
  assert.deepEqual(validateStatus({ ...sampleStatus(), usage: card }), []);
  assert.deepEqual(validateStatus({ ...sampleStatus(), usage: null }), []);
  const bad = (f) => usageProblems({ usage: f(structuredClone(card)) }).length > 0;
  assert.ok(bad((c) => ({ ...c, costUsd: 1 })));
  assert.ok(bad((c) => { c.top[0].title = 'Secret title'; return c; }));
  assert.ok(bad((c) => { c.top[0].url = 'javascript:alert(1)'; return c; }));
  assert.ok(bad((c) => { c.top[0].roles = ['Bad Role']; return c; }));
  assert.ok(bad((c) => { c.top = Array(6).fill(c.top[0]); return c; }));
  assert.ok(bad((c) => ({ ...c, metric: 'costUsd' })));
});
test('the dashboard shows the card in en / cs / de; no `usage` = no card; a bad link is dropped; texts are escaped', () => {
  const card = usageCard({ rows, repo: 'acme/demo', now: NOW, weekStart: WEEK });
  for (const [lang, heading] of [['en', 'Usage'], ['cs', 'Spotřeba'], ['de', 'Verbrauch']]) {
    const html = render({ ...sampleStatus(), usage: card }, lang);
    assert.match(html, /id="usage"/); assert.ok(html.includes(`<h3>${heading}</h3>`), lang);
    assert.match(html, /href="https:\/\/github\.com\/acme\/demo\/issues\/1"/);
    assert.ok(html.includes('#1') && html.includes('implementator, opravar'), lang);
  }
  assert.doesNotMatch(render(sampleStatus(), 'en'), /id="usage"/);
  const evil = structuredClone(card); evil.top[0].url = 'javascript:alert(1)'; evil.top[0].roles = ['<img src=x>'];
  const html = render({ ...sampleStatus(), usage: evil }, 'en');
  assert.ok(!html.includes('javascript:') && !html.includes('<img src=x>'));
});
