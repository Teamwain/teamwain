// T2c2b2: captain-plan CLI. Ported cases of upstream captain-red-check.test.mjs (KAPITAN-CERVENY-CHECK-1, #1778) over the generic plan + wiring tests
// (configuration from the default branch, read-only, `defaultBranch`, batch mode refused → #23). Injected fetch, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#core/train/cli/plan.mjs';
import { redCheckVerdict, deferRedChecks, readHeadChecks, RED_CONCLUSIONS } from '#core/train/cli/plan-lib.mjs';
import { project, scripted, jobEnv, quiet, REPO } from './cli-helpers.mjs';

const sha = (c) => c.repeat(40);
const HEAD = sha('b');
const OLD_HEAD = sha('a');
const run = (name, status, conclusion = null) => ({ name, status, conclusion });
const AE = 'Agent Eval (sady 40 + 15, replay bez LLM)';
const WATCH = ['PR testy', 'Agent Eval'];

/** Plan over one PR #20 (docs only = risk A, label by a trusted actor). `checks` = body of the head's check runs; undefined = route missing (HTTP 404). */
async function plan(checks, { extraRoutes = [], base = 'main', argv = ['--github-output'], p = project({ edit: { 'deploy/release-train.json': (t) => { t.redCheckWatch = WATCH; } } }), regenBranch } = {}) {
  const pull = { number: 20, title: 'DOCS-X-20: úprava', draft: true, labels: [{ name: 'ready-to-ship' }], html_url: `https://github.com/${REPO}/pull/20`, head: { sha: HEAD, ref: regenBranch ?? 'feat', repo: { full_name: REPO } }, base: { ref: base } };
  const files = [{ filename: 'docs/platform/release-train.md', status: 'modified' }];
  const s = scripted([
    ['GET', /^\/issues$/, (m, b, u) => (u.searchParams.get('labels') === 'ready-to-ship' ? [{ number: 20, pull_request: {} }] : [])],
    ['GET', /^\/pulls\/20$/, pull],
    ['GET', /^\/issues\/20\/events$/, [{ event: 'labeled', label: { name: 'ready-to-ship' }, actor: { login: 'acme-owner' }, created_at: new Date().toISOString() }]],
    ['GET', /^\/pulls\/20\/files$/, files],
    ['GET', /^\/pulls\/20\/commits$/, [{ sha: HEAD, commit: { message: 'DOCS-X-20: úprava' } }]],
    ['GET', /^\/compare\//, { files, merge_base_commit: { sha: sha('0') } }],
    ...(checks === undefined ? [] : [['GET', new RegExp(`^/commits/${HEAD}/check-runs$`), { total_count: checks.length, check_runs: checks }]]),
    ...extraRoutes,
    ['GET', /^\/commits\/[0-9a-f]{40}\/statuses$/, []],
    ['GET', /^\/commits\/[0-9a-f]{40}$/, { parents: [] }],
    ['GET', /^\/contents\//, { content: '', encoding: 'base64' }],
    ['GET', /^\/actions\//, { workflow_runs: [] }],
  ]);
  const j = jobEnv();
  try {
    const { lines } = await quiet(() => main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } }));
    const o = j.outputs();
    return { stdout: lines.join('\n'), s, o, order: JSON.parse(o.order), deferred: JSON.parse(o.deferred), rejected: JSON.parse(o.rejected) };
  } finally { j.cleanup(); p.cleanup(); }
}

