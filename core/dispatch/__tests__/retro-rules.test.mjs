// T20b (#459): rule proposals from the retro ledger — repetition -> one issue, two areas -> two, rejected -> 30 days of silence, caps, the rules budget, determinism, mutations, wiring.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingKeys } from '#core/i18n/index.mjs';
import { parseMeta, validateMeta } from '#core/queue/prompt-issue.mjs';
import { RETRO_CAUSES } from '../retro-ledger.mjs';
import {
  RULE_KINDS, RULE_LABEL, RULES_MAX_LINES, blockedBy, findRepeats, proposalFor, retroRulesTick, ruleMark, rulesStats,
} from '../retro-rules.mjs';
import { wq } from './work-helpers.mjs';

const mk = () => mkdtempSync(join(tmpdir(), 'retro-rules-'));
const NOW = new Date('2026-12-16T10:00:00Z');
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const ago = (d) => iso(NOW.getTime() - d * DAY);
let seq = 100;
const row = (o = {}) => { seq += 1; return { issue: seq, pr: seq + 1000, outcome: 'closed', rounds: 2, causes: ['ci-failure'], area: 'core/dispatch', ts: ago(1), ...o }; };
const ledgerFile = join('/nonexistent-ledger-dir', 'dispatch-ledger.jsonl'); // the rows are passed in, the file is never read in these tests

/** A fake GitHub: `issues` is the stored list, the list endpoints filter by state, `call` records the POSTs. */
function fakeClient(existing = []) {
  const issues = [...existing]; const posts = [];
  return {
    posts, issues,
    async paginate(path) { const st = /state=(\w+)/.exec(path)[1]; return issues.filter((i) => i.state === st); },
    async call(method, path, body) {
      assert.equal(method, 'POST'); assert.equal(path, '/issues');
      posts.push(body); const n = 900 + posts.length;
      issues.push({ number: n, body: body.body, state: 'open', created_at: NOW.toISOString(), labels: body.labels });
      return { number: n };
    },
  };
}
const run = (o) => retroRulesTick({ ledgerFile, wq, cfg: {}, now: NOW, live: true, lang: 'en', ...o });

describe('findRepeats', () => {
  test('the same cause in the same area in 2 distinct tasks = one finding; one task alone = none', () => {
    const f = findRepeats([row({ issue: 1, pr: 11 }), row({ issue: 2, pr: 12 })], { now: NOW });
    assert.deepEqual(f, [{ cause: 'ci-failure', area: 'core/dispatch', n: 2, issues: [1, 2], prs: [11, 12] }]);
    assert.deepEqual(findRepeats([row({ issue: 1 })], { now: NOW }), []);
  });
  test('two rows of one task are ONE task; another area or another cause does not add up', () => {
    assert.deepEqual(findRepeats([row({ issue: 1, pr: 11 }), row({ issue: 1, pr: 12, outcome: 'merged' })], { now: NOW }), []);
    assert.deepEqual(findRepeats([row({ issue: 1 }), row({ issue: 2, area: 'core/ui' })], { now: NOW }), []);
    assert.deepEqual(findRepeats([row({ issue: 1 }), row({ issue: 2, causes: ['timeout'] })], { now: NOW }), []);
  });
  test('`unknown` is never proposed; rows older than 14 days do not count', () => {
    assert.deepEqual(findRepeats([row({ causes: ['unknown'] }), row({ causes: ['unknown'] })], { now: NOW }), []);
    assert.deepEqual(findRepeats([row({ ts: ago(15) }), row({ ts: ago(20) })], { now: NOW }), []);
    assert.equal(findRepeats([row({ ts: ago(13) }), row({ ts: ago(1) })], { now: NOW }).length, 1);
  });
});

