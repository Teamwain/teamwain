// (part 2) // Deploy window, part 2 (T2c3a): the guard, the preconditions, the hotfix checks, the rollback gate and alert, the smoke, the generic window plan - node --test, NO network, injected clients / adapters / notify.
// Ported from <upstream> scripts/release/__tests__/{window-guard,deploy-precheck,hotfix,rollback-gate,rollback-alert,window-run}.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as guardMain } from '#core/train/cli/window-guard.mjs';
import { main as precheckMain } from '#core/train/cli/deploy-precheck.mjs';
import { main as hotfixCheck } from '#core/train/cli/hotfix-check.mjs';
import { main as gateMain } from '#core/train/cli/rollback-gate.mjs';
import { main as smokeMain } from '#core/train/cli/web-smoke.mjs';
import { main as planMain } from '#core/train/cli/window-plan.mjs';
import { openRecordsPrs, inRegistry, evaluatePrecheck, precheckMessage, cleanReason } from '#core/train/deploy-precheck.mjs';
import { hotfixProblems } from '#core/train/hotfix.mjs';
import { rollbackGate } from '#core/train/rollback-gate.mjs';
import { validateContext } from '#core/train/deploy-context.mjs';
import { rollbackEnabled, alertPayload, rollbackNote, haltIssues, haltNote, findHalt, postAlert, HALT_LABEL } from '#core/train/rollback-alert.mjs';
import { withOrigin, windowDeployInputs, windowContext, withRollback } from '#core/train/dispatch-deploy.mjs';
import { smokeUrls, checkUrl, smokeReport } from '#core/train/web-smoke.mjs';
import { planWindowDeploy, splitByBudget, estimateDeployMinutes } from '#core/train/window-plan.mjs';
import { windowLabel } from '#core/messages/window.mjs';
import { batchParts } from '#core/messages/batch.mjs';
import deployNone from '#adapters/deploy-none/index.mjs';
import { project, scripted, jobEnv, quiet } from './cli-helpers.mjs';

const spyNotify = () => { const sent = []; return { sent, send: async (m) => { sent.push(m); return { sent: true }; }, redact: (t) => t }; };
/** A command with the project of the DEFAULT BRANCH (`edit` mutates its data files), captured console output (log + error), injected notify / adapters. */
async function call(main, { env = {}, argv = [], routes = [], edit, deps = {}, p = project({ edit }) } = {}) {
  const s = scripted(routes);
  const j = jobEnv(env);
  const lines = [];
  const orig = [console.log, console.error];
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  const notify = deps.notify ?? spyNotify();
  try {
    const code = await main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, notify, ...deps } });
    let summary = '';
    try { summary = readFileSync(j.env.GITHUB_STEP_SUMMARY, 'utf8'); } catch { /* none written */ }
    return { code, text: lines.join('\n'), out: j.outputs(), summary, notify, s };
  } finally { [console.log, console.error] = orig; j.cleanup(); p.cleanup(); }
}

// ── the guard (window-guard.mjs as a command) ──
const guard = (env, opts = {}) => call(guardMain, { env: { ENABLED: 'true', EVENT: 'schedule', DRY_RUN: 'false', ...env }, argv: ['--github-output'], ...opts });
const NIGHT = { 'deploy/release-train.json': (t) => { t.quietHours = { from: '22:00', to: '06:00' }; t.windows.deploy = ['12:00', '20:00', '23:00']; } };

const ctxJson = (o) => JSON.stringify(o);
const HOTFIX = { reason: 'zkouška rollbacku (runbook 35)' };
const live = { enabledVar: 'true', dryRun: 'false' };
test('context: pole rollback / rollbackDrill jen boolean; neznámé pole dál chyba', () => {
  assert.equal(validateContext(ctxJson({ window: 'noon', rollback: true }), { origin: 'window' }).ok, true);
  assert.equal(validateContext(ctxJson({ ...HOTFIX, rollback: true, rollbackDrill: true }), { origin: 'hotfix' }).ok, true);
  assert.equal(validateContext(ctxJson({ rollback: 'true' }), { origin: 'window' }).ok, false);
  assert.equal(validateContext(ctxJson({ rollbackDrill: 1 }), { origin: 'window' }).ok, false);
  assert.equal(validateContext(ctxJson({ rollback_drill: true }), { origin: 'window' }).ok, false);
});

