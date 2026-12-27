// T23a (#418): usage ledger — write / read / aggregate, the split of an estimate over concurrent runs, a missing measurement writes nothing, no prompt text in the output, mutations.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, symlinkSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RUN_CAP_MIN, aggregate, appendUsage, mondayOf, pruneUsage, rankMetric, readUsage, rowFromCliJson, runsOf, sanitizeRow, splitPct, topIssues, usageLedgerPath, usageSamplePath, usageTick,
} from '../usage-ledger.mjs';
import { readUsageFile } from '../usage-file.mjs';

const mk = () => mkdtempSync(join(tmpdir(), 'usage-ledger-'));
const MIN = 60_000;
const T0 = Date.parse('2026-12-15T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const row = (o = {}) => ({ issue: 418, role: 'implementator', model: 'sonnet', tokensIn: 1000, tokensOut: 200, ts: iso(T0), ...o });

describe('sanitizeRow: closed list of fields, numbers only', () => {
  test('a valid row keeps its numbers; unknown fields (a prompt, a text) are dropped', () => {
    const r = sanitizeRow({ ...row({ cacheRead: 5000, costUsd: 0.123456, minutes: 12.34, run: 'implementator:418:abc' }), prompt: 'SECRET PROMPT TEXT', result: 'the answer', note: 'x' });
    assert.deepEqual(r, { issue: 418, pr: null, role: 'implementator', model: 'sonnet', tokensIn: 1000, tokensOut: 200, cacheRead: 5000, costUsd: 0.1235, pctWeek: null, minutes: 12.3, estimated: false, ts: iso(T0), run: 'implementator:418:abc' });
    assert.doesNotMatch(JSON.stringify(r), /SECRET|answer/);
  });
  test('no measurement = null, never a zero row (minutes alone are not a usage measurement)', () => {
    assert.equal(sanitizeRow(row({ tokensIn: undefined, tokensOut: undefined })), null);
    assert.equal(sanitizeRow(row({ tokensIn: undefined, tokensOut: undefined, minutes: 30 })), null);
    assert.equal(sanitizeRow(row({ tokensIn: NaN, tokensOut: 'many' })), null);
    assert.equal(sanitizeRow(row({ tokensIn: -5, tokensOut: undefined })), null);
  });
  test('a zero that WAS measured is kept (0 tokens in a cached run is a number, not a missing one)', () => assert.equal(sanitizeRow(row({ tokensIn: 0, tokensOut: undefined })).tokensIn, 0));
  test('bad owner / role / time = null', () => {
    assert.equal(sanitizeRow(row({ issue: undefined })), null);
    assert.equal(sanitizeRow(row({ issue: 0 })), null);
    assert.equal(sanitizeRow(row({ role: 'Bad Role!' })), null);
    assert.equal(sanitizeRow(row({ ts: 'yesterday' })), null);
    assert.equal(sanitizeRow(null), null);
  });
  test('a PR-only row is allowed (issue unknown); a model with odd characters is dropped to null', () => {
    const r = sanitizeRow(row({ issue: undefined, pr: 77, model: 'x y;rm -rf' }));
    assert.equal(r.issue, null); assert.equal(r.pr, 77); assert.equal(r.model, null);
  });
});

describe('file: append, read, prune', () => {
  test('append writes sanitized lines; read returns them; nothing to write = no file', () => {
    const f = join(mk(), 'sub', 'usage.jsonl');
    assert.equal(appendUsage(f, row({ tokensIn: undefined, tokensOut: undefined })), 0);
    assert.equal(existsSync(f), false, 'a missing measurement does not even create the file');
    assert.equal(appendUsage(f, [row(), row({ issue: 419, pctWeek: 1.5, tokensIn: undefined, tokensOut: undefined, estimated: true })]), 2);
    const rows = readUsage(f);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].estimated, true);
    assert.equal(readUsage(join(mk(), 'none.jsonl')).length, 0);
  });
  test('a line planted by hand with a prompt is cleaned on read; garbage lines are skipped', () => {
    const f = join(mk(), 'u.jsonl');
    writeFileSync(f, `${JSON.stringify({ ...row(), prompt: 'LEAK' })}\nnot json\n{"issue":1}\n`);
    const rows = readUsage(f);
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /LEAK/);
  });
  test('a symlink at the path is an error, never followed (read and append)', () => {
    const d = mk(); const target = join(d, 'target'); writeFileSync(target, '');
    const link = join(d, 'link.jsonl'); symlinkSync(target, link);
    assert.throws(() => readUsage(link));
    assert.throws(() => appendUsage(link, row()));
    assert.equal(readFileSync(target, 'utf8'), '');
  });
  test('prune drops only the old rows, and does not rewrite when nothing is old', () => {
    const f = join(mk(), 'u.jsonl');
    const now = new Date('2026-12-15T12:00:00Z');
    appendUsage(f, [row({ ts: '2026-09-01T00:00:00Z' }), row({ ts: '2026-12-10T00:00:00Z' })]);
    assert.equal(pruneUsage(f, { now }), 1);
    assert.equal(readUsage(f).length, 1);
    assert.equal(pruneUsage(f, { now }), 0);
  });
  test('the files sit next to the dispatch ledger', () => {
    assert.equal(usageLedgerPath('/srv/state/dispatch-ledger.jsonl'), '/srv/state/usage-ledger.jsonl');
    assert.equal(usageSamplePath('/srv/state/dispatch-ledger.jsonl'), '/srv/state/usage-sample.json');
  });
});

