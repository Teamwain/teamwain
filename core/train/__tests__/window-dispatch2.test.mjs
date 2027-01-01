// (part 2) // Dispatch of the deploy window and hotfix (T2c3a) - node --test, NO network: the GitHub client is scripted / fake, a real workflow is never started.
// Ported from <upstream> scripts/release/__tests__/{dispatch-deploy,window-run}.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); the default branch comes from the train context (main), the deploy group name from the config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUSY_STATUSES, busyRuns, listBusyRuns, windowContext, hotfixContext, withOrigin, findDispatchedRunWithin, locateDispatchedRun, fireDeploy, busyNote, windowDeployInputs, withRollback, groupWorkflows, matchFallbackRun } from '#core/train/dispatch-deploy.mjs';
import { validateContext } from '#core/train/deploy-context.mjs';
import { declaresInput, deployInputs, findDispatchedRun, dispatchWorkflow, dispatchRunsPath, waitForDispatchedRun, requireBranch } from '#core/train/window-run.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { main as windowRun } from '#core/train/cli/window-run.mjs';
import { main as hotfixRun } from '#core/train/cli/hotfix-run.mjs';
import { project, scripted, jobEnv, quiet } from './cli-helpers.mjs';

const BASE = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy', 'release-train.json'), 'utf8'));
const cfg = { ...BASE, windows: { ...BASE.windows, deploy: ['12:00', '14:00', '20:00'] }, hosting: [{ id: 'web', workflow: 'hosting.yml' }] };
const WF = ['on:', '  workflow_dispatch:', '    inputs:', ...['codebase', 'only', 'dry_run', 'include_critical', 'mode', 'origin', 'allow_frozen', 'context'].map((i) => `      ${i}:`), 'permissions: {}'].join('\n');
const RUN = 'https://github.com/acme/demo/actions/runs/123';
const BRANCH = 'main';

/** Fake GitHub client: runs in the queue by status, dispatch 204, the dispatched run appears after `appearAfter` listings. */
function fakeGh({ busy = [], appearAfter = 0, created = () => new Date().toISOString() } = {}) {
  const log = [];
  let listed = 0;
  return {
    log,
    async call(method, path) {
      log.push(`${method} ${path}`);
      const st = /[?&]status=([a-z_]+)/.exec(path)?.[1];
      if (st) return { workflow_runs: busy.filter((r) => r.status === st) };
      if (path.includes('event=workflow_dispatch')) {
        listed += 1;
        return { workflow_runs: listed > appearAfter ? [{ id: 9, event: 'workflow_dispatch', created_at: created(), html_url: RUN.replace('123', '9') }] : [] };
      }
      throw new Error(`neočekávané volání ${path}`);
    },
    async raw(method, path, body) { log.push(`${method} ${path} ${JSON.stringify(body)}`); return { status: 204 }; },
  };
}
const fire = (gh, inputs, opts = {}) => fireDeploy(gh, cfg, inputs, { defaultBranch: BRANCH, ...opts });

const spyNotify = () => { const sent = []; return { sent, send: async (m) => { sent.push(m); return { sent: true }; }, redact: (t) => t }; };
const fastFire = () => { let t = Date.now(); return { now: () => t, sleepFn: async (ms) => { t += ms; } }; };
const wfRoutes = ({ busy = [], pulls = [], extra = [] } = {}) => [
  ['GET', new RegExp(`^/actions/workflows/(${cfg.deploy.workflow}|hosting\\.yml)/runs$`), (m, b, u) => {
    if (u.searchParams.has('status')) return { workflow_runs: busy.filter((r) => r.status === u.searchParams.get('status')) };
    return { workflow_runs: [{ id: 777, event: 'workflow_dispatch', created_at: new Date().toISOString(), html_url: 'https://github.com/acme/demo/actions/runs/777' }] };
  }],
  ['GET', /^\/pulls$/, pulls],
  ['POST', new RegExp(`^/actions/workflows/${cfg.deploy.workflow}/dispatches$`), { status: 204, data: null }],
  ...extra,
];
async function run(main, { env = {}, argv = [], routes = wfRoutes(), edit, deps = {} } = {}) {
  const p = project({ edit });
  const s = scripted(routes);
  const j = jobEnv(env);
  const notify = deps.notify ?? spyNotify();
  try {
    const { result: code, lines } = await quiet(() => main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, notify, readWorkflow: async () => WF, fireOpts: fastFire(), ...deps } }));
    return { code, lines, s, notify, dispatches: s.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/dispatches')), out: j.outputs() };
  } finally { j.cleanup(); p.cleanup(); }
}