test('rollback jen když platí VŠE: context.rollback + ROLLBACK_ENABLED=true + ostrý běh + origin window|hotfix', () => {
  assert.equal(rollbackGate({ ...live, origin: 'window', context: ctxJson({ window: 'noon', rollback: true }) }).rollback, true);
  assert.equal(rollbackGate({ ...live, origin: 'hotfix', only: 'a,b', context: ctxJson({ ...HOTFIX, rollback: true }) }).rollback, true);
  for (const enabledVar of [undefined, '', 'false', 'True', '1']) {
    const r = rollbackGate({ enabledVar, dryRun: 'false', origin: 'window', context: ctxJson({ rollback: true }) });
    assert.equal(r.rollback, false, String(enabledVar));
    assert.match(r.notes.join('\n'), /ROLLBACK_ENABLED není true/);
    assert.deepEqual(r.errors, [], 'deploy se kvůli tomu neblokuje');
  }
  assert.equal(rollbackGate({ ...live, origin: 'window', context: ctxJson({}) }).rollback, false, 'volající rollback nechce');
  assert.equal(rollbackGate({ ...live, dryRun: 'true', origin: 'window', context: ctxJson({ rollback: true }) }).rollback, false, 'dry-run');
  assert.equal(rollbackGate({ ...live, origin: 'manual', context: ctxJson({ rollback: true }) }).rollback, false, 'ruční běh');
  const bad = rollbackGate({ ...live, origin: 'window', context: '{"x":1}' });
  assert.deepEqual([bad.rollback, bad.errors], [false, []]);
});

test('okno s prázdným výběrem (only prázdné) projde gate bez chyby — rollback povolený, ale bez snímku nic nevrací', () => {
  const r = rollbackGate({ ...live, origin: 'window', only: '', context: ctxJson({ window: 'evening', source: 'timer', rollback: true }) });
  assert.deepEqual(r.errors, []);
  assert.equal(r.rollback, true);
  assert.equal(r.drill, false);
});

test('zkouška: jen hotfix + jedna funkce + funkční rollback; jinak chyba (deploy neběží)', () => {
  const ok = rollbackGate({ ...live, origin: 'hotfix', only: 'someFunction', context: ctxJson({ ...HOTFIX, rollback: true, rollbackDrill: true }) });
  assert.deepEqual([ok.rollback, ok.drill, ok.errors], [true, true, []]);
  const cases = [
    [{ ...live, origin: 'hotfix', only: 'a', context: ctxJson({ ...HOTFIX, rollbackDrill: true }) }, /funkční rollback/],
    [{ enabledVar: '', dryRun: 'false', origin: 'hotfix', only: 'a', context: ctxJson({ ...HOTFIX, rollback: true, rollbackDrill: true }) }, /funkční rollback/],
    [{ ...live, origin: 'hotfix', only: 'a,b', context: ctxJson({ ...HOTFIX, rollback: true, rollbackDrill: true }) }, /jednu funkci/],
    [{ ...live, origin: 'window', only: '', context: ctxJson({ rollback: true, rollbackDrill: true }) }, /origin=hotfix/],
    [{ ...live, dryRun: 'true', origin: 'hotfix', only: 'a', context: ctxJson({ ...HOTFIX, rollback: true, rollbackDrill: true }) }, /funkční rollback/],
  ];
  for (const [args, re] of cases) {
    const r = rollbackGate(args);
    assert.match(r.errors.join('\n'), re, JSON.stringify(args));
    assert.deepEqual([r.rollback, r.drill], [false, false]);
  }
});