describe('rowFromCliJson (source a: exact)', () => {
  const cli = { type: 'result', subtype: 'success', result: 'THE WHOLE ANSWER TEXT', total_cost_usd: 0.42, duration_ms: 600_000, usage: { input_tokens: 1200, output_tokens: 340, cache_read_input_tokens: 9000 } };
  test('takes the numbers and nothing else; the text of the answer never reaches the row', () => {
    const r = rowFromCliJson(JSON.stringify(cli), { issue: 418, role: 'implementator', model: 'sonnet', ts: iso(T0), run: 'run-1' });
    assert.deepEqual([r.tokensIn, r.tokensOut, r.cacheRead, r.costUsd, r.minutes, r.estimated], [1200, 340, 9000, 0.42, 10, false]);
    assert.doesNotMatch(JSON.stringify(r), /ANSWER/);
  });
  test('no usage object / damaged JSON / plain text = null (nothing invented)', () => {
    const ctx = { issue: 418, role: 'opravar', ts: iso(T0) };
    assert.equal(rowFromCliJson({ result: 'x', total_cost_usd: 1 }, ctx), null);
    assert.equal(rowFromCliJson('{"usage":', ctx), null);
    assert.equal(rowFromCliJson('plain text of an agent', ctx), null);
    assert.equal(rowFromCliJson({ usage: {} }, ctx), null);
    assert.equal(rowFromCliJson(null, ctx), null);
  });
});

describe('splitPct: the estimate over concurrent runs (source b)', () => {
  const win = { from: T0, to: T0 + 60 * MIN };
  test('two runs of the same length share the change equally; the sum is the change', () => {
    const s = splitPct(4, win, [{ key: 'a', start: T0, end: T0 + 60 * MIN }, { key: 'b', start: T0, end: T0 + 60 * MIN }]);
    assert.deepEqual(s.map((x) => x.pctWeek), [2, 2]);
  });
  test('a run takes a share by the minutes of its overlap with the window', () => {
    const s = splitPct(3, win, [{ key: 'long', start: T0, end: T0 + 60 * MIN }, { key: 'short', start: T0 + 40 * MIN, end: T0 + 60 * MIN }]);
    assert.deepEqual(Object.fromEntries(s.map((x) => [x.key, x.pctWeek])), { long: 2.25, short: 0.75 });
    assert.equal(s.find((x) => x.key === 'short').minutes, 20);
  });
  test('a run outside the window gets nothing; no run, a zero or negative or missing change = nothing at all (not zero rows)', () => {
    assert.deepEqual(splitPct(4, win, [{ key: 'old', start: T0 - 120 * MIN, end: T0 - 10 * MIN }]), []);
    assert.deepEqual(splitPct(4, win, []), []);
    for (const d of [0, -2, null, undefined, NaN]) assert.deepEqual(splitPct(d, win, [{ key: 'a', start: T0, end: T0 + 60 * MIN }]), [], String(d));
  });
});

describe('runsOf: which ledger entries count as a running session', () => {
  const e = (o) => ({ mode: 'live', key: 'implementator:418:x', druh: 'implementator', target: 418, routine: 'implementator', model: 'sonnet', ts: iso(T0), vysledek: 'ceka', ...o });
  test('a shadow record, a failed start and an unclaimed session are not runs; the end is capped', () => {
    const runs = runsOf([e({}), e({ key: 'k2', mode: 'shadow' }), e({ key: 'k3', vysledek: 'stin' }), e({ key: 'k4', vysledek: 'chyba' }), e({ key: 'k5', vysledek: 'neprevzato' })]);
    assert.deepEqual(runs.map((r) => r.key), ['implementator:418:x']);
    assert.equal(runs[0].end - runs[0].start, RUN_CAP_MIN * MIN);
  });
  test('a result resolved hours later does not stretch the run beyond the cap; an earlier result shortens it', () => {
    const late = runsOf([e({ vysledek: 'uspech', vysledekTs: iso(T0 + 6 * 3600_000) })])[0];
    assert.equal(late.end - late.start, RUN_CAP_MIN * MIN);
    const early = runsOf([e({ vysledek: 'uspech', vysledekTs: iso(T0 + 20 * MIN) })])[0];
    assert.equal(early.end - early.start, 20 * MIN);
  });
});