test('hotfix-run.mjs: dispatch s origin=hotfix + context {reason, runUrl}, exit 0; obsazená fronta → nedispatchne, oznámení, exit 0', async () => {
  const ok = await run(hotfixRun, { env: { ONLY: 'fnA', REASON: 'produkce je rozbitá', DRY_RUN: 'true', MODE: 'batch' } });
  assert.equal(ok.code, 0);
  assert.equal(ok.dispatches.length, 1);
  assert.equal(ok.dispatches[0].body.inputs.origin, 'hotfix');
  assert.deepEqual(JSON.parse(ok.dispatches[0].body.inputs.context), { reason: 'produkce je rozbitá', runUrl: RUN.replace('123', '9') });
  const busy = await run(hotfixRun, { env: { ONLY: 'fnA', REASON: 'produkce je rozbitá' }, routes: wfRoutes({ busy: [{ id: 66, status: 'queued', html_url: 'https://github.com/o/r/actions/runs/66' }] }) });
  assert.equal(busy.code, 0);
  assert.equal(busy.dispatches.length, 0);
  assert.match(busy.notify.sent[0].text, /\[DRY-RUN\]\n🟡 Hotfix nespuštěn — ve frontě deploy čeká jiné nasazení → spusťte hotfix znovu, až doběhne/);
  assert.match(busy.notify.sent[0].text, /🔥 HOTFIX \(dry-run\): 1 funkcí\n.*čeká předchozí nasazení/s);
});

test('hotfix-run.mjs: příliš dlouhý důvod (context neprojde) → exit 1 bez jediného volání GitHubu', async () => {
  const r = await run(hotfixRun, { env: { ONLY: 'fnA', REASON: 'x '.repeat(200) } });
  assert.equal(r.code, 1);
  assert.equal(r.dispatches.length, 0);
  assert.equal(r.s.calls.length, 0, 'bez volání GitHubu (kontext se čte přes readRef, workflow přes readWorkflow)');
});

// OKNA-NASAZENI-DEN (#1325): the window w1400 is dispatched, an unknown name stays "I do not dispatch" (fail closed).
test('#1325 withOrigin: okno w1400 projde, w1300 hodí chybu (nic se nedispatchne)', () => {
  const ok = withOrigin({}, { origin: 'window', context: windowContext({ window: 'w1400', source: 'timer', runUrl: RUN }), workflowText: WF, config: cfg });
  assert.equal(JSON.parse(ok.context).window, 'w1400');
  assert.throws(() => withOrigin({}, { origin: 'window', context: windowContext({ window: 'w1300', source: 'timer' }), workflowText: WF, config: cfg }), /Neplatný context/);
  assert.throws(() => withOrigin({}, { origin: 'window', context: windowContext({ window: 'w2130', source: 'timer' }), workflowText: WF, config: cfg }), /Neplatný context/);
  assert.throws(() => withOrigin({}, { origin: 'window', context: windowContext({ window: 'w1400' }), workflowText: WF }), /Neplatný context/, 'port fix: bez configu wHHMM neplatí (fail closed)');
});

test('V27 (#1575): běh vzniklý 8 s po dispatchi mezi 15 dispatch běhy (2. stránka starého výpisu) se najde', async () => {
  const t0 = Date.parse('2026-11-21T07:19:32Z');
  const runs = Array.from({ length: 15 }, (_, i) => ({ id: 100 + i, event: 'workflow_dispatch', created_at: new Date(t0 + 60_000 + (14 - i) * 3_000).toISOString() }));
  runs.push({ id: 777, event: 'workflow_dispatch', created_at: '2026-11-21T07:19:40Z' });
  const gh = { async call(_m, path) {
    const per = Number(/per_page=(\d+)/.exec(path)?.[1] ?? 30);
    const since = /created=%3E%3D([^&]+)/.exec(path)?.[1];
    const lim = since ? Date.parse(decodeURIComponent(since)) : 0;
    return { workflow_runs: runs.filter((r) => Date.parse(r.created_at) >= lim).slice(0, per) };
  } };
  const found = await findDispatchedRunWithin(gh, 'd.yml', t0, { branch: BRANCH, now: () => t0 });
  assert.equal(found.id, 777);
});