test('CLI: zapíše rollback/drill do GITHUB_OUTPUT; neplatná zkouška = exit 1', async () => {
  const env = { ROLLBACK_ENABLED: 'true', ORIGIN: 'hotfix', DRY_RUN: 'false', ONLY: 'a', CONTEXT: ctxJson({ ...HOTFIX, rollback: true, rollbackDrill: true }) };
  const r = await call(gateMain, { argv: ['--github-output'], env });
  assert.equal(r.code, 0, r.text);
  assert.deepEqual([r.out.rollback, r.out.drill], ['true', 'true']);
  const bad = await call(gateMain, { env: { ...env, ONLY: 'a,b' } });
  assert.equal(bad.code, 1);
  assert.match(bad.text, /::error::rollbackDrill=true vyžaduje přesně jednu funkci/);
  const off = await call(gateMain, { env: { ...env, ROLLBACK_ENABLED: '', CONTEXT: ctxJson({ ...HOTFIX, rollback: true }) } });
  assert.equal(off.code, 0);
  assert.match(off.text, /rollback=false drill=false/);
});

// ── rollback alert, the brake, labels ──
const WF = ['on:', '  workflow_dispatch:', '    inputs:', ...['codebase', 'only', 'dry_run', 'include_critical', 'mode', 'origin', 'context'].map((i) => `      ${i}:`)].join('\n');
const cfg = JSON.parse(readFileSync(new URL('../../fixtures/project/deploy/release-train.json', import.meta.url), 'utf8'));

test('přepínač: zapnuto jen přesnou hodnotou true; nenastaveno / false / True = vypnuto', () => {
  assert.equal(rollbackEnabled({ ROLLBACK_ENABLED: 'true' }), true);
  for (const v of [undefined, '', 'false', 'True', '1']) assert.equal(rollbackEnabled({ ROLLBACK_ENABLED: v }), false, String(v));
});

test('dispatch (okno / hotfix): context.rollback=true jen při zapnutém přepínači a ostrém běhu; vstupy se nemění', () => {
  const base = withOrigin(windowDeployInputs({ cfg, workflowText: WF, dry: false }), { origin: 'window', context: windowContext({ window: 'noon' }), workflowText: WF });
  assert.equal(withRollback(base, { enabled: false }), base, 'vypnuto = stejný objekt, nic navíc');
  const on = withRollback(base, { enabled: true });
  assert.deepEqual(Object.keys(on), Object.keys(base), 'žádný nový vstup');
  assert.deepEqual(JSON.parse(on.context), { window: 'noon', rollback: true });
  const dry = { ...base, dry_run: 'true' };
  assert.equal(withRollback(dry, { enabled: true }), dry, 'dry-run nic nenasazuje → není co vracet');
  const hotfix = withRollback({ dry_run: 'false', origin: 'hotfix', context: JSON.stringify({ reason: 'oprava X' }) }, { enabled: true });
  assert.deepEqual(JSON.parse(hotfix.context), { reason: 'oprava X', rollback: true });
});

test('payload alertu: žádný rollback = žádné issue; done / failed mají titulek, štítek halt, běh a funkce', () => {
  assert.equal(alertPayload({ outcome: 'none' }), null);
  const done = alertPayload({ outcome: 'done', window: 'noon', runUrl: 'https://x/run/1', only: 'a,b', failedJobs: ['Functions (deploy, all)'], conclusion: 'failure', sha: 'abc123' });
  assert.match(done.title, /ROLLBACK proběhl/);
  assert.deepEqual(done.labels, [HALT_LABEL]);
  for (const part of ['12:00', 'https://x/run/1', 'abc123', '`a,b`', 'Functions (deploy, all)', 'release-halt', '§ 10']) assert.ok(done.body.includes(part), part);
  const failed = alertPayload({ outcome: 'failed', window: 'evening', only: 'a' });
  assert.match(failed.title, /rollback SELHAL/);
  assert.match(failed.body, /20:00/);
  assert.notEqual(done.title, failed.title);
  const hotfix = alertPayload({ outcome: 'done', origin: 'hotfix', reason: 'oprava X', conclusion: 'failure' });
  assert.match(hotfix.body, /^Hotfix \(oprava X\) skončil chybou \(failure\)\./);
  assert.match(alertPayload({ outcome: 'done', docs: 'docs/jina.md' }).body, /docs\/jina\.md § 10/, 'port: odkaz na postup z `names.docs`');
});