test('(i) Agent Eval = failure na hlavě → nevybrané, důvod „červený check“ v souhrnu i ve výstupu deferred', async () => {
  const p = await plan([run('PR testy', 'completed', 'success'), run(AE, 'completed', 'failure')]);
  assert.deepEqual(p.order, [], p.stdout);
  assert.equal(p.deferred.length, 1);
  assert.equal(p.deferred[0].number, 20);
  assert.match(p.deferred[0].reason, /červený check Agent Eval .*\(failure\) na hlavě bbbbbbb/);
  assert.match(p.stdout, /#20 \[red-check\] červený check Agent Eval/);
});

test('(i) také PR testy = failure / cancelled / timed_out → nevybrané', async () => {
  for (const c of ['failure', 'cancelled', 'timed_out']) {
    const p = await plan([run('PR testy', 'completed', c)]);
    assert.deepEqual(p.order, [], `${c}: ${p.stdout}`);
    assert.match(p.deferred[0].reason, new RegExp(`červený check PR testy \\(${c}\\)`));
  }
});

test('(ii) failure jen na STARŠÍ hlavě, nová hlava zelená → vybrané (čtou se check runy jen aktuální hlavy)', async () => {
  const p = await plan([run('PR testy', 'completed', 'success'), run(AE, 'completed', 'success')], {
    extraRoutes: [['GET', new RegExp(`^/commits/${OLD_HEAD}/check-runs$`), { check_runs: [run(AE, 'completed', 'failure')] }]],
  });
  assert.deepEqual(p.order, [20], p.stdout);
  assert.deepEqual(p.deferred, []);
});

test('(iii) check běží → odložené (ne vyřazené), důvod „ještě běží“; červený check má přednost před běžícím', async () => {
  const p = await plan([run('PR testy', 'in_progress'), run(AE, 'completed', 'success')]);
  assert.deepEqual(p.order, [], p.stdout);
  assert.deepEqual(p.rejected, []);
  assert.match(p.deferred[0].reason, /check PR testy na hlavě bbbbbbb ještě běží/);
  const both = await plan([run('PR testy', 'queued'), run(AE, 'completed', 'failure')]);
  assert.match(both.deferred[0].reason, /červený check Agent Eval/);
});

test('(iv) check chybí (workflow se nespustil kvůli paths) → vybrané; cizí červený check (jiný workflow) nevadí', async () => {
  assert.deepEqual((await plan([])).order, [20]);
  const other = await plan([run('Docs verify', 'completed', 'failure'), run('PR testy', 'completed', 'success')]);
  assert.deepEqual(other.order, [20], other.stdout);
});

test('(v) chyba API při čtení check runů → nevybrané (fail closed), PR se jen odloží', async () => {
  const p = await plan(undefined);
  assert.deepEqual(p.order, [], p.stdout);
  assert.deepEqual(p.rejected, []);
  assert.match(p.deferred[0].reason, /check runy hlavy bbbbbbb nejdou přečíst .* PR se v tomto běhu nebere/);
  const malformed = await plan(undefined, { extraRoutes: [['GET', new RegExp(`^/commits/${HEAD}/check-runs$`), { message: 'bez check_runs' }]] });
  assert.deepEqual(malformed.order, [], 'odpověď bez check_runs = chyba, ne „žádné checky“');
});

test('port: redCheckVerdict / deferRedChecks / readHeadChecks (čisté části) — seznam sledovaných checků je z dat projektu, výchozí = žádný', async () => {
  assert.deepEqual([...RED_CONCLUSIONS].sort(), ['cancelled', 'failure', 'timed_out']);
  assert.equal(redCheckVerdict([run('PR testy', 'completed', 'failure')]).state, 'ok', 'bez seznamu se nic nesleduje');
  assert.equal(redCheckVerdict([run('PR testy', 'completed', 'failure')], WATCH).state, 'red');
  assert.equal(deferRedChecks([{ number: 1, head: HEAD, checkRuns: [] }], WATCH).ok.length, 1);
  const pages = [Array.from({ length: 100 }, (_, i) => run(`c${i}`, 'completed', 'success')), [run('last', 'completed', 'success')]];
  let page = 0;
  const gh = { call: async () => ({ check_runs: pages[page++] }) };
  assert.equal((await readHeadChecks(gh, HEAD)).length, 101, 'čte víc stránek');
});

test('plan: konfigurace z výchozí větve (jména, redCheckWatch) a základ musí být defaultBranch — PR s jiným základem je odmítnuto', async () => {
  const p = await plan([], { base: 'release' });
  assert.deepEqual(p.order, []);
  assert.match(p.rejected[0].reason, /základ není main \(release\)/);
});

test('plan: bot PR přegenerované dokumentace (větev z dat projektu regenBranches) kapitán nikdy nebere', async () => {
  const p = await plan([], { regenBranch: 'docs-regen/auto', p: project({ edit: { 'deploy/release-train.json': (t) => { t.regenBranches = ['docs-regen/auto']; } } }) });
  assert.deepEqual(p.order, []);
  assert.match(p.rejected[0].reason, /bot PR přegenerované dokumentace/);
});

test('plan: jen čte GitHub (žádné jiné volání než GET); --batch zapne dávkový režim (výstup batch=true, řádek o velikosti dávky)', async () => {
  const p = await plan([run('PR testy', 'completed', 'success')], { argv: ['--github-output', '--batch'] });
  assert.equal(p.s.calls.filter((c) => c.method !== 'GET').length, 0, 'plán nikdy nepíše');
  assert.match(p.stdout, /Dávka: plovoucí velikost se nepoužije/);
  assert.equal(p.o.batch, 'true');
  assert.deepEqual(p.order, [20]);
});

test('plan: bez --batch zůstává sériový režim (batch=false, žádný řádek o dávce)', async () => {
  const p = await plan([run('PR testy', 'completed', 'success')], { argv: ['--github-output'] });
  assert.equal(p.o.batch, 'false');
  assert.doesNotMatch(p.stdout, /Dávka:/);
});

test('plan: --assume-ready (dry-run nad PR bez štítku) také jen čte; fixture režim nevolá GitHub vůbec', async () => {
  const p = await plan([run('PR testy', 'completed', 'success')], { argv: ['--github-output', '--assume-ready'], extraRoutes: [['GET', /^\/pulls$/, [{ number: 20 }]]] });
  assert.equal(p.s.calls.filter((c) => c.method !== 'GET').length, 0);
});

test('plan: konfigurace výchozí větve nečitelná → plán skončí chybou (fail closed), nic se nezapíše', async () => {
  const p = project();
  const s = scripted([]);
  const j = jobEnv();
  try {
    await assert.rejects(main({ argv: ['--github-output'], env: j.env, deps: { root: p.dir, readRef: async () => { throw new Error('403'); }, makeGh: s.makeGh } }), /403/);
    assert.equal(s.calls.length, 0);
  } finally { j.cleanup(); p.cleanup(); }
});

test('mutace: ignorovat failure (RED_CONCLUSIONS bez failure) → případ (i) padne, kapitán PR vezme', async () => {
  // Port: the mutation is made in-process on the live set (upstream rewrote a copy of the script); the set is restored afterwards.
  assert.ok(RED_CONCLUSIONS.has('failure'), 'fixture: RED_CONCLUSIONS contains failure');
  RED_CONCLUSIONS.delete('failure');
  try {
    const p = await plan([run(AE, 'completed', 'failure')]);
    assert.deepEqual(p.order, [20], 'the mutated plan takes the PR with a failure — test (i) would fail on it');
  } finally { RED_CONCLUSIONS.add('failure'); }
});

// ── T94g3 (#953): tests reported as commit statuses ───────────────────────────────────────────────────────────────────
const GATE = 'brana/check-full';
const STATUSES = new RegExp(`^/commits/${HEAD}/statuses$`);
const status = (context, state) => ({ context, state });
const watching = (watch) => project({ edit: { 'deploy/release-train.json': (t) => { if (watch) t.redCheckWatch = watch; else delete t.redCheckWatch; } } });
const planStatuses = (statuses, { checks = [], watch = [GATE] } = {}) => plan(checks, { p: watching(watch), extraRoutes: [['GET', STATUSES, statuses]] });

test('T94g3: červený stav commitu (failure, error) i běžící (pending) → PR se nebere; zelený → bere; platí nejnovější stav', async () => {
  for (const state of ['failure', 'error']) {
    const p = await planStatuses([status(GATE, state)]);
    assert.deepEqual(p.order, [], `${state}: ${p.stdout}`);
    assert.match(p.deferred[0].reason, /červený check brana\/check-full \(failure\) na hlavě bbbbbbb/);
  }
  const running = await planStatuses([status(GATE, 'pending')]);
  assert.deepEqual(running.order, []);
  assert.match(running.deferred[0].reason, /check brana\/check-full na hlavě bbbbbbb ještě běží/);
  assert.deepEqual((await planStatuses([status(GATE, 'success'), status(GATE, 'failure'), status(GATE, 'pending')])).order, [20], 'repeated and green');
  assert.deepEqual((await planStatuses([status(GATE, 'failure'), status(GATE, 'success')])).order, [], 'repeated and red');
  assert.deepEqual((await planStatuses([status('cizí', 'failure'), status(GATE, 'success')])).order, [20], 'nobody watches the other one');
});

test('T94g3: chyba čtení stavů → PR se v tomto běhu nebere', async () => {
  const p = await planStatuses(() => { throw new Error('HTTP 403'); });
  assert.deepEqual([p.order, p.rejected], [[], []], p.stdout);
  assert.match(p.deferred[0].reason, /nejdou přečíst .* PR se v tomto běhu nebere/);
});

test('T94g3: vlastní stavy Teamwainu nejsou test, ani když by jim redCheckWatch odpovídal', async () => {
  const own = ['b-approval', 'b-reject', 'workflows-approval', 'mobile-release'].map((x) => status(`release-train/${x}`, 'failure'));
  assert.deepEqual((await planStatuses([...own, status(GATE, 'success')], { watch: [GATE, 'release-train/', ''] })).order, [20]);
});

test('T94g3: stejný název jako check run i jako stav → zelený neschová červený, ať je červený kterýkoli', async () => {
  for (const [conclusion, state] of [['success', 'failure'], ['failure', 'success']]) {
    const p = await planStatuses([status(GATE, state)], { checks: [run(GATE, 'completed', conclusion)] });
    assert.deepEqual(p.order, [], `${conclusion} + ${state}`);
    assert.match(p.deferred[0].reason, /červený check brana\/check-full/);
  }
});

test('T94g3: hlídaná kontrola na hlavě není → PR se bere jako dřív a plán to řekne; bez redCheckWatch ani slovo', async () => {
  const p = await planStatuses([status(GATE, 'success')], { watch: [GATE, 'PR testy'] });
  assert.deepEqual(p.order, [20]);
  assert.match(p.stdout, /#20 hlídaná kontrola PR testy tu neběžela$/m);
  assert.doesNotMatch(p.stdout, /check-full tu neběžela/);
  assert.doesNotMatch((await planStatuses([], { watch: null })).stdout, /neběžela/);
});

test('T94g3: bez redCheckWatch žádné čtení stavů navíc a červený stav nic nemění', async () => {
  const p = await planStatuses([status(GATE, 'failure')], { watch: null });
  assert.deepEqual(p.order, [20]);
  assert.equal(p.s.calls.filter((c) => STATUSES.test(c.path)).length, 0);
  const watched = await planStatuses([], {});
  assert.equal(watched.s.calls.filter((c) => STATUSES.test(c.path)).length, 1, 'the fixture does see the call');
});