test('#1575: nenalezení → log obsahuje počet běhů, t0, nejnovější běh, rozdíl hodin a HTTP stav', async () => {
  const t0 = Date.parse('2026-11-21T07:19:32Z');
  const gh = { async call() { return { workflow_runs: [{ id: 1, event: 'workflow_dispatch', head_branch: BRANCH, created_at: '2026-11-21T07:00:00Z' }] }; } };
  let tick = t0;
  const logs = [];
  const found = await findDispatchedRunWithin(gh, 'd.yml', t0, { branch: BRANCH, findMs: 20_000, pollMs: 10_000, now: () => tick, sleepFn: async (ms) => { tick += ms; }, log: (m) => logs.push(m) });
  assert.equal(found, null);
  const text = logs.join('\n');
  assert.match(text, /runs=1/);
  assert.match(text, /HTTP=200/);
  assert.match(text, /t0=2026-11-21T07:19:32\.000Z/);
  assert.match(text, /created_at=2026-11-21T07:00:00Z event=workflow_dispatch head_branch=main/);
  assert.match(text, /\d+ s/);
});

test('#1575: výjimka z gh.call (403) nekončí hledání, loguje se a HTTP stav jde do diagnostiky; další pokus běh najde', async () => {
  const t0 = Date.parse('2026-11-21T07:19:32Z');
  let n = 0;
  const gh = { async call() { n += 1; if (n === 1) { const e = new Error('forbidden'); e.status = 403; throw e; } return { workflow_runs: [{ id: 9, event: 'workflow_dispatch', created_at: '2026-11-21T07:19:40Z' }] }; } };
  let tick = t0;
  const logs = [];
  const found = await findDispatchedRunWithin(gh, 'd.yml', t0, { branch: BRANCH, now: () => tick, sleepFn: async (ms) => { tick += ms; }, log: (m) => logs.push(m) });
  assert.equal(found.id, 9);
  assert.match(logs.join('\n'), /HTTP 403/);
});

// OKNO-DETEKCE-1 (#1674): the defensive fix — a fallback listing without filters and 🟠 for an unconfirmed run.
const T0 = Date.parse('2026-11-21T07:19:32Z');
const fastOpts = (logs = []) => { let t = T0; return { branch: BRANCH, now: () => t, sleepFn: async (ms) => { t += ms; }, log: (m) => logs.push(m) }; };
const twoPathGh = (filtered, unfiltered) => ({ async call(_m, path) { return { workflow_runs: path.includes('created=') ? filtered : unfiltered }; } });

test('OKNO-DETEKCE-1: skutečná data běhu 44879716586 (výpis s filtry prázdný) → nalezen záložním výpisem', async () => {
  const real = { id: 44879716586, event: 'workflow_dispatch', head_branch: BRANCH, status: 'completed', created_at: '2026-11-21T07:19:36Z' };
  const logs = [];
  const f = await locateDispatchedRun(twoPathGh([], [real]), 'd.yml', T0, fastOpts(logs));
  assert.equal(f.run.id, 44879716586);
  assert.equal(f.via, 'fallback');
  assert.match(logs.join('\n'), /záložním výpisem/);
});

test('OKNO-DETEKCE-1: běh ve frontě (queued) se najde (výpis s filtry)', async () => {
  const q = { id: 5, event: 'workflow_dispatch', head_branch: BRANCH, status: 'queued', created_at: '2026-11-21T07:19:34Z' };
  const f = await locateDispatchedRun(twoPathGh([q], []), 'd.yml', T0, fastOpts());
  assert.equal(f.run.id, 5);
  assert.equal(f.via, 'filters');
});

test('OKNO-DETEKCE-1: žádný běh → not-found (🔴); běh po t0 jen nepotvrzený → unconfirmed (🟠)', async () => {
  const none = await locateDispatchedRun(twoPathGh([], []), 'd.yml', T0, fastOpts());
  assert.deepEqual([none.run, none.unconfirmed], [null, false]);
  const old = await locateDispatchedRun(twoPathGh([], [{ id: 1, event: 'workflow_dispatch', head_branch: BRANCH, created_at: '2026-11-21T07:00:00Z' }]), 'd.yml', T0, fastOpts());
  assert.equal(old.unconfirmed, false);
  const other = { id: 2, event: 'schedule', head_branch: BRANCH, created_at: '2026-11-21T07:19:40Z' };
  const unc = await locateDispatchedRun(twoPathGh([], [other]), 'd.yml', T0, fastOpts());
  assert.deepEqual([unc.run, unc.unconfirmed], [null, true]);
});

