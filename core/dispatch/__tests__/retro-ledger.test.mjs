// T20a (#451): retro ledger — every outcome, causes derived from a fake snapshot, an unknown cause, idempotence (one task = one row per outcome), aggregation, mutations.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RETRO_CAUSES, appendRetro, areaOf, deriveCauses, pruneRetro, readRetro, retroLedgerPath, retroLine, retroSummary, retroTick, sanitizeRetro,
} from '../retro-ledger.mjs';
import { BUDGET_MARK } from '../usage-ledger.mjs';
import { wq } from './work-helpers.mjs';

const mk = () => mkdtempSync(join(tmpdir(), 'retro-ledger-'));
const T0 = Date.parse('2026-12-15T10:00:00Z');
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const OWNER = 'owner1';
const actors = [OWNER];
const labels = { blocked: 'ship-blocked', needsRebase: 'needs-rebase', needsChat: 'needs-chat' };
const train = { labels: { blocked: 'ship-blocked', ready: 'ready-to-ship' } };
const repair = { labels: { needsRebase: 'needs-rebase', needsChat: 'needs-chat' } };
const c = (body, login = OWNER, created_at = iso(T0)) => ({ body, user: { login }, created_at });
const row = (o = {}) => ({ issue: 451, pr: 460, outcome: 'merged', rounds: 1, causes: [], area: 'core/dispatch', ts: iso(T0), ...o });
const issueBody = (touches) => `<!-- prompt-meta v1\nlabel: T\nmodel: sonnet\ntouches: ${touches}\n-->\n# x`;

describe('sanitizeRetro: closed list of fields', () => {
  test('a valid row keeps only its fields (no comment text survives)', () => {
    const r = sanitizeRetro({ ...row({ causes: ['review-rounds', 'ci-failure'] }), body: 'SECRET COMMENT', prompt: 'x' });
    assert.deepEqual(r, { issue: 451, pr: 460, outcome: 'merged', rounds: 1, causes: ['ci-failure', 'review-rounds'], area: 'core/dispatch', ts: iso(T0) });
    assert.doesNotMatch(JSON.stringify(r), /SECRET/);
  });
  test('every outcome of the list is accepted, anything else is not', () => {
    for (const outcome of ['merged', 'closed', 'stop', 'budget']) assert.equal(sanitizeRetro(row({ outcome })).outcome, outcome);
    assert.equal(sanitizeRetro(row({ outcome: 'fine' })), null);
    assert.equal(sanitizeRetro(row({ issue: null })), null);
    assert.equal(sanitizeRetro(row({ ts: 'yesterday' })), null);
  });
  test('an unknown cause becomes `unknown`; a non-merged outcome without a cause is `unknown`, a merged one is clean', () => {
    assert.deepEqual(sanitizeRetro(row({ causes: ['made-up'] })).causes, ['unknown']);
    assert.deepEqual(sanitizeRetro(row({ outcome: 'closed', causes: [] })).causes, ['unknown']);
    assert.deepEqual(sanitizeRetro(row({ outcome: 'stop', causes: undefined })).causes, ['unknown']);
    assert.deepEqual(sanitizeRetro(row({ causes: [] })).causes, []);
    assert.ok(RETRO_CAUSES.includes('unknown'));
  });
});

describe('areaOf: the first path of touches', () => {
  test('two segments of the directory, `+` and globs handled', () => {
    assert.equal(areaOf(['+core/dispatch/retro-ledger.mjs', 'locales/en/x.json']), 'core/dispatch');
    assert.equal(areaOf(['templates/starter-app/src/a/b.ts']), 'templates/starter-app');
    assert.equal(areaOf(['docs/plan.md']), 'docs');
    assert.equal(areaOf(['templates/**']), 'templates');
    assert.equal(areaOf(['package.json']), 'package.json');
    assert.equal(areaOf([]), 'unknown');
    assert.equal(areaOf(undefined), 'unknown');
  });
});

