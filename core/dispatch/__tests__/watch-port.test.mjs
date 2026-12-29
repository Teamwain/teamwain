// T2l3 (new in the port, nothing upstream): what the generalisation changed in the watches — the owner is `actors`, the time zone is a parameter, the canary label is data,
// the notify channel is a function, the models are tiers. Each test names the upstream behaviour it replaces. No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canaryAlarms, canaryDaytime, canaryWatchStep, detectStalls, stallMessage, stallWatchStep, watchAlert } from '../stall-watch.mjs';
import { mergeMessage, mergeWatchStep } from '../merge-watch.mjs';
import { detectFlow, orphanOwner } from '../flow-watch.mjs';
import { flowTick } from '../flow-report.mjs';
import { buildState, headerModel, loadFactorySnapshot, prFacts, queueFacts, renderText } from '../factory-state.mjs';
import { computeMetrics, factsOf, metricsLines, metricsStep } from '../factory-metrics.mjs';
import { labelRulesOf } from '../label-rules.mjs';
import { FIXTURE_PROJECT, loadDispatch } from './work-helpers.mjs';

const T0 = Date.parse('2026-11-13T09:00:00Z');
const at = (min) => new Date(T0 + min * 60_000);
const labels = { ready: 'ready-to-ship', blocked: 'ship-blocked', needsHuman: 'needs-human', needsRebase: 'needs-rebase', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', navrh: 'prompt:navrh' };
const issues = (n) => Array.from({ length: n }, (_, i) => ({ number: 100 + i, labels: ['prompt', 'prompt:pripraveno'] }));
const base = { entries: [], labels, cap: 5, minQueue: 5 };
const tick = { candidates: [{ druh: 'implementator' }], notes: [] };
const RULES = labelRulesOf({ canary: { label: 'bird', file: 'bird.md', author: 'bird-bot', refs: 1, lineRe: '^x', branchRe: '^bird/' } });

describe('the owner is `actors` (upstream: a constant login)', () => {
  const stop = { number: 300, labels: ['prompt', 'prompt:navrh'], comments: [{ id: 7, user: { login: 'boss' }, body: '## DEN — STOP → boss\nx', created_at: at(0).toISOString() }] };
  const chatOk = { number: 5, labels: [], head: { sha: 'a'.repeat(40) }, headDate: at(-10).toISOString(), comments: [{ id: 1, user: { login: 'boss' }, body: `## RECENZE — OK\n<!-- chat-ok:${'a'.repeat(40)} -->`, created_at: at(-5).toISOString(), updated_at: at(-5).toISOString() }] };
  const kinds = (actors) => detectStalls({ snap: { issues: [...issues(5), stop], prs: [chatOk] }, tick, ...base, actors }).map((s) => s.kind);
  test('the STOP comment and chat-ok of an actor count; with an empty / other list nothing counts (nobody = nothing is reported as the owner\'s)', () => {
    assert.deepEqual(kinds(['boss']).sort(), ['chat-ok-bez-stitku', 'stop-ceka-na-vlastnika']);
    assert.deepEqual(kinds([]), []);
    assert.deepEqual(kinds(['someone-else']), []);
  });
  test('the orphan owner label follows the marks of the actors only', () => {
    const pr = { number: 1, comments: [{ user: { login: 'boss' }, body: '## REPORT pro Chat\nx' }] };
    assert.equal(orphanOwner(pr, ['boss']), 'Recenzent / Chat');
    assert.equal(orphanOwner(pr, []), 'Implementátor / Opravář');
  });
  test('factory state: START / REPORT of a non-actor are not shown, and the queue facts follow the same rule', () => {
    const pr = { number: 1, title: 't', body: 'Refs #1', headSha: 'b'.repeat(40), headDate: at(-60).toISOString(), acceptShas: ['b'.repeat(40)], labels: [], issueComments: [], checkRuns: [], statuses: [],
      comments: [{ id: 1, user: { login: 'boss' }, body: '## START — Issue #1', created_at: at(-30).toISOString() }, { id: 2, user: { login: 'boss' }, body: '## REPORT pro Chat', created_at: at(-20).toISOString() }] };
    const mk = (actors) => prFacts(pr, { labels, reportMark: '## REPORT pro Chat', actors });
    assert.equal(mk(['boss']).start.author, 'boss');
    assert.equal(mk(['boss']).reportFresh, true);
    assert.equal(mk([]).start, null);
    assert.equal(mk([]).report, null);
    const iss = { number: 9, labels: ['prompt:bezi'], body: '', comments: pr.comments };
    assert.equal(queueFacts(iss, { stateLabels: ['prompt:bezi'], reportMark: '## REPORT pro Chat', actors: [] }).start, null);
    assert.equal(queueFacts(iss, { stateLabels: ['prompt:bezi'], reportMark: '## REPORT pro Chat', actors: ['boss'] }).report.author, 'boss');
  });
  test('metrics: commits / comments / label events of a non-actor are not interventions', () => {
    const pr = { number: 1, merged_at: '2026-11-18T10:00:00Z', labels: [] };
    const raw = { pr, commits: [{ author: { login: 'boss' } }], comments: [{ user: { login: 'boss' }, body: 'manual' }], events: [] };
    assert.deepEqual([factsOf({ ...raw, actors: ['boss'] }).ownerCommits, factsOf({ ...raw, actors: ['boss'] }).ownerComments], [1, 1]);
    assert.deepEqual([factsOf({ ...raw, actors: [] }).ownerCommits, factsOf({ ...raw, actors: [] }).ownerComments], [0, 0]);
  });
});

describe('the time zone is a parameter (upstream: Europe/Prague)', () => {
  const S = { key: 'blokovane:1:x', kind: 'blokovane', target: 1, text: 'PR #1 je blokované (ship-blocked)' };
  test('stall message, merge message, state text show the zone of the project', () => {
    const first = { [S.key]: '2026-11-13T09:00:00Z' };
    assert.match(stallMessage([S], first, {}), /od 13\. 11\. 10:00 /);
    assert.match(stallMessage([S], first, {}, 'Asia/Tokyo'), /od 13\. 11\. 18:00 /);
    const alarm = [{ number: 1, title: 't', login: 'x', mergedAt: '2026-11-13T09:00:00Z', reason: 'r' }];
    assert.match(mergeMessage(alarm), /v 10:00 /);
    assert.match(mergeMessage(alarm, 'Asia/Tokyo'), /v 18:00 /);
    assert.match(renderText({ now: '2026-11-13T09:00:00Z', prs: [], queue: [], failedRuns: [], critical: [] }, { timeZone: 'Asia/Tokyo' }), /^Teamwain 13\. 11\. 18:00 Asia\/Tokyo /);
  });
  test('quiet hours of the notify message and the daytime of the canary follow the zone', async () => {
    const sent = [];
    const st = { first: { [S.key]: '2026-11-13T07:00:00Z' } };
    // 09:30 UTC: day in Prague (10:30), night in Los Angeles (01:30)
    await stallWatchStep({ stalls: [S], now: new Date('2026-11-13T09:30:00Z'), state: st, send: async (t, silent) => sent.push(silent), save: () => {} });
    await stallWatchStep({ stalls: [S], now: new Date('2026-11-13T09:30:00Z'), state: st, send: async (t, silent) => sent.push(silent), save: () => {}, timeZone: 'America/Los_Angeles' });
    assert.deepEqual(sent, [false, true]);
    assert.equal(canaryDaytime(new Date('2026-11-13T09:30:00Z')), true);
    assert.equal(canaryDaytime(new Date('2026-11-13T09:30:00Z'), 'America/Los_Angeles'), false);
  });
  test('the merge watch passes the zone to the message', async () => {
    const gh = { repo: 'o/r', call: async (m, p) => (p.startsWith('/pulls?') ? [{ number: 7, title: 't', merged_at: '2026-11-13T08:55:00Z' }] : { number: 7, title: 't', merged_at: '2026-11-13T08:55:00Z', merged_by: { login: 'mallory' } }), raw: async () => ({}), paginate: async () => [] };
    const sent = [];
    await mergeWatchStep({ gh, now: new Date('2026-11-13T09:00:00Z'), state: { since: '2026-11-13T08:00:00Z', seen: [] }, cfg: { enabled: true }, send: async (t) => sent.push(t), save: () => {}, timeZone: 'Asia/Tokyo' });
    assert.match(sent[0], /v 17:55 /);
  });
});

describe('the canary label is data (upstream: a constant)', () => {
  const canary = (over = {}) => ({ number: 900, labels: ['bird'], draft: true, created_at: '2026-11-13T07:00:00Z', head: { sha: 'c'.repeat(40) }, comments: [], files: ['bird.md'], canary: { author: 'bird-bot', authorType: 'Bot', refOk: true, repoFull: 'o/r', files: [{ filename: 'bird.md', status: 'modified', additions: 1, deletions: 1, lineOk: true }] }, ...over });
  test('the canary PR is left out of the stalls / flow only with the project rules; without them the label is an ordinary label', () => {
    const snap = { issues: issues(5), prs: [canary({ labels: ['bird', 'ship-blocked'] })] };
    assert.deepEqual(detectStalls({ snap, tick, ...base, labelRules: RULES }).map((s) => s.kind), []);
    assert.deepEqual(detectStalls({ snap, tick, ...base }).map((s) => s.kind), ['blokovane']);
    assert.deepEqual(detectFlow({ labels, now: at(0), tick: {}, snap: { issues: [], prs: [canary({ created_at: at(-1).toISOString() })] }, labelRules: RULES }), []);
  });
  test('canaryAlarms: a stuck canary during the day = one alarm (zone aware); a forged one = the alarm with the label of the project', () => {
    const now = new Date('2026-11-13T09:30:00Z'); // 10:30 Prague, canary 2 h 30 min old
    const a = canaryAlarms({ prs: [canary()], now, repo: 'o/r', labelRules: RULES, labels });
    assert.equal(a.length, 1);
    assert.match(a[0].text, /^🐤 Kanárek stojí 150 min v draft, čeká na podpis \(PR #900\)$/);
    assert.deepEqual(canaryAlarms({ prs: [canary()], now, repo: 'o/r', labelRules: RULES, labels, timeZone: 'America/Los_Angeles' }), [], 'night in the zone of the project');
    const forged = canaryAlarms({ prs: [canary({ canary: { author: 'mallory', authorType: 'User', refOk: true, repoFull: 'o/r', files: [{ filename: 'bird.md', status: 'modified', additions: 1, deletions: 1, lineOk: true }] } })], now: new Date('2026-11-13T07:05:00Z'), repo: 'o/r', labelRules: RULES, labels });
    assert.match(forged[0].text, /^🚨 Kanárek podvržen: PR #900 má štítek bird, ale autor není workflow kanárka/);
    assert.equal(canaryAlarms({ prs: [canary()], now, repo: 'o/r', labels }).length, 0, 'no canary rules = no canary');
  });
  test('canaryWatchStep: at-most-once (state before the send), the alarm goes through `send`', async () => {
    const order = [];
    const r = await canaryWatchStep({ snap: { prs: [canary()], repo: 'o/r' }, now: new Date('2026-11-13T09:30:00Z'), labels, labelRules: RULES, send: async () => order.push('send'), save: () => order.push('save') });
    assert.deepEqual(order, ['save', 'send']);
    assert.equal(r.state.notified.length, 1);
  });
  test('watchAlert maps the messages of the watches to the kinds of the ringing policy', () => {
    assert.equal(watchAlert.stall('🔴 Teamwain stojí > 6 h: #1 → řekni Chatu'), 'ceka-na-vlastnika');
    assert.equal(watchAlert.stall('⏸️ Stojí: x'), null);
    assert.equal(watchAlert.canary('🚨 x'), 'bezpecnost');
    assert.equal(watchAlert.canary('🐤 x'), null);
    assert.equal(watchAlert.merge('x'), 'bezpecnost');
  });
  test('the metrics leave the canary out only with the project rules', () => {
    const f = (labelsOf) => factsOf({ pr: { number: 1, created_at: '2026-11-18T09:00:00Z', merged_at: '2026-11-18T09:20:00Z', labels: labelsOf } });
    const m = computeMetrics({ merged: [f(['bird']), f([])], now: new Date('2026-11-19T10:00:00Z'), labelRules: RULES });
    assert.equal(m.pocetSloucenych, 1);
    assert.deepEqual(m.kanarek, { pocet: 1, posledniMin: 20, medianMin: 20, maxMin: 20 });
    assert.equal(computeMetrics({ merged: [f(['bird'])], now: new Date('2026-11-19T10:00:00Z') }).pocetSloucenych, 1);
    assert.equal(computeMetrics({ merged: [f(['bird'])], now: new Date('2026-11-19T10:00:00Z') }).kanarek, null);
  });
});

describe('the notify channel is a function `send(text, { silent, alert })` (upstream: the bot token and chat id)', () => {
  const NOW = new Date('2026-11-23T09:00:00Z');
  const snap = { issues: [], prs: [{ number: 11, labels: ['ready-to-ship'], risk: 'A', draft: true, head: { sha: 'abcdef1234567' }, comments: [], created_at: new Date(NOW.getTime() - 3600_000).toISOString() }] };
  const wq = { labels: { state: {} } };
  const cfg = { flowWatch: { enabled: true, live: true } };
  const run = (now, notify, extra = {}) => flowTick({ snap, tick: {}, now, cfg, labels, wq, notify, live: true, ...extra });
  test('the message is sent with the silent flag and the alert kind; no `ok` / no `send` = nothing is sent, the state stays', async () => {
    const calls = [];
    const notify = { ok: true, send: async (text, o) => { calls.push({ text, o }); } };
    let r = await run(NOW, notify);
    r = await run(new Date(NOW.getTime() + 80 * 60_000), notify, { prev: r.state });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].o, { silent: true, alert: null });
    assert.match(calls[0].text, /ready-to-ship, ale nesloučené/);
    for (const bad of [null, { ok: false, send: async () => { calls.push('x'); } }, { ok: true }]) {
      const r2 = await run(new Date(NOW.getTime() + 90 * 60_000), bad, { prev: r.state });
      assert.match(r2.section, /^Tok:/);
    }
    assert.equal(calls.length, 1);
  });
  test('the time zone of the quiet hours (22–07) is the zone of the project', async () => {
    const calls = [];
    const notify = { ok: true, send: async (text) => { calls.push(text); } };
    const now = new Date('2026-11-23T21:00:00Z'); // 22:00 Prague = night, 13:00 Los Angeles = day
    const prev = { first: { 'ready:11': new Date(now.getTime() - 100 * 60_000).toISOString() }, reported: [] };
    await run(now, notify, { prev });
    assert.equal(calls.length, 0, 'night in Prague');
    await run(now, notify, { prev, timeZone: 'America/Los_Angeles' });
    assert.equal(calls.length, 1, 'day in Los Angeles');
  });
});

describe('the models are tiers (upstream: model literals)', () => {
  test('headerModel: a tier or a name of the project map, canonical name out, anything else null', () => {
    const MODELS = { small: 'mini', medium: 'std', large: 'max' };
    assert.equal(headerModel('model: medium', MODELS), 'std');
    assert.equal(headerModel('model: std', MODELS), 'std');
    assert.equal(headerModel('model: sonnet', MODELS), 'sonnet', 'the old name stays known');
    assert.equal(headerModel('model: gpt', MODELS), null);
    assert.equal(headerModel('model: sonnet'), 'sonnet');
    assert.equal(headerModel('model: large'), 'opus');
    assert.equal(headerModel(''), null);
  });
  test('the cost split of the metrics follows the project map and the lines print its names', () => {
    const MODELS = { small: 'mini', medium: 'std', large: 'max' };
    const entries = ['max', 'std', 'mini'].map((model, i) => ({ ts: '2026-11-17T10:00:00Z', mode: 'live', druh: 'implementator', model, odhadJednotek: 10 * (i + 1) }));
    const f = factsOf({ pr: { number: 1, merged_at: '2026-11-18T10:00:00Z', labels: [] } });
    const m = computeMetrics({ entries, merged: [f], now: new Date('2026-11-19T10:00:00Z'), models: MODELS });
    assert.deepEqual(m.cena.podleModelu, { max: 10, std: 20, mini: 30 });
    assert.match(metricsLines(m, MODELS)[0], /max 10 \/ std 20 \/ mini 30\)/);
    assert.match(metricsLines(computeMetrics({ entries: [], merged: [f], now: new Date('2026-11-19T10:00:00Z') }))[0], /opus 0 \/ sonnet 0 \/ haiku 0\)/, 'defaults = the upstream models');
  });
});