describe('usageTick: the estimate from the probe samples', () => {
  const ledger = () => join(mk(), 'dispatch-ledger.jsonl');
  const entry = (o) => ({ mode: 'live', key: 'implementator:418:x', druh: 'implementator', target: 418, routine: 'implementator', model: 'sonnet', ts: iso(T0), vysledek: 'ceka', ...o });
  const at = (min, pct) => ({ ts: iso(T0 + min * MIN), pct });

  test('first sample = baseline only; the second splits the change over the runs of the window; estimated: true', () => {
    const f = ledger();
    const entries = [entry({}), entry({ key: 'opravar:77:y', druh: 'opravar', target: 77, routine: 'opravar', ts: iso(T0 + 10 * MIN) })];
    assert.deepEqual(usageTick({ ledgerFile: f, sample: at(0, 40), entries, live: true }), { written: 0, lines: [] });
    assert.equal(readUsage(usageLedgerPath(f)).length, 0);
    const r = usageTick({ ledgerFile: f, sample: at(30, 43), entries, live: true, issueOfPr: (n) => (n === 77 ? 418 : null) });
    assert.equal(r.written, 2);
    const rows = readUsage(usageLedgerPath(f));
    assert.ok(rows.every((x) => x.estimated === true && x.tokensIn === null));
    assert.equal(rows.reduce((s, x) => s + x.pctWeek, 0), 3);
    assert.deepEqual(rows.map((x) => [x.role, x.issue, x.pr]), [['implementator', 418, null], ['opravar', 418, 77]]);
    assert.match(r.lines[0], /usage: 2 row\(s\) written/);
    assert.match(usageTick({ ledgerFile: f, sample: at(60, 45), entries, live: true, lang: 'cs' }).lines[0], /spotřeba: zapsáno 2 řádků/);
  });
  test('the same sample again, an older sample, a week reset (pct falls) = nothing written', () => {
    const f = ledger(); const entries = [entry({})];
    usageTick({ ledgerFile: f, sample: at(0, 40), entries, live: true });
    usageTick({ ledgerFile: f, sample: at(30, 43), entries, live: true });
    assert.equal(usageTick({ ledgerFile: f, sample: at(30, 43), entries, live: true }).written, 0);
    assert.equal(usageTick({ ledgerFile: f, sample: at(10, 99), entries, live: true }).written, 0);
    assert.equal(usageTick({ ledgerFile: f, sample: at(60, 2), entries, live: true }).written, 0, 'the reset is no negative cost');
    assert.equal(readUsage(usageLedgerPath(f)).length, 1);
  });
  test('no measurement (null sample, NaN pct) or a shadow / stav tick = nothing written and no state touched', () => {
    const f = ledger(); const entries = [entry({})];
    assert.deepEqual(usageTick({ ledgerFile: f, sample: null, entries, live: true }), { written: 0, lines: [] });
    assert.equal(usageTick({ ledgerFile: f, sample: { ts: iso(T0), pct: NaN }, entries, live: true }).written, 0);
    assert.equal(usageTick({ ledgerFile: f, sample: at(0, 10), entries, live: false }).written, 0);
    assert.equal(existsSync(usageSamplePath(f)), false);
    assert.equal(existsSync(usageLedgerPath(f)), false);
  });
  test('a change while no session ran is nobody\'s cost (manual work): the baseline moves, no row', () => {
    const f = ledger();
    usageTick({ ledgerFile: f, sample: at(0, 40), entries: [], live: true });
    assert.equal(usageTick({ ledgerFile: f, sample: at(30, 45), entries: [], live: true }).written, 0);
    assert.equal(existsSync(usageLedgerPath(f)), false);
  });
  test('an error of the disk is a line, never an exception of the tick', () => {
    const d = mk(); const f = join(d, 'dispatch-ledger.jsonl');
    const target = join(d, 't'); writeFileSync(target, ''); symlinkSync(target, join(d, 'usage-ledger.jsonl'));
    usageTick({ ledgerFile: f, sample: at(0, 40), entries: [entry({})], live: true });
    const r = usageTick({ ledgerFile: f, sample: at(30, 43), entries: [entry({})], live: true });
    assert.equal(r.written, 0);
    assert.match(r.lines[0], /write failed/);
  });
  test('fed by the real probe file reader (mtime = the time of the sample)', () => {
    const d = mk(); const f = join(d, 'dispatch-ledger.jsonl'); const probe = join(d, 'pct');
    const put = (pct, ms) => { writeFileSync(probe, `${pct}\n`); utimesSync(probe, new Date(ms), new Date(ms)); return readUsageFile(probe); };
    usageTick({ ledgerFile: f, sample: put(10, T0), entries: [entry({})], live: true });
    assert.equal(usageTick({ ledgerFile: f, sample: put(12.5, T0 + 20 * MIN), entries: [entry({})], live: true }).written, 1);
    assert.equal(readUsage(usageLedgerPath(f))[0].pctWeek, 2.5);
  });
});