test('zpráva do oznámení: done / failed nesou číslo issue, none = nic', () => {
  assert.match(rollbackNote('done', { issueNumber: 7 }), /ROLLBACK.*#7/);
  assert.match(rollbackNote('failed', { issueNumber: 7 }), /SELHAL.*#7/);
  assert.match(rollbackNote('done'), /otisky se nezapsaly/);
  assert.equal(rollbackNote('none'), null);
});

test('brzda: jen otevřená issue se štítkem halt (PR a cizí štítky ne), vezme se nejstarší', async () => {
  const issues = [
    { number: 9, labels: [{ name: HALT_LABEL }] },
    { number: 4, labels: [{ name: HALT_LABEL }] },
    { number: 5, labels: [{ name: 'bug' }] },
    { number: 6, labels: [{ name: HALT_LABEL }], pull_request: {} },
  ];
  assert.deepEqual(haltIssues(issues).map((i) => i.number), [9, 4]);
  const gh = { paginate: async (p) => { assert.match(p, /state=open&labels=release-halt/); return issues; } };
  assert.equal((await findHalt(gh)).number, 4);
  assert.equal(await findHalt({ paginate: async () => [] }), null);
  assert.match(haltNote({ number: 4 }, 'a,b,c'), /#4.*3 funkcí/);
  assert.match(haltNote({ number: 4 }), /#4.*pak okno zase nasazuje/, 'okno od T8-3 seznam funkcí nezná');
});

function fakeGh({ labelExists = true, open = [] } = {}) {
  const calls = [];
  return {
    calls,
    async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path === `/labels/${HALT_LABEL}`) { if (labelExists) return {}; const e = new Error('404'); e.status = 404; throw e; }
      if (method === 'POST' && path === '/labels') return {};
      if (method === 'POST' && path === '/issues') return { number: 42 };
      if (method === 'POST' && /\/issues\/\d+\/comments/.test(path)) return {};
      throw new Error(`nečekané volání ${method} ${path}`);
    },
    async paginate() { return open; },
  };
}

test('postAlert: nové issue se štítkem; chybějící štítek se napřed založí', async () => {
  const gh = fakeGh({ labelExists: false });
  assert.equal(await postAlert(gh, alertPayload({ outcome: 'done', only: 'a' })), 42);
  assert.deepEqual(gh.calls.map((c) => `${c.method} ${c.path}`), [`GET /labels/${HALT_LABEL}`, 'POST /labels', 'POST /issues']);
  assert.deepEqual(gh.calls.at(-1).body.labels, [HALT_LABEL]);
});

test('postAlert: otevřené issue se stejným titulkem = jen komentář (žádná lavina issue)', async () => {
  const p = alertPayload({ outcome: 'done', only: 'a' });
  const gh = fakeGh({ open: [{ number: 11, title: p.title, labels: [{ name: HALT_LABEL }] }] });
  assert.equal(await postAlert(gh, p), 11);
  assert.ok(!gh.calls.some((c) => c.path === '/issues'));
  assert.ok(gh.calls.some((c) => c.path === '/issues/11/comments'));
});

test('#1325 popisky: w1400 → 14:00 (oznámení okna, alert rollbacku, souhrn dávky)', () => {
  assert.deepEqual(['w1400', 'w0800', 'noon', 'evening', 'morning'].map(windowLabel), ['14:00', '08:00', '12:00', '20:00', '07:00']);
  assert.equal(windowLabel('w2460'), 'w2460');
  assert.match(alertPayload({ outcome: 'failed', window: 'w1400', only: 'a', conclusion: 'failure' }).body, /14:00/);
  assert.match(alertPayload({ outcome: 'failed', window: 'noon', only: 'a', conclusion: 'failure' }).body, /12:00/);
  assert.match(batchParts({ window: 'w1600', results: [{ n: 1, status: 'merged' }] }).text, /16:00/);
});

// ── smoke of the hosting (the port has no upstream test: the behaviour as upstream, tested with an injected fetch) ──
const SITE = ['https://example.org/', 'https://example.org/blog/'];
const okRes = (status = 200, url = '') => ({ status, url });

test('port: smoke — adresy z dat release-train (jen https), jinak chyba konfigurace; každá adresa musí vrátit 200', async () => {
  assert.deepEqual(smokeUrls({ hosting: [{ id: 'web', smoke: SITE }] }), SITE);
  assert.throws(() => smokeUrls({ hosting: [] }), /smoke je prázdné/);
  assert.throws(() => smokeUrls({ hosting: [{ id: 'web', smoke: ['http://example.org/'] }] }), /není https URL/);
  assert.throws(() => smokeUrls({ hosting: [{ id: 'web', smoke: SITE }] }, 'admin'), /hosting\[id=admin\]/);
  const seen = [];
  const f = async (url, init) => { seen.push({ url, init }); return okRes(200, url); };
  const r = await checkUrl(SITE[0], { fetchImpl: f, now: () => 1 });
  assert.deepEqual([r.ok, r.status], [true, 200]);
  assert.equal(seen[0].url, 'https://example.org/?_smoke=1', 'cache-buster');
  assert.equal(seen[0].init.method, 'GET');
  assert.ok(seen[0].init.signal, 'timeout signal na každém požadavku');
  assert.match(smokeReport([r]), /^Smoke webu: ✅ 1\/1 = 200/);
});

test('port: smoke — timeout nebo síťová chyba po opakováních = ❌ (nikdy tiché ok); 5xx se opakuje, 404 ne', async () => {
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('timeout'))));
  const keepAlive = setTimeout(() => {}, 5000);                       // AbortSignal.timeout is unref'd: a real socket keeps the loop alive, this fake must too
  const t = await checkUrl(SITE[0], { fetchImpl: hang, timeoutMs: 5, retries: 1, sleep: async () => {} });
  clearTimeout(keepAlive);
  assert.deepEqual([t.ok, t.status], [false, null]);
  assert.match(t.error, /timeout/);
  let n = 0;
  const flaky = async () => okRes(++n < 2 ? 503 : 200);
  assert.equal((await checkUrl(SITE[0], { fetchImpl: flaky, sleep: async () => {} })).ok, true);
  let m = 0;
  const nf = await checkUrl(SITE[0], { fetchImpl: async () => { m += 1; return okRes(404); }, sleep: async () => {} });
  assert.deepEqual([nf.ok, nf.status, m], [false, 404, 1]);
  assert.match(smokeReport([nf]), /^Smoke webu: ❌ 1 z 1 adres ≠ 200/);
});