test('OKNO-DETEKCE-1: fireDeploy → unconfirmed / not-found, dispatch právě jednou (žádné dvojí nasazení)', async () => {
  const mk = (unfiltered) => {
    const gh = fakeGh({ appearAfter: Infinity });
    const orig = gh.call;
    gh.call = async (m, path) => (path.includes('per_page=30') && !path.includes('status=') ? { workflow_runs: unfiltered } : orig(m, path));
    return gh;
  };
  const after = [{ id: 2, event: 'schedule', head_branch: BRANCH, created_at: new Date(1_000_000 + 30_000).toISOString() }];
  for (const [unf, allow, want] of [[after, true, 'unconfirmed'], [after, false, 'not-found'], [[], true, 'not-found']]) {
    let t = 1_000_000;
    const gh = mk(unf);
    const r = await fire(gh, { only: 'a' }, { now: () => t, sleepFn: async (ms) => { t += ms; }, log: () => {}, allowUnconfirmed: allow });
    assert.equal(r.status, want);
    assert.equal(gh.log.filter((l) => l.startsWith('POST') && l.includes('/dispatches')).length, 1);
  }
});

// ── window-run helpers (ported from window-run.test.mjs) ──
test('skutečný deploy workflow deklaruje vstupy, které okno posílá (jinak by dispatch skončil 422)', () => {
  for (const i of ['codebase', 'only', 'dry_run', 'include_critical', 'mode']) assert.ok(declaresInput(WF, i), i);
  assert.deepEqual(deployInputs({ only: 'a,b', cfg, workflowText: WF }), { codebase: 'all', only: 'a,b', dry_run: 'false', include_critical: 'true', mode: 'fast' });
});

test('`auto` se pošle jen když ho workflow deklaruje; neplatný seznam funkcí = chyba', () => {
  assert.equal(deployInputs({ only: 'a', cfg, workflowText: `${WF}\n      auto:\n` }).auto, 'true');
  assert.throws(() => deployInputs({ only: 'a;rm -rf', cfg, workflowText: WF }), /Neplatný seznam/);
});

test('findDispatchedRun bere nejstarší dispatch po t0, ignoruje jiné eventy a starší běhy', () => {
  const t0 = Date.parse('2026-10-07T10:00:00Z');
  const runs = [
    { id: 3, event: 'workflow_dispatch', created_at: '2026-10-07T10:00:20Z' },
    { id: 2, event: 'workflow_dispatch', created_at: '2026-10-07T10:00:05Z' },
    { id: 1, event: 'workflow_dispatch', created_at: '2026-10-07T09:40:00Z' },
    { id: 9, event: 'push', created_at: '2026-10-07T10:00:06Z' },
  ];
  assert.equal(findDispatchedRun(runs, t0).id, 2);
  assert.equal(findDispatchedRun([], t0), null);
});

test('dispatch: 204 projde, jiný status = chyba', async () => {
  await dispatchWorkflow({ raw: async () => ({ status: 204 }) }, 'x.yml', {}, BRANCH);
  await assert.rejects(dispatchWorkflow({ raw: async () => ({ status: 422, data: { message: 'Unexpected inputs' } }) }, 'x.yml', {}, BRANCH), /HTTP 422/);
});

test('čekání: najde běh, počká na dokončení a vrátí závěr', async () => {
  let t = Date.parse('2026-10-07T10:00:00Z');
  const calls = [];
  const gh = {
    async call(m, path) {
      calls.push(path);
      if (path.includes('/workflows/')) return { workflow_runs: [{ id: 5, event: 'workflow_dispatch', created_at: new Date(t).toISOString(), status: 'in_progress' }] };
      return { id: 5, status: calls.filter((c) => c.startsWith('/actions/runs/')).length >= 2 ? 'completed' : 'in_progress', conclusion: 'success', created_at: new Date(t).toISOString() };
    },
  };
  const r = await waitForDispatchedRun(gh, 'deploy.yml', t, { branch: BRANCH, sleepFn: async () => { t += 30_000; }, now: () => t });
  assert.equal(r.conclusion, 'success');
  assert.equal(r.run.id, 5);
});