describe('retroRulesTick', () => {
  test('a repeat -> exactly ONE issue with the proposal labels, risk B, a valid header and the marker; a second tick adds nothing', async () => {
    const client = fakeClient();
    const rows = [row({ issue: 1, pr: 11 }), row({ issue: 2, pr: 12 })];
    const r = await run({ client, rows });
    assert.equal(r.created.length, 1);
    const p = client.posts[0];
    assert.deepEqual(p.labels, [wq.labels.prompt, wq.labels.state.navrh, RULE_LABEL]);
    assert.ok(p.body.includes(ruleMark('ci-failure', 'core/dispatch')));
    assert.ok(p.body.includes('#1') && p.body.includes('#12'), 'links the tasks and PRs');
    const { meta, errors } = parseMeta(p.body, wq);
    assert.deepEqual([...errors, ...validateMeta(meta, wq)], []);
    assert.equal(meta.risk, 'B');
    assert.deepEqual(meta.touches, ['.claude/rules/core-dispatch.md']);
    const again = await run({ client, rows });
    assert.equal(again.created.length, 0);
    assert.equal(client.posts.length, 1, 'the open proposal blocks a duplicate');
  });
  test('two different areas -> two issues', async () => {
    const client = fakeClient();
    const rows = [row({ issue: 1 }), row({ issue: 2 }), row({ issue: 3, area: 'core/ui' }), row({ issue: 4, area: 'core/ui' })];
    assert.equal((await run({ client, rows })).created.length, 2);
    assert.deepEqual(client.posts.map((p) => /retro-rule: \S+ \| (\S+)/.exec(p.body)[1]).sort(), ['core/dispatch', 'core/ui']);
  });
  test('a rejected proposal (closed not_planned) is silent for 30 days, then the cause may be proposed again', async () => {
    const rows = [row({ issue: 1 }), row({ issue: 2 })];
    const closed = (days, reason) => ({ number: 5, body: `x\n${ruleMark('ci-failure', 'core/dispatch')}`, state: 'closed', state_reason: reason, created_at: ago(days + 1), closed_at: ago(days) });
    const rejected = fakeClient([closed(10, 'not_planned')]);
    assert.equal((await run({ client: rejected, rows })).created.length, 0);
    assert.equal(rejected.posts.length, 0);
    const old = fakeClient([closed(31, 'not_planned')]);
    assert.equal((await run({ client: old, rows })).created.length, 1);
  });
  test('a done proposal is not repeated within the week either (one proposal per week), a month-old done one may be', async () => {
    const rows = [row({ issue: 1 }), row({ issue: 2 })];
    const done = (created) => ({ number: 5, body: ruleMark('ci-failure', 'core/dispatch'), state: 'closed', state_reason: 'completed', created_at: created, closed_at: created });
    assert.equal((await run({ client: fakeClient([done(ago(3))]), rows })).created.length, 0);
    assert.equal((await run({ client: fakeClient([done(ago(8))]), rows })).created.length, 1);
  });
  test('the cap per tick holds; the rest waits', async () => {
    const client = fakeClient();
    const causes = ['ci-failure', 'timeout', 'budget', 'slop-guard'];
    const rows = causes.flatMap((c, i) => [row({ issue: 10 * i + 1, causes: [c] }), row({ issue: 10 * i + 2, causes: [c] })]);
    assert.equal((await run({ client, rows })).created.length, 3);
    assert.equal((await run({ client, rows })).created.length, 1, 'the next tick takes the rest');
  });
  test('a shadow tick writes nothing and only names the proposal', async () => {
    const client = fakeClient();
    const r = await run({ client, rows: [row({ issue: 1 }), row({ issue: 2 })], live: false });
    assert.equal(client.posts.length, 0);
    assert.equal(r.lines.length, 1);
    assert.match(r.lines[0], /ci-failure/);
  });
  test('a GitHub error is a line, never a throw', async () => {
    const client = { paginate: async () => { throw Object.assign(new Error('boom'), { status: 500 }); }, call: async () => { throw new Error('no'); } };
    const r = await run({ client, rows: [row({ issue: 1 }), row({ issue: 2 })] });
    assert.deepEqual(r.created, []);
    assert.match(r.lines[0], /boom/);
  });
  test('no repeat = no GitHub call at all', async () => {
    const client = { paginate: async () => assert.fail('no read expected'), call: async () => assert.fail('no write expected') };
    assert.deepEqual((await run({ client, rows: [row({ issue: 1 })] })).lines, []);
  });
});

describe('the rules budget', () => {
  const rootWith = (lines) => { const root = mk(); mkdirSync(join(root, '.claude/rules'), { recursive: true }); writeFileSync(join(root, '.claude/rules/big.md'), `${'x\n'.repeat(lines - 1)}x`); return root; };
  const f = { cause: 'ci-failure', area: 'core/dispatch', n: 2, issues: [1, 2], prs: [] };
  test('rulesStats counts the lines of `.claude/rules/**.md`, none = zero', () => {
    assert.equal(rulesStats(rootWith(30)).total, 30);
    assert.deepEqual(rulesStats(mk()), { total: 0, files: [] });
  });
  test('over the limit (default 400, or `rules.maxLines`) the proposal says what to shorten; under it there is no such section', () => {
    const over = proposalFor(f, { wq, cfg: {}, stats: rulesStats(rootWith(RULES_MAX_LINES + 20)) });
    assert.match(over.body, /What to shorten/);
    assert.match(over.body, /big\.md/);
    assert.doesNotMatch(proposalFor(f, { wq, cfg: {}, stats: rulesStats(rootWith(100)) }).body, /What to shorten/);
    assert.match(proposalFor(f, { wq, cfg: { rules: { maxLines: 50 } }, stats: rulesStats(rootWith(100)) }).body, /What to shorten/);
  });
  test('adding the paragraph would cross the limit = the section is there; a proposal that adds no rule lines is not asked to shorten', () => {
    const near = rulesStats(rootWith(RULES_MAX_LINES - 2));
    assert.match(proposalFor(f, { wq, cfg: {}, stats: near }).body, /What to shorten/);
    assert.doesNotMatch(proposalFor({ ...f, cause: 'timeout' }, { wq, cfg: {}, stats: near }).body, /What to shorten/);
  });
});