test('port: smoke CLI — 0 vše 200, 1 aspoň jedna ≠ 200, 2 chyba konfigurace (adresy z výchozí větve)', async () => {
  const edit = { 'deploy/release-train.json': (t) => { t.hosting = [{ id: 'web', workflow: 'h.yml', smoke: SITE }]; } };
  const ok = await call(smokeMain, { edit, deps: { fetchImpl: async (u) => okRes(200, u), smokeOpts: { sleep: async () => {} } } });
  assert.equal(ok.code, 0);
  assert.match(ok.summary, /Smoke webu/);
  const bad = await call(smokeMain, { edit, deps: { fetchImpl: async () => okRes(500), smokeOpts: { sleep: async () => {}, retries: 0 } } });
  assert.equal(bad.code, 1);
  assert.match(bad.text, /::error::Smoke webu/);
  const none = await call(smokeMain, { deps: { fetchImpl: async () => okRes(200) } });
  assert.equal(none.code, 2);
});

// ── the generic window plan, adapter deploy-none, the plan CLI ──
const okPlan = (over = {}) => ({ go: true, only: ['a'], steps: [{ id: 's1', kind: 'normal', names: ['a'], description: 'd' }], manual: [], errors: [], total: 1, deferredNames: [], deferredSteps: 0, stepsAll: 1, ...over });