describe('the project root and the state file', () => {
  test('buildState with the loaders of the sample project; loadFactorySnapshot needs the default branch of the project (no hard-wired master)', async () => {
    const st = buildState({ now: '2026-11-10T09:00:00Z', prs: [], issues: [], runs: [] }, { root: FIXTURE_PROJECT });
    assert.deepEqual(st.prs, []);
    await assert.rejects(() => loadFactorySnapshot({ paginate: async () => [{ number: 1, head: { sha: 'a'.repeat(40) }, labels: [] }], call: async () => ({ parents: [], commit: {} }) }, { stateLabels: [] }), /defaultBranch is required/);
  });
  test('metricsStep: a symlink planted at the metrics file = a line and nothing written (no recount through it)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'metrics-ln-'));
    try {
      const target = join(dir, 'target.json');
      writeFileSync(target, '{"computedAt":"2026-11-18T00:00:00Z","metrics":{"pocetSloucenych":99}}');
      const file = join(dir, 'm.json');
      symlinkSync(target, file);
      const lines = [];
      let loaded = 0;
      const r = await metricsStep({ client: {}, cfg: { metrics: { enabled: true, hour: 6 } }, file, now: new Date('2026-11-19T10:00:00Z'), lines, load: async () => { loaded += 1; return { merged: [], gets: 0, reason: null }; } });
      assert.equal(r, null);
      assert.equal(loaded, 0);
      assert.match(lines[0], /nejde bezpečně číst/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('the state of the tick: the dispatch data of the sample project is used by the helpers', () => assert.ok(loadDispatch().stallWatch.enabled));
});