describe('deriveCauses: only from the data the Dispatcher has', () => {
  const base = { actors, labels };
  test('nothing derivable = empty (sanitize decides about unknown)', () => assert.deepEqual(deriveCauses(base), []));
  test('a STOP with a question (ask mark) or the waiting label = stop-missing-info', () => {
    assert.deepEqual(deriveCauses({ ...base, issueComments: [c('<!-- teamwain-idea v1 ask -->\n1. ?')] }), ['stop-missing-info']);
    assert.deepEqual(deriveCauses({ ...base, issueLabels: ['teamwain:ceka-na-info'] }), ['stop-missing-info']);
  });
  test('a STOP about a file outside touches, or needs-chat on the PR = stop-out-of-touches', () => {
    assert.deepEqual(deriveCauses({ ...base, issueComments: [c('## DEN — STOP\nsoubor mimo touches: a.mjs')] }), ['stop-out-of-touches']);
    assert.deepEqual(deriveCauses({ ...base, prLabelEvents: ['needs-chat'] }), ['stop-out-of-touches']);
  });
  test('ship-blocked or a failed check = ci-failure; slop-guard / ui-tokens by the check name', () => {
    assert.deepEqual(deriveCauses({ ...base, prLabelEvents: ['ship-blocked'] }), ['ci-failure']);
    assert.deepEqual(deriveCauses({ ...base, failedChecks: ['slop-guard'] }), ['ci-failure', 'slop-guard']);
    assert.deepEqual(deriveCauses({ ...base, failedChecks: ['ui tokens'] }), ['ci-failure', 'ui-tokens']);
  });
  test('a fix review = review-rounds; one that returns a guess = guessed-returned', () => {
    assert.deepEqual(deriveCauses({ ...base, prComments: [c('## RECENZE — oprav\n1. test')] }), ['review-rounds']);
    assert.deepEqual(deriveCauses({ ...base, prComments: [c('## RECENZE — oprav\nCo jsem domyslel: vrať to')] }), ['guessed-returned', 'review-rounds']);
    assert.deepEqual(deriveCauses({ ...base, prComments: [c('## RECENZE — oprav\nslop-guard: strop překročen')] }), ['review-rounds', 'slop-guard']);
  });
  test('needs-rebase or a Rebase run = merge-conflict; a run without result = timeout; a budget stop = budget', () => {
    assert.deepEqual(deriveCauses({ ...base, prLabelEvents: ['needs-rebase'] }), ['merge-conflict']);
    assert.deepEqual(deriveCauses({ ...base, dorovnaniRuns: 1 }), ['merge-conflict']);
    assert.deepEqual(deriveCauses({ ...base, ledgerTimeout: true }), ['timeout']);
    assert.deepEqual(deriveCauses({ ...base, budgetStopped: true }), ['budget']);
    assert.deepEqual(deriveCauses({ ...base, issueComments: [c(`${BUDGET_MARK} pct=6 rounds=3 -->\nstop`)] }), ['budget']);
  });
  test('a comment of a stranger plants no cause', () => {
    assert.deepEqual(deriveCauses({ ...base, issueComments: [c('<!-- teamwain-idea v1 ask -->', 'stranger')], prComments: [c('## RECENZE — oprav', 'stranger')] }), []);
  });
});

describe('file: append, idempotence, prune, symlink', () => {
  test('one task = one row per outcome, however many ticks write it', () => {
    const f = join(mk(), 'retro-ledger.jsonl');
    assert.equal(appendRetro(f, [row(), row()]), 1);
    assert.equal(appendRetro(f, row()), 0);
    assert.equal(appendRetro(f, row({ outcome: 'stop', pr: null })), 1);
    assert.equal(readRetro(f).length, 2);
  });
  test('damaged lines are skipped; old rows are pruned', () => {
    const f = join(mk(), 'retro-ledger.jsonl');
    appendRetro(f, [row({ ts: iso(T0 - 90 * DAY), issue: 1 }), row()]);
    writeFileSync(f, `${readFileSync(f, 'utf8')}{not json\n`);
    assert.equal(readRetro(f).length, 2);
    assert.equal(pruneRetro(f, { now: new Date(T0) }), 1);
    assert.deepEqual(readRetro(f).map((r) => r.issue), [451]);
  });
  test('a symlink at the path is an error, not a write elsewhere', () => {
    const d = mk(); const f = join(d, 'retro-ledger.jsonl');
    writeFileSync(join(d, 'target'), ''); symlinkSync(join(d, 'target'), f);
    assert.throws(() => appendRetro(f, row()));
  });
  test('the file sits next to the dispatch ledger', () => { const d = mk(); assert.equal(retroLedgerPath(join(d, 'ledger.json')), join(d, 'retro-ledger.jsonl')); });
});