test('port: window plan — tvar výsledku adaptéru se ověřuje, chyba nebo výjimka = STOP bez kroků (fail closed)', async () => {
  const via = (windowPlan) => planWindowDeploy({ adapter: { windowPlan }, plan: { rows: [] } });
  assert.equal((await via(async () => okPlan())).go, true);
  const withErr = await via(async () => okPlan({ errors: ['x'] }));
  assert.deepEqual([withErr.go, withErr.only], [false, []]);
  const shape = await via(async () => ({ go: 'yes' }));
  assert.equal(shape.go, false);
  assert.match(shape.errors[0], /neplatný tvar/);
  const thrown = await via(async () => { throw new Error('boom'); });
  assert.equal(thrown.go, false);
  assert.match(thrown.errors[0], /boom/);
  assert.equal((await via(async () => okPlan({ only: [], go: true }))).go, false, 'nic vybráno = nejde');
});

test('port: deploy-none → okno „nic k nasazení“ bez kroků a bez chyb; plán CLI nenastaví go', async () => {
  const r = await planWindowDeploy({ adapter: deployNone, plan: { rows: [], toDeploy: [], errors: [] } });
  assert.deepEqual([r.go, r.errors, r.steps, r.manual, r.total], [false, [], [], [], 0]);
  const f = join(mkdtempSync(join(tmpdir(), 'plan-')), 'plan.json');
  writeFileSync(f, JSON.stringify({ rows: [], toDeploy: [], errors: [] }));
  const cli = await call(planMain, { argv: ['--plan', f, '--github-output'], deps: { deploy: deployNone } });
  assert.equal(cli.code, 0);
  assert.match(cli.text, /^Okno: není co nasadit ze serveru/);
  assert.deepEqual([cli.out.go, cli.out.count, cli.out.alert, cli.out.warning], ['false', '0', '', '']);
  assert.equal((await call(planMain, { argv: [], deps: { deploy: deployNone } })).code, 2);
});

test('port: window plan CLI — STOP adaptéru je ❌ ve výstupu, velká vlna dává 🟡 řádek a odložená jména; rozpočet z limits.windowBudgetMin', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'plan-')), 'plan.json');
  writeFileSync(f, '{}');
  let seen;
  const adapter = { ...deployNone, windowPlan: async (a) => { seen = a; return okPlan({ steps: [{ id: 's1', description: 'd1', kind: 'normal', names: ['a'] }], total: 1, deferredNames: ['b', 'c'], deferredSteps: 2, stepsAll: 3 }); } };
  const wave = await call(planMain, { argv: ['--plan', f, '--github-output'], deps: { deploy: adapter } });
  assert.equal(seen.budgetMin, 110, 'limits.windowBudgetMin z dat výchozí větve');
  assert.equal(seen.includeCritical, true);
  assert.match(wave.out.warning, /^🟡 Velká vlna: nasazeno 1 z 3, zbytek 2 kroky/);
  assert.equal(wave.out.deferred, 'b,c');
  assert.match(wave.text, /Odloženo do dalšího okna: 2 funkcí \(b, c\)/);
  const stop = await call(planMain, { argv: ['--plan', f, '--github-output'], deps: { deploy: { ...deployNone, windowPlan: async () => okPlan({ errors: ['frozen se změnou'] }) } } });
  assert.match(stop.text, /^Okno: STOP — předává člověku/);
  assert.match(stop.text, /❌ frozen se změnou/);
  assert.equal(stop.out.alert, 'frozen se změnou');
});

test('port: splitByBudget — critical první, aspoň jeden krok vždy, null / neplatný rozpočet = bez omezení', () => {
  const steps = [{ kind: 'normal', n: 1 }, { kind: 'critical', n: 2 }, { kind: 'normal', n: 3 }, { kind: 'normal', n: 4 }];
  assert.deepEqual(splitByBudget(steps, 0).kept, steps);
  assert.deepEqual(splitByBudget(steps, null).deferred, []);
  const one = splitByBudget(steps, 1);
  assert.deepEqual(one.kept.map((s) => s.n), [2], 'aspoň jeden a critical první');
  const two = splitByBudget(steps, estimateDeployMinutes(2));
  assert.deepEqual(two.kept.map((s) => s.n), [1, 2], 'původní pořadí kroků zůstane');
  assert.equal(two.deferred.length, 2);
});
