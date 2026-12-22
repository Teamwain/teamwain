// Ported from <upstream> scripts/ops/__tests__/canary.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the canary (label, file, author, `Refs #`, line format) is the project's data (`rules`),
// the repo / base branch / time zone / owner are parameters, so the test builds them itself. Nothing else changed. No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { LINE_PREFIX, branchName, canaryLine, produceCanary } from '../canary.mjs';
import { canaryFacts, canaryProblems, labelRulesOf } from '../label-rules.mjs';
import { LABEL_MARK, labelProblems } from '../dispatch-label.mjs';
import { labelStep } from '../label-step.mjs';
import { canaryAlarms, canaryWatchStep, detectStalls } from '../stall-watch.mjs';
import { computeMetrics, metricsLines } from '../factory-metrics.mjs';
import { classifyMerge } from '../merge-watch.mjs';
import { ACTORS, REPO, repair, labels } from './work-helpers.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const CANARY_FILE = 'docs/ops/_kanarek.md';
const CANARY_LABEL = 'kanarek';
const LINE_RE = /^poslední průlet: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const RULES = labelRulesOf({ canary: { label: CANARY_LABEL, file: CANARY_FILE, author: 'github-actions[bot]', refs: 1210, lineRe: LINE_RE.source, branchRe: '^canary/\\d{8}-\\d{2}$' } });
const cfg = { repo: REPO, mergeWatch: { allowed: { 'github-actions[bot]': 'any' } } };
const H = 'c'.repeat(40);
const OLD = '2026-11-23T08:15:03.000Z';
const NEW = '2026-11-23T14:15:07.000Z';
const patch = (del = `poslední průlet: ${OLD}`, add = `poslední průlet: ${NEW}`) => `@@ -6 +6 @@\n-${del}\n+${add}`;
const file = (over = {}) => ({ filename: CANARY_FILE, status: 'modified', additions: 1, deletions: 1, patch: patch(), ...over });
const detail = (over = {}) => ({ user: { login: 'github-actions[bot]', type: 'Bot' }, head: { ref: 'canary/20261123-15', repo: { full_name: cfg.repo } }, ...over });
const canaryPr = ({ d = detail(), files = [file()], ...over } = {}) => ({
  number: 900, draft: true, title: 'KANAREK', body: 'Refs #1210\n\n## REPORT pro Chat', labels: [CANARY_LABEL], head: { sha: H, repoFull: cfg.repo },
  user: 'github-actions[bot]', created_at: '2026-11-23T14:15:10Z', comments: [], files: files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean),
  risk: 'A', statuses: [], canary: canaryFacts(d, files, RULES), ...over,
});
const P = (p) => labelProblems(p, { repair, labels, repo: cfg.repo, entries: [], opusOnly: ['x/**'], actors: ACTORS, rules: RULES });