test('čekání: běh se nenašel → závěr „nenalezen“; nedokončený do limitu → „timeout“', async () => {
  let t = 1_000_000;
  const none = await waitForDispatchedRun({ call: async () => ({ workflow_runs: [] }) }, 'd.yml', t, { branch: BRANCH, findMs: 60_000, sleepFn: async () => { t += 10_000; }, now: () => t });
  assert.equal(none.conclusion, 'nenalezen');
  t = 2_000_000;
  const gh = { call: async (m, p) => (p.includes('/workflows/') ? { workflow_runs: [{ id: 1, event: 'workflow_dispatch', created_at: new Date(t).toISOString(), status: 'queued' }] } : { id: 1, status: 'in_progress' }) };
  const slow = await waitForDispatchedRun(gh, 'd.yml', t, { branch: BRANCH, waitMs: 100_000, sleepFn: async () => { t += 30_000; }, now: () => t });
  assert.equal(slow.conclusion, 'timeout');
});

// ── port tests (T2c3a): the default branch comes from the context; nothing is dispatched without it ──
test('port: bez platné výchozí větve se nic nedispatchuje (fail closed) a cesta výpisu nese větev z kontextu', async () => {
  for (const bad of [undefined, '', '-x', 'a..b', 'a b', null]) assert.throws(() => requireBranch(bad), /defaultBranch/, String(bad));
  const gh = fakeGh();
  await assert.rejects(fireDeploy(gh, cfg, { only: 'a' }, {}), /defaultBranch/);
  assert.equal(gh.log.length, 0, 'ani výpis fronty, ani dispatch');
  assert.match(dispatchRunsPath('d.yml', 1_000_000, 'release/x'), /branch=release%2Fx&/);
  assert.equal(matchFallbackRun([{ event: 'workflow_dispatch', head_branch: 'master', created_at: new Date(1_000_000).toISOString() }], 1_000_000, 'main').run, null);
});

test('port: window-run s mergeBlocked (konfigurace checkoutu ≠ výchozí větev) → žádný dispatch, žádné čtení fronty, 🟡 zpráva přes notify', async () => {
  const edit = { 'deploy/release-train.json': (t) => { t.deploy.mode = 'batch'; } };
  const p = project({ edit, checkoutToo: false });
  const s = scripted(wfRoutes());
  const j = jobEnv({ WINDOW: 'noon' });
  const notify = spyNotify();
  try {
    const { result: code } = await quiet(() => windowRun({ argv: [], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, notify, readWorkflow: async () => WF, fireOpts: fastFire() } }));
    assert.equal(code, 0);
    assert.equal(s.calls.length, 0, 'nic se nečte ani neposílá');
    assert.match(notify.sent[0].text, /🟡 Okno 12:00 nespuštěno — konfigurace v checkoutu se liší od výchozí větve/);
  } finally { j.cleanup(); p.cleanup(); }
});

test('port: window-run přes adapter deploy-none dispatchuje vždy prázdné only a neptá se na PR s otisky (žádný prefix)', async () => {
  const r = await run(windowRun, { env: { WINDOW: 'noon' }, routes: wfRoutes({ pulls: [{ number: 9, head: { ref: 'deploy-records/1' } }] }), deps: { deploy: undefined } });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 1, 'adapter none nemá otisky, PR s větví deploy-records/ ho nezastaví');
  assert.equal(r.dispatches[0].body.inputs.only, '');
});

// ── rollback: the switch and the brake BEFORE the dispatch (ported from rollback-simulation.test.mjs; the `after` job is T2c3a → T2c3b, the rollback itself is #45) ──
const haltRoutes = (list) => wfRoutes({ extra: [['GET', /^\/issues$/, list]] });
const HALT = [{ number: 41, title: 'x', labels: [{ name: 'release-halt' }] }];
const issueCalls = (r) => r.s.calls.filter((c) => c.path.startsWith('/issues') || c.path.startsWith('/labels'));