describe('aggregate and topIssues', () => {
  const rows = [
    row({ issue: 1, tokensIn: 100, tokensOut: 50, costUsd: 1, run: 'r1' }),
    row({ issue: 1, role: 'opravar', tokensIn: 200, tokensOut: 50, costUsd: 2, run: 'r2' }),
    row({ issue: 2, tokensIn: 10, tokensOut: 5, costUsd: 0.5, run: 'r3' }),
    row({ issue: 3, tokensIn: 1000, tokensOut: 500, costUsd: 9, run: 'r4', ts: iso(T0 - 20 * 86_400_000) }), // another week
    row({ issue: undefined, pr: 9, tokensIn: 7, tokensOut: 1, costUsd: 0.1, run: 'r5' }),
  ];
  test('sums over the rounds of one issue, counts the runs, lists the roles', () => {
    const a = aggregate(rows, { from: T0 - 86_400_000, to: T0 + 86_400_000 });
    const one = a.byIssue.find((i) => i.key === '#1');
    assert.deepEqual([one.tokens, one.costUsd, one.runs, one.roles], [400, 3, 2, ['implementator', 'opravar']]);
    assert.equal(a.byIssue.find((i) => i.key === 'pr:9').issue, null);
    assert.equal(a.total.runs, 4);
    assert.equal(a.byRole.find((r) => r.key === 'opravar').runs, 1);
  });
  test('the window cuts rows out; byWeek groups by the Monday of the week', () => {
    const a = aggregate(rows);
    assert.equal(a.count, 5);
    assert.equal(a.byWeek.length, 2);
    assert.equal(mondayOf('2026-12-15T10:00:00Z'), '2026-12-14');
    assert.equal(mondayOf('2026-12-13T23:59:59Z'), '2026-12-07');
  });
  test('an unknown sum stays null (all rows lack the number), it is never 0', () => {
    const a = aggregate([row({ tokensIn: undefined, tokensOut: undefined, pctWeek: 2, estimated: true })]);
    assert.equal(a.total.tokens, null); assert.equal(a.total.costUsd, null); assert.equal(a.total.pctWeek, 2); assert.equal(a.total.estimated, true);
  });
  test('top N by one metric, most expensive first; an issue without the metric is not ranked as zero', () => {
    const t = topIssues(rows, { n: 2, from: T0 - 86_400_000, to: T0 + 86_400_000 });
    assert.equal(t.metric, 'costUsd');
    assert.deepEqual(t.items.map((i) => i.key), ['#1', '#2']);
    const mixed = [row({ issue: 5, costUsd: 3, tokensIn: undefined, tokensOut: undefined }), row({ issue: 6, costUsd: undefined, tokensIn: 99999 })];
    assert.deepEqual(topIssues(mixed).items.map((i) => i.key), ['#5'], 'tokens of #6 are not compared with dollars of #5');
    assert.deepEqual(topIssues([]), { metric: null, items: [] });
  });
  test('rankMetric prefers the metric that most rows carry', () => {
    assert.equal(rankMetric([row({ costUsd: undefined, tokensIn: undefined, tokensOut: undefined, pctWeek: 1 }), row({ costUsd: undefined, tokensIn: undefined, tokensOut: undefined, pctWeek: 2 })]), 'pctWeek');
    assert.equal(rankMetric([]), null);
  });
});