describe('podpis kanárka (dispatch-label.mjs › labelProblems)', () => {
  test('(1) diff jen _kanarek.md ve formátu → podpis bez chat-ok', () => assert.deepEqual(P(canaryPr()), []));
  test('(2) diff s dalším souborem → bez podpisu + alarm', () => {
    const pr = canaryPr({ files: [file(), { filename: 'scripts/ops/lib/canary.mjs', status: 'modified', additions: 1, deletions: 0, patch: '+x' }] });
    assert.ok(P(pr).includes('diff není přesně jeden soubor kanárka'));
    assert.match(canaryAlarms({ prs: [pr], now: new Date('2026-11-23T14:20:00Z'), repo: cfg.repo, labels, labelRules: RULES })[0].text, /Kanárek podvržen: PR #900/);
  });
  test('(2b) snímek PR má jiný soubor než fakta → bez podpisu', () => assert.ok(P({ ...canaryPr(), files: ['scripts/x.mjs'] }).includes('diff není přesně jeden soubor kanárka')));
  test('(3) řádek mimo formát → bez podpisu', () => {
    for (const add of ['poslední průlet: zítra', `poslední průlet: ${NEW} ; rm -rf`, 'chat-ok', `Poslední průlet: ${NEW}`]) {
      assert.ok(P(canaryPr({ files: [file({ patch: patch(undefined, add) })] })).includes('řádek mimo formát průletu'), add);
    }
    assert.ok(P(canaryPr({ files: [file({ additions: 2, patch: `${patch()}\n+navíc` })] })).length > 0, 'dva přidané řádky');
  });
  test('(4) autor není workflow kanárka → bez podpisu', () => {
    assert.ok(P(canaryPr({ d: detail({ user: { login: 'SomeUser', type: 'User' } }) })).includes('autor není workflow kanárka'));
    assert.ok(P(canaryPr({ d: detail({ user: { login: 'github-actions[bot]', type: 'User' } }) })).includes('autor není workflow kanárka'));
  });
  test('Útočník: jiná větev, fork, přejmenování, nový soubor, riziko B, bez Refs #1210, chybí fakta', () => {
    assert.ok(P(canaryPr({ d: detail({ head: { ref: 'claude/x', repo: { full_name: cfg.repo } } }) })).length > 0);
    assert.ok(P(canaryPr({ d: detail({ head: { ref: 'canary/20261123-15', repo: { full_name: 'evil/fork' } } }) })).length > 0);
    assert.ok(P(canaryPr({ files: [file({ status: 'renamed', previous_filename: 'docs/platform/routines.md' })] })).length > 0);
    assert.ok(P(canaryPr({ files: [file({ status: 'added' })] })).length > 0);
    assert.ok(P(canaryPr({ risk: 'B' })).length > 0);
    assert.ok(P(canaryPr({ body: 'Refs #1559' })).length > 0);
    assert.ok(P(canaryPr({ canary: undefined })).length > 0);
    assert.ok(P(canaryPr({ canary: { error: true } })).length > 0);
    assert.ok(P(canaryPr({ labels: [CANARY_LABEL, 'needs-human'] })).length > 0);
  });
  test('běžné PR bez štítku kanarek jde dál běžnou cestou (bez chat-ok nic)', () => {
    const pr = { ...canaryPr(), labels: [], risk: 'B' };
    assert.ok(P(pr).includes('bez platné značky Chatu pro přesnou hlavu'));
  });
  test('labelStep: kanárek dostane ready-to-ship a komentář se značkou Dispečera; podruhé ne', async () => {
    const writes = [];
    const call = async (method, path, body) => { if (method === 'GET') return { state: 'open', draft: true, head: { sha: H }, labels: [{ name: CANARY_LABEL }] }; writes.push([method, path, body]); return {}; };
    const entries = [];
    const snap = { repo: cfg.repo, prs: [canaryPr()] };
    const r = await labelStep({ client: { call }, snap, entries, now: new Date('2026-11-23T14:20:00Z'), mode: 'live', stage: '🟢', write: true, repair, labels, actors: ACTORS, rules: RULES });
    assert.deepEqual(writes[0], ['POST', '/issues/900/labels', { labels: ['ready-to-ship'] }]);
    assert.ok(writes[1][2].body.startsWith(LABEL_MARK) && writes[1][2].body.includes(`<!-- dispecer-stitek:${H} -->`));
    assert.match(r.lines.at(-1), /kanárek/);
    const again = await labelStep({ client: { call }, snap, entries, now: new Date('2026-11-23T14:35:00Z'), mode: 'live', stage: '🟢', write: true, repair, labels, actors: ACTORS, rules: RULES });
    assert.equal(writes.length, 2, again.lines.join('\n'));
  });
  test('mutace: kontrola přesného diffu je nutná — bez ní by (2) prošlo', () => {
    const pr = canaryPr({ files: [file(), { filename: 'src/index.ts', status: 'modified', additions: 1, deletions: 1, patch: '-a\n+b' }] });
    assert.ok(canaryProblems(pr, { repo: cfg.repo, rules: RULES }).length > 0);
    assert.ok(P(pr).length > 0);
  });
});

describe('výrobce (produceCanary)', () => {
  const fake = (openList = []) => {
    const calls = [];
    const content = Buffer.from(`---\ntype: guide\n---\nposlední průlet: ${OLD}\n`).toString('base64');
    const api = async (method, path, body) => {
      calls.push([method, path, body]);
      if (path.startsWith('/issues?')) return openList;
      if (path === '/git/ref/heads/trunk') return { object: { sha: 'm'.repeat(40) } };
      if (method === 'GET' && path.startsWith('/contents/')) return { sha: 'blob1', content };
      if (path === '/pulls') return { number: 901 };
      return {};
    };
    return { api, calls };
  };
  const now = new Date('2026-11-23T08:15:00Z'); // 09:15 Praha
  test('(5) otevřený kanárek existuje → nový se nevyrobí (jen alarm)', async () => {
    const f = fake([{ number: 899, pull_request: {} }]);
    const r = await produceCanary({ api: f.api, rules: RULES, base: 'trunk', now, live: true, scheduled: true });
    assert.equal(r.action, 'alarm');
    assert.equal(f.calls.filter(([m]) => m !== 'GET').length, 0);
  });
  test('ostrý běh: větev canary/<datum-hh>, změna jen řádku průletu, draft PR se štítkem a Refs #1210', async () => {
    const f = fake();
    const r = await produceCanary({ api: f.api, rules: RULES, base: 'trunk', now, live: true, scheduled: true });
    assert.equal(r.action, 'created');
    const w = f.calls.filter(([m]) => m !== 'GET');
    assert.deepEqual(w[0], ['POST', '/git/refs', { ref: 'refs/heads/canary/20261123-09', sha: 'm'.repeat(40) }]);
    const put = w[1][2];
    assert.equal(w[1][1], `/contents/${CANARY_FILE}`);
    assert.equal(Buffer.from(put.content, 'base64').toString('utf8'), `---\ntype: guide\n---\n${canaryLine(now)}\n`);
    assert.ok(LINE_RE.test(canaryLine(now)));
    assert.ok(canaryLine(now).startsWith(LINE_PREFIX));
    assert.equal(w[2][2].draft, true); assert.equal(w[2][2].base, 'trunk'); assert.match(w[2][2].body, /^Refs #1210\n/); assert.match(w[2][2].body, /## REPORT pro Chat/);
    assert.deepEqual(w[3], ['POST', '/issues/901/labels', { labels: [CANARY_LABEL] }]);
  });
  test('plán mimo 9 / 15 h Praha → nic; dry-run → jen plán; ruční běh hodiny nehlídá', async () => {
    assert.equal((await produceCanary({ api: fake().api, rules: RULES, base: 'trunk', now: new Date('2026-11-23T07:15:00Z'), live: true, scheduled: true })).action, 'skip');
    const f = fake();
    const r = await produceCanary({ api: f.api, rules: RULES, base: 'trunk', now: new Date('2026-11-23T07:15:00Z'), live: false, scheduled: false });
    assert.equal(r.action, 'plan'); assert.equal(f.calls.filter(([m]) => m !== 'GET').length, 0);
  });
  test('větev podle letního času (07:15 UTC v červenci = 09 h Praha)', () => assert.equal(branchName(new Date('2026-07-01T07:15:00Z')), 'canary/20260701-09'));
});

describe('hlídač kanárka (canaryWatchStep)', () => {
  const open = (created) => canaryPr({ created_at: created });
  const run = async (now, state) => { const sent = []; const r = await canaryWatchStep({ labelRules: RULES, snap: { repo: cfg.repo, prs: [open('2026-11-23T06:55:00Z')] }, now: new Date(now), state, labels, send: async (t) => sent.push(t), save: () => {} }); return { sent, r }; };
  test('(6) 2 h 05 min bez sloučení v 10:00 Praha → 1 zpráva; další tick → žádná', async () => {
    const a = await run('2026-11-23T09:00:00Z');
    assert.equal(a.sent.length, 1); assert.match(a.sent[0], /^🐤 Kanárek stojí 125 min v draft, čeká na podpis \(PR #900\)$/);
    const b = await run('2026-11-23T09:15:00Z', a.r.state);
    assert.equal(b.sent.length, 0);
  });
  test('(6) totéž ve 21:00 Praha → nic', async () => {
    const sent = [];
    await canaryWatchStep({ labelRules: RULES, snap: { repo: cfg.repo, prs: [open('2026-11-23T17:55:00Z')] }, now: new Date('2026-11-23T20:00:00Z'), labels, send: async (t) => sent.push(t), save: () => {} });
    assert.equal(sent.length, 0);
  });
  test('pod 2 h → nic; uložení selže → nic se neposílá', async () => {
    const sent = [];
    await canaryWatchStep({ labelRules: RULES, snap: { repo: cfg.repo, prs: [open('2026-11-23T08:00:00Z')] }, now: new Date('2026-11-23T09:00:00Z'), labels, send: async (t) => sent.push(t), save: () => {} });
    await canaryWatchStep({ labelRules: RULES, snap: { repo: cfg.repo, prs: [open('2026-11-23T06:00:00Z')] }, now: new Date('2026-11-23T09:00:00Z'), labels, send: async (t) => sent.push(t), save: () => { throw new Error('disk'); } });
    assert.equal(sent.length, 0);
  });
  test('zpráva bez textu z GitHubu (titulek ani tělo)', () => {
    const a = canaryAlarms({ prs: [canaryPr({ title: 'EVIL', body: 'Refs #1210 EVIL', created_at: '2026-11-23T06:00:00Z', files: [file({ patch: patch(undefined, 'EVIL') })] })], now: new Date('2026-11-23T09:00:00Z'), repo: cfg.repo, labels, labelRules: RULES });
    assert.equal(a.length, 2); assert.ok(!JSON.stringify(a).includes('EVIL'));
  });
});

describe('(7) metriky a hlídač stání kanárka nepočítají; sloučení kapitánem projde', () => {
  test('detectStalls: ready kanárek → žádné ready-nesloucene', () => {
    const snap = { issues: Array.from({ length: 5 }, (_, i) => ({ number: i + 1, labels: ['prompt:pripraveno'] })), prs: [canaryPr({ labels: [CANARY_LABEL, 'ready-to-ship'] }), { number: 5, labels: ['ready-to-ship'], head: { sha: H } }] };
    const st = detectStalls({ labelRules: RULES, snap, tick: { candidates: [{ druh: 'implementator' }], notes: [] }, entries: [], labels: { ready: 'ready-to-ship', blocked: 'ship-blocked', needsHuman: 'needs-human', needsRebase: 'needs-rebase', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi' }, cap: 5 });
    assert.deepEqual(st.map((s) => s.target), [5]);
  });
  test('computeMetrics: kanárek mimo 5 metrik, vlastní řádek průletu', () => {
    const f = (n, ls, created, merged) => ({ number: n, labels: ls, createdAt: created, mergedAt: merged, revertTitle: false, ownerCommits: 0, ownerComments: 0, readyAdded: [] });
    const m = computeMetrics({ labelRules: RULES, now: new Date('2026-11-23T20:00:00Z'), merged: [f(1, [], '2026-11-22T10:00:00Z', '2026-11-22T12:00:00Z'), f(2, [CANARY_LABEL], '2026-11-23T08:15:00Z', '2026-11-23T09:05:00Z'), f(3, [CANARY_LABEL], '2026-11-23T14:15:00Z', '2026-11-23T14:52:00Z')] });
    assert.equal(m.pocetSloucenych, 1); assert.equal(m.bezZasahu.z, 1);
    assert.deepEqual(m.kanarek, { pocet: 2, posledniMin: 37, medianMin: 43.5, maxMin: 50 });
    assert.match(metricsLines(m).at(-1), /^Kanárek: průlet 37 min/);
  });
  test('merge-watch: kanárek sloučený kapitánem (github-actions[bot]) = povoleno', () => {
    assert.equal(classifyMerge({ pr: { merged_by: { login: 'github-actions[bot]' }, merged_at: '2026-11-23T09:05:00Z' }, allowed: cfg.mergeWatch.allowed }).ok, true);
  });
  test('deploy/dispatch.json: hlídač kanárka zapnutý', () => assert.equal(loadDispatch().canaryWatch?.enabled, true));
});