test('okno + ROLLBACK_ENABLED=true, žádná brzda → dispatch origin=window, prázdný výběr, context.rollback=true, okno nečeká a nic nezakládá, exit 0', async () => {
  const r = await run(windowRun, { env: { ROLLBACK_ENABLED: 'true', WINDOW: 'noon', SOURCE: 'timer' }, routes: haltRoutes([]) });
  assert.equal(r.code, 0);
  const d = r.dispatches[0];
  assert.equal(JSON.parse(d.body.inputs.context).rollback, true, 'rollback jede v context, ne jako vstup');
  assert.equal('rollback' in d.body.inputs, false);
  assert.equal(d.body.inputs.origin, 'window');
  assert.equal(d.body.inputs.only, '', 'prázdný výběr okna = plán na serveru');
  assert.equal('rollbackDrill' in JSON.parse(d.body.inputs.context), false, 'zkoušku okno nikdy neposílá');
  assert.deepEqual(issueCalls(r).map((c) => c.method), ['GET'], 'okno issue jen čte (brzda), zakládá ho after');
  assert.deepEqual(r.notify.sent, [], 'souhrn pošle after');
});

test('okno + otevřené issue release-halt → brzda: nic se nedispatchuje, oznámení „přeskočeno — po rollbacku čeká issue #41“, exit 0', async () => {
  const r = await run(windowRun, { env: { ROLLBACK_ENABLED: 'true', WINDOW: 'evening' }, routes: haltRoutes(HALT) });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 0);
  assert.equal(r.notify.sent.length, 1);
  assert.match(r.notify.sent[0].text, /🔴 Okno 20:00 přeskočeno — po rollbacku čeká issue #41 \(release-halt\) → nechte opravit příčinu a pak issue zavřete/);
});

for (const value of [undefined, 'false', 'True']) {
  test(`okno, přepínač ${value === undefined ? 'chybí' : `= ${value}`} → žádné čtení issue, žádný vstup rollback (ani při otevřeném issue)`, async () => {
    const r = await run(windowRun, { env: { WINDOW: 'noon', ...(value === undefined ? {} : { ROLLBACK_ENABLED: value }) }, routes: haltRoutes(HALT) });
    assert.equal(r.code, 0);
    assert.equal('rollback' in JSON.parse(r.dispatches[0].body.inputs.context), false);
    assert.deepEqual(issueCalls(r), []);
  });
}

test('okno --dry-run + zapnuto → dry-run dispatch bez vstupu rollback (nic se nenasazuje, není co vracet)', async () => {
  const r = await run(windowRun, { env: { ROLLBACK_ENABLED: 'true', WINDOW: 'noon' }, argv: ['--dry-run'], routes: haltRoutes([]) });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches[0].body.inputs.dry_run, 'true');
  assert.equal('rollback' in JSON.parse(r.dispatches[0].body.inputs.context), false);
});

test('hotfix + zapnuto + ostře → rollback=true; brzdu nekontroluje (je to cesta k opravě); dry-run / vypnuto → bez vstupu', async () => {
  const live = await run(hotfixRun, { env: { ONLY: 'fnA', REASON: 'produkce je rozbitá', DRY_RUN: 'false', ROLLBACK_ENABLED: 'true' }, routes: haltRoutes(HALT) });
  assert.equal(live.code, 0);
  assert.equal(JSON.parse(live.dispatches[0].body.inputs.context).rollback, true);
  assert.deepEqual(issueCalls(live), [], 'brzda release-halt se u hotfixu nečte');
  for (const env of [{ DRY_RUN: 'true', ROLLBACK_ENABLED: 'true' }, { DRY_RUN: 'false' }]) {
    const r = await run(hotfixRun, { env: { ONLY: 'fnA', REASON: 'produkce je rozbitá', ...env } });
    assert.equal('rollback' in JSON.parse(r.dispatches[0].body.inputs.context), false, JSON.stringify(env));
  }
});

// T8-3: the guard returns window=manual for a manual window and the context accepts what the guard returns (contract guard → window-run → after).
test('T8-3: guard vrací pro ruční okno window=manual a ten, co guard vrátí, context přijme (smlouva guard → window-run → after)', async () => {
  const { main: guardMain } = await import('#core/train/cli/window-guard.mjs');
  for (const source of ['manual', '']) {
    const r = await run(guardMain, { env: { KIND: 'deploy', EVENT: 'workflow_dispatch', DRY_RUN: 'true', ENABLED: '', SOURCE: source }, argv: ['--github-output'], routes: [] });
    assert.equal(r.code, 0);
    assert.equal(r.out.go, 'true');
    assert.equal(r.out.window, 'manual');
    assert.equal(validateContext(JSON.stringify(windowContext({ window: r.out.window, source: source || 'manual' })), { origin: 'window' }).ok, true);
  }
});