describe('aggregation: first time % for 7 and 30 days, top causes by area', () => {
  const now = new Date(T0);
  const rows = [
    row({ issue: 1, pr: 11 }),
    row({ issue: 2, pr: 12, rounds: 2, causes: ['review-rounds'] }),
    row({ issue: 3, pr: 13 }), row({ issue: 3, pr: null, outcome: 'stop', causes: ['stop-missing-info'], ts: iso(T0 - 2 * DAY) }),
    row({ issue: 4, pr: 14, ts: iso(T0 - 20 * DAY), area: 'templates/starter-app', causes: ['ci-failure'] }),
  ];
  test('7 days: merged with one round and no STOP counts; a STOP or more rounds do not', () => {
    const s = retroSummary(rows, { now, days: 7 });
    assert.deepEqual([s.tasks, s.firstPass, s.pct], [3, 1, 33]);
  });
  test('30 days includes older rows; top causes per area', () => {
    const s = retroSummary(rows, { now, days: 30 });
    assert.deepEqual([s.tasks, s.firstPass, s.pct], [4, 2, 50]);
    assert.deepEqual(s.byArea.map((a) => a.area).sort(), ['core/dispatch', 'templates/starter-app']);
  });
  test('no task = null, never 0 %', () => {
    assert.equal(retroSummary([], { now }).pct, null);
    assert.match(retroLine([], { now, lang: 'en' }), /7 d — \(0 tasks\)/);
  });
  test('the line names the percentages and the top cause', () => assert.match(retroLine(rows, { now, lang: 'cs' }), /napoprvé 7 d 33 %.*30 d 50 %.*core\/dispatch/));
});

describe('retroTick: outcomes from a fake snapshot', () => {
  const prIssue = { number: 451, labels: [{ name: 'prompt' }], body: issueBody('+core/dispatch/retro-ledger.mjs') };
  const facts = {
    460: { issue: prIssue, issueComments: [], prComments: [c('## RECENZE — oprav\n1.')], prLabelEvents: ['needs-rebase'], failedChecks: [] },
    461: { issue: { ...prIssue, number: 452 }, issueComments: [], prComments: [], prLabelEvents: [], failedChecks: [] },
    462: { issue: { number: 453, labels: [], body: 'not a task' }, issueComments: [], prComments: [], prLabelEvents: [], failedChecks: [] },
  };
  const read = async (_gh, p) => facts[p.number];
  const snap = () => ({
    recentPrs: [
      { number: 460, body: 'Refs #451', merged_at: iso(T0 - DAY), created_at: iso(T0 - 2 * DAY), labels: [] },
      { number: 461, body: 'Refs #452', merged_at: null, created_at: iso(T0 - DAY), labels: [] },
      { number: 462, body: 'Refs #453', merged_at: iso(T0 - DAY), created_at: iso(T0 - DAY), labels: [] },
      { number: 400, body: 'Refs #300', merged_at: iso(T0 - 40 * DAY), created_at: iso(T0 - 41 * DAY), labels: [] },
      { number: 463, body: 'no refs', merged_at: iso(T0), created_at: iso(T0), labels: [] },
    ],
    prs: [],
    issues: [
      { number: 470, labels: [{ name: 'prompt:navrh' }], body: issueBody('docs/plan.md'), comments: [c('## DEN — STOP\nsoubor mimo touches', OWNER, iso(T0 - 3600_000))] },
      { number: 471, labels: [{ name: 'prompt:pripraveno' }], body: issueBody('templates/x/a.md'), comments: [] },
      { number: 472, labels: [{ name: 'prompt:pripraveno' }], body: issueBody('core/x/a.mjs'), comments: [c('## DEN — STOP', 'stranger')] },
    ],
    budgetStops: new Map([[471, { stop: true, why: 'pct' }], [472, { stop: true, why: 'config' }]]),
  });
  const entries = [{ mode: 'live', druh: 'implementator', target: 451, key: 'implementator:451:a', ts: iso(T0 - 2 * DAY), vysledek: 'uspech', vysledekTs: iso(T0 - 2 * DAY + 3600_000) }];
  const args = (ledgerFile, o = {}) => ({ client: { call: async () => null, raw: async () => null, paginate: async () => [] }, snap: snap(), entries, ledgerFile, wq, train, repair, actors, now: new Date(T0), live: true, lang: 'en', read, ...o });

  test('merged / closed / stop / budget rows, with causes, rounds and area; strangers, non-tasks and old PRs are skipped', async () => {
    const ledgerFile = join(mk(), 'ledger.json');
    const r = await retroTick(args(ledgerFile));
    assert.equal(r.written, 4);
    const rows = readRetro(retroLedgerPath(ledgerFile));
    const by = Object.fromEntries(rows.map((x) => [`${x.issue}:${x.outcome}`, x]));
    assert.deepEqual(Object.keys(by).sort(), ['451:merged', '452:closed', '470:stop', '471:budget']);
    assert.deepEqual(by['451:merged'], { issue: 451, pr: 460, outcome: 'merged', rounds: 2, causes: ['merge-conflict', 'review-rounds'], area: 'core/dispatch', ts: iso(T0 - DAY) });
    assert.deepEqual(by['452:closed'].causes, ['unknown']);
    assert.deepEqual([by['470:stop'].causes, by['470:stop'].area], [['stop-out-of-touches'], 'docs']);
    assert.deepEqual([by['471:budget'].causes, by['471:budget'].area], [['budget'], 'templates/x']);
    assert.ok(r.lines.some((l) => /^retro: first time/.test(l)));
  });
  test('idempotent: the second tick writes nothing', async () => {
    const ledgerFile = join(mk(), 'ledger.json');
    await retroTick(args(ledgerFile));
    assert.equal((await retroTick(args(ledgerFile))).written, 0);
    assert.equal(readRetro(retroLedgerPath(ledgerFile)).length, 4);
  });
  test('a shadow tick writes nothing but still shows the line', async () => {
    const ledgerFile = join(mk(), 'ledger.json');
    const r = await retroTick(args(ledgerFile, { live: false }));
    assert.equal(r.written, 0);
    assert.deepEqual(readRetro(retroLedgerPath(ledgerFile)), []);
    assert.equal(r.lines.length, 1);
  });
  test('a GitHub error of one PR is a line; the tick goes on and never throws', async () => {
    const ledgerFile = join(mk(), 'ledger.json');
    const r = await retroTick(args(ledgerFile, { read: async () => { const e = new Error('x'); e.status = 502; throw e; } }));
    assert.ok(r.lines.some((l) => /HTTP 502/.test(l)));
    assert.equal(r.written, 2); // stop + budget still recorded
  });
  test('at most `max` PR outcomes are read per tick', async () => {
    const ledgerFile = join(mk(), 'ledger.json'); let calls = 0;
    await retroTick(args(ledgerFile, { max: 1, read: async (g, p) => { calls += 1; return facts[p.number]; } }));
    assert.equal(calls, 1);
  });
});