describe('deterministic text, every cause, every language', () => {
  for (const lang of ['en', 'cs', 'de']) {
    test(`${lang}: every cause has a complete proposal (no placeholder, no missing key) and the same input gives the same text`, () => {
      for (const cause of RETRO_CAUSES.filter((c) => c !== 'unknown')) {
        assert.ok(RULE_KINDS[cause], `kind of ${cause}`);
        const fnd = { cause, area: 'core/dispatch', n: 3, issues: [1, 2, 3], prs: [4] };
        const a = proposalFor(fnd, { wq, cfg: {}, stats: { total: 500, files: [{ path: '.claude/rules/a.md', lines: 500 }] }, lang });
        assert.deepEqual(a, proposalFor(fnd, { wq, cfg: {}, stats: { total: 500, files: [{ path: '.claude/rules/a.md', lines: 500 }] }, lang }));
        assert.doesNotMatch(a.title + a.body, /\{[A-Za-z]+\}/, `${lang}/${cause} has an unresolved placeholder`);
        assert.doesNotMatch(a.body, /retroRules\./);
        const { meta, errors } = parseMeta(a.body, wq);
        assert.deepEqual([...errors, ...validateMeta(meta, wq)], [], `${cause} header is valid`);
      }
      assert.deepEqual(missingKeys().filter((k) => k.startsWith('dispatch.retroRules')), []);
    });
  }
});

describe('mutations: switching off a guard breaks a test above', () => {
  const src = readFileSync(new URL('../retro-rules.mjs', import.meta.url), 'utf8');
  const load = async (from, to) => {
    assert.equal(src.split(from).length, 2, `the mutated text must occur exactly once: ${from}`);
    const f = join(mk(), 'mutant.mjs');
    writeFileSync(f, src.replace(from, to).replace(/from '(\.\/[^']+)'/g, (_, p) => `from '${new URL(p.replace('./', '../'), import.meta.url).href}'`).replace(/from '(#core\/[^']+)'/g, (_, p) => `from '${import.meta.resolve(p)}'`));
    return import(f);
  };
  const rows = [row({ issue: 1 }), row({ issue: 2 })];
  test('without the rejection guard a rejected proposal comes back', async () => {
    const m = await load("i.state_reason === 'not_planned' &&", 'false &&');
    const rej = { number: 5, body: ruleMark('ci-failure', 'core/dispatch'), state: 'closed', state_reason: 'not_planned', created_at: ago(20), closed_at: ago(10) };
    assert.equal(blockedBy([rej], { cause: 'ci-failure', area: 'core/dispatch' }, NOW), 'rejected');
    assert.equal(m.blockedBy([rej], { cause: 'ci-failure', area: 'core/dispatch' }, NOW), null);
  });
  test('without the open-issue guard a duplicate is created', async () => {
    const m = await load("if (i.state === 'open') return 'open';", '');
    const client = fakeClient([{ number: 5, body: ruleMark('ci-failure', 'core/dispatch'), state: 'open', created_at: ago(30) }]);
    await m.retroRulesTick({ client, ledgerFile, wq, cfg: {}, now: NOW, live: true, lang: 'en', rows });
    assert.equal(client.posts.length, 1, 'the mutant duplicates');
    assert.equal(blockedBy(client.issues.slice(0, 1), { cause: 'ci-failure', area: 'core/dispatch' }, NOW), 'open');
  });
  test('counting rows instead of distinct tasks makes one task a "repeat"', async () => {
    const m = await load('g.issues.add(r.issue); if', 'g.issues.add(r.issue + g.prs.size); if');
    const one = [row({ issue: 1, pr: 11 }), row({ issue: 1, pr: 12, outcome: 'merged' })];
    assert.equal(findRepeats(one, { now: NOW }).length, 0);
    assert.equal(m.findRepeats(one, { now: NOW }).length, 1);
  });
  test('without the shadow guard a shadow tick writes', async () => {
    const m = await load('if (!live) {', 'if (false) {');
    const client = fakeClient();
    await m.retroRulesTick({ client, ledgerFile, wq, cfg: {}, now: NOW, live: false, lang: 'en', rows });
    assert.equal(client.posts.length, 1);
  });
});

describe('wiring: the Dispatcher tick', () => {
  test('retroRulesTick runs right after retroTick and gets `live`', () => {
    const src = readFileSync(new URL('../dispatcher.mjs', import.meta.url), 'utf8');
    assert.ok(src.indexOf('await retroTick(') < src.indexOf('await retroRulesTick('));
    assert.match(src, /retroRulesTick\(\{[^}]*\blive\b[^}]*\}\)/);
  });
});