describe('mutations: switching off a guard breaks a test above', () => {
  // The guards are small functions; each mutation is a copy of the source with the guard removed, run against the same assertion the real test uses.
  const src = readFileSync(new URL('../usage-ledger.mjs', import.meta.url), 'utf8');
  const load = async (mutate) => {
    const text = mutate(src);
    assert.notEqual(text, src, 'the mutation must change the source');
    const f = join(mk(), 'mutant.mjs'); // the copy lives in a temp dir: relative and `#core` imports are rewritten to absolute URLs
    writeFileSync(f, text.replace(/from '(\.\/[^']+)'/g, (_, p) => `from '${new URL(p.replace('./', '../'), import.meta.url).href}'`).replace(/from '(#core\/[^']+)'/g, (_, p) => `from '${import.meta.resolve(p)}'`));
    return import(f);
  };
  test('without the "no measurement" guard a zero row appears', async () => {
    const m = await load((s) => s.replace('if (!measured) return null;', ''));
    assert.notEqual(m.sanitizeRow(row({ tokensIn: undefined, tokensOut: undefined })), null, 'the mutant writes a row without a measurement');
    assert.equal(sanitizeRow(row({ tokensIn: undefined, tokensOut: undefined })), null);
  });
  test('without the closed list of fields a prompt text would be written', async () => {
    const m = await load((s) => s.replace('const out = { issue, pr, role: r.role,', 'const out = { ...r, issue, pr, role: r.role,'));
    assert.match(JSON.stringify(m.sanitizeRow({ ...row(), prompt: 'LEAK' })), /LEAK/);
    assert.doesNotMatch(JSON.stringify(sanitizeRow({ ...row(), prompt: 'LEAK' })), /LEAK/);
  });
  test('without the positive-change guard a week reset books a negative cost', async () => {
    const m = await load((s) => s.replace('Number.isFinite(delta) && delta > 0', 'Number.isFinite(delta)'));
    assert.equal(m.splitPct(-3, { from: T0, to: T0 + 60 * MIN }, [{ key: 'a', start: T0, end: T0 + 60 * MIN }]).length, 1);
    assert.equal(splitPct(-3, { from: T0, to: T0 + 60 * MIN }, [{ key: 'a', start: T0, end: T0 + 60 * MIN }]).length, 0);
  });
  test('without the cap a late-resolved result stretches the run', async () => {
    const m = await load((s) => s.replace('Math.min(cap, Math.max(resolved, start))', 'Math.max(resolved, start)'));
    const e = { mode: 'live', key: 'k', druh: 'implementator', target: 1, routine: 'implementator', ts: iso(T0), vysledek: 'uspech', vysledekTs: iso(T0 + 6 * 3600_000) };
    assert.ok(m.runsOf([e])[0].end - m.runsOf([e])[0].start > RUN_CAP_MIN * MIN);
    assert.equal(runsOf([e])[0].end - runsOf([e])[0].start, RUN_CAP_MIN * MIN);
  });
  test('without the "all unknown = null" rule the sum becomes a false zero', async () => {
    const m = await load((s) => s.replace('xs.some((x) => x !== null) ? xs.reduce((s, x) => s + (x ?? 0), 0) : null', 'xs.reduce((s, x) => s + (x ?? 0), 0)'));
    assert.equal(m.aggregate([row({ tokensIn: undefined, tokensOut: undefined, pctWeek: 2 })]).total.tokens, 0);
    assert.equal(aggregate([row({ tokensIn: undefined, tokensOut: undefined, pctWeek: 2 })]).total.tokens, null);
  });
});

describe('wiring: the Dispatcher tick and the role prompts', () => {
  const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
  test('the tick calls usageTick with `live` (the shadow tick and `stav` never write) and the probe sample', () => {
    const src = read('core/dispatch/dispatcher.mjs');
    assert.match(src, /usageTick\(\{[^}]*sample: readUsageFile\(cfg\.tokenWatch\.usageFile\)[^}]*\blive\b/);
  });
  test('the Implementer and Fixer prompts (cs / en / de) say: a usage line only with numbers from the environment, otherwise "not measured"', () => {
    const want = { cs: ['Spotřeba', 'neměřeno'], en: ['Usage', 'not measured'], de: ['Verbrauch', 'nicht gemessen'] };
    for (const [lang, [word, none]] of Object.entries(want)) {
      for (const role of ['implementator', 'opravar']) {
        const text = read(`templates/${lang}/routines/${role}.md`);
        assert.ok(text.includes('T23a') && text.includes(`${word}: ${none}`), `${lang}/${role}`);
      }
    }
  });
  test('the prompts add no placeholder (the three languages keep the same `{{...}}` set)', () => {
    for (const role of ['implementator', 'opravar']) {
      const sets = ['cs', 'en', 'de'].map((l) => [...new Set(read(`templates/${l}/routines/${role}.md`).match(/\{\{[^}]+\}\}/g))].filter((p) => !p.startsWith('{{tokens.')).sort().join('|'));
      assert.equal(new Set(sets).size, 1, role);
    }
  });
});