describe('mutations: switching off a guard breaks a test above', () => {
  const src = readFileSync(new URL('../retro-ledger.mjs', import.meta.url), 'utf8');
  const load = async (mutate) => {
    const text = mutate(src);
    assert.notEqual(text, src, 'the mutation must change the source');
    const f = join(mk(), 'mutant.mjs');
    writeFileSync(f, text.replace(/from '(\.\/[^']+)'/g, (_, p) => `from '${new URL(p.replace('./', '../'), import.meta.url).href}'`).replace(/from '(#core\/[^']+)'/g, (_, p) => `from '${import.meta.resolve(p)}'`));
    return import(f);
  };
  test('without the idempotence guard the same outcome is written twice', async () => {
    const m = await load((s) => s.replace('if (!r || seen.has(retroKey(r))) continue;', 'if (!r) continue;'));
    const f = join(mk(), 'r.jsonl');
    m.appendRetro(f, [row(), row()]);
    assert.equal(m.readRetro(f).length, 2);
  });
  test('without the closed list of causes an invented cause is written', async () => {
    const m = await load((s) => s.replace("(RETRO_CAUSES.includes(c) ? c : 'unknown')", '(c)'));
    assert.deepEqual(m.sanitizeRetro(row({ causes: ['made-up'] })).causes, ['made-up']);
  });
  test('without the trusted-actor filter a stranger plants a cause', async () => {
    const m = await load((s) => s.replace('.filter((c) => isActor(c?.user?.login, f.actors ?? []))', ''));
    assert.deepEqual(m.deriveCauses({ actors, labels, prComments: [c('## RECENZE — oprav', 'stranger')] }), ['review-rounds']);
  });
  test('without the STOP exclusion a stopped task counts as first time', async () => {
    const m = await load((s) => s.replace(' && !stopped.has(r.issue)', ''));
    const rows = [row({ issue: 3 }), row({ issue: 3, pr: null, outcome: 'stop', causes: ['stop-missing-info'] })];
    assert.equal(m.retroSummary(rows, { now: new Date(T0) }).firstPass, 1);
    assert.equal(retroSummary(rows, { now: new Date(T0) }).firstPass, 0);
  });
});

describe('wiring: the Dispatcher tick', () => {
  test('the tick calls retroTick with `live` after the usage step', () => {
    const src = readFileSync(new URL('../dispatcher.mjs', import.meta.url), 'utf8');
    assert.match(src, /await retroTick\(\{[^}]*\blive\b[^}]*\}\)/);
    assert.ok(src.indexOf('retroTick({') > src.indexOf('usageTick({'));
  });
});
