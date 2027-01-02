// Dispatch of the deploy window and hotfix (T2c3a) - node --test, NO network: the GitHub client is scripted / fake, a real workflow is never started.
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

test('R1: běžící i čekající běh ve skupině deploy obsazuje frontu; hotové ne; bez duplicit, nejstarší první', () => {
  assert.deepEqual(BUSY_STATUSES, ['queued', 'pending', 'waiting', 'requested', 'in_progress']);
  const runs = [
    { id: 2, status: 'queued', created_at: '2026-10-11T10:05:00Z' },
    { id: 1, status: 'in_progress', created_at: '2026-10-11T10:00:00Z' },
    { id: 1, status: 'in_progress', created_at: '2026-10-11T10:00:00Z' },
    { id: 3, status: 'completed', created_at: '2026-10-11T09:00:00Z' },
  ];
  assert.deepEqual(busyRuns(runs).map((r) => r.id), [1, 2]);
  assert.deepEqual(busyRuns([]), []);
});

test('R1: listBusyRuns se ptá na deploy funkcí i hosting a na každý obsazující stav', async () => {
  const gh = fakeGh({ busy: [{ id: 5, status: 'waiting', created_at: '2026-10-11T10:00:00Z' }] });
  const busy = await listBusyRuns(gh, cfg);
  assert.equal(busy.length, 1);
  for (const wf of [cfg.deploy.workflow, cfg.hosting[0].workflow]) {
    for (const st of BUSY_STATUSES) assert.ok(gh.log.includes(`GET /actions/workflows/${wf}/runs?status=${st}&per_page=20`), `${wf} ${st}`);
  }
  assert.deepEqual(groupWorkflows({ deploy: { workflow: 'd.yml' } }), ['d.yml'], 'a project without hosting has only the deploy workflow');
});

test('context okna: projde validací after (window/source/runUrl/manualOnly), řídicí znaky pryč, dlouhý seznam se zkrátí s počtem zbytku', () => {
  const ctx = windowContext({ window: 'noon', source: 'timer', runUrl: RUN, manual: ['adminFn (admin)', 'x\u0007y'] });
  assert.deepEqual(ctx, { window: 'noon', source: 'timer', runUrl: RUN, manualOnly: ['adminFn (admin)', 'x y'] });
  assert.equal(validateContext(JSON.stringify(ctx), { origin: 'window' }).ok, true);
  const many = windowContext({ window: 'evening', manual: Array.from({ length: 100 }, (_, i) => `fn${i} ${'d'.repeat(190)}`) });
  assert.ok(many.manualOnly.length <= 60);
  assert.match(many.manualOnly.at(-1), /^… a \d+ dalších/);
  assert.ok(JSON.stringify(many).length <= 8000);
  assert.equal(validateContext(JSON.stringify(many), { origin: 'window' }).ok, true);
  // a local run without GITHUB_SERVER_URL: runUrl is left out, not an error
  assert.deepEqual(windowContext({ window: 'noon', runUrl: '' }), { window: 'noon' });
});

test('dispatch okna: vstupy = deployInputs + dry_run + origin=window + context jako JSON řetězec', () => {
  const base = { ...deployInputs({ only: 'a,b', cfg, workflowText: WF }), dry_run: 'true' };
  const inputs = withOrigin(base, { origin: 'window', context: windowContext({ window: 'noon', source: 'manual', runUrl: RUN }), workflowText: WF });
  assert.deepEqual(inputs, { codebase: 'all', only: 'a,b', dry_run: 'true', include_critical: 'true', mode: 'fast', origin: 'window', context: JSON.stringify({ window: 'noon', source: 'manual', runUrl: RUN }) });
  assert.ok(Object.keys(inputs).length <= 10, 'workflow_dispatch má limit 10 vstupů');
});

test('dispatch hotfixu: origin=hotfix + context {reason, runUrl}; bez důvodu / s neplatným contextem = chyba, nic se nedispatchne', () => {
  const inputs = withOrigin({ only: 'a' }, { origin: 'hotfix', context: hotfixContext({ reason: '  produkce je rozbitá  ', runUrl: RUN }), workflowText: WF });
  assert.equal(inputs.origin, 'hotfix');
  assert.deepEqual(JSON.parse(inputs.context), { reason: 'produkce je rozbitá', runUrl: RUN });
  assert.throws(() => withOrigin({}, { origin: 'hotfix', context: hotfixContext({ reason: '' }), workflowText: WF }), /reason/);
  assert.throws(() => withOrigin({}, { origin: 'hotfix', context: { reason: 'x'.repeat(301) }, workflowText: WF }), /reason/);
  assert.throws(() => withOrigin({}, { origin: 'window', context: { evil: '$(id)' }, workflowText: WF }), /neznámé pole/);
});

test('fail closed: deploy workflow bez vstupu origin/context (bez T8-1) → chyba, ne tichá ztráta souhrnu', () => {
  const old = WF.replace(/\n      origin:\n/, '\n      x_origin:\n');
  assert.throws(() => withOrigin({}, { origin: 'window', context: {}, workflowText: old }), /nedeklaruje vstup origin/);
});

test('fireDeploy: fronta obsazená → NEdispatchne (R1)', async () => {
  const gh = fakeGh({ busy: [{ id: 4, status: 'in_progress', html_url: 'https://github.com/o/r/actions/runs/4', created_at: '2026-10-11T10:00:00Z' }] });
  const r = await fire(gh, { only: 'a' });
  assert.equal(r.status, 'busy');
  assert.ok(!gh.log.some((l) => l.includes('/dispatches')), 'nesmí dispatchnout');
  assert.match(busyNote(r.busy), /čeká předchozí nasazení — https:\/\/github\.com\/o\/r\/actions\/runs\/4 \(in_progress\)/);
});

test('fireDeploy: volná fronta → dispatch, běh nalezen, na jeho konec se nečeká (žádný GET /actions/runs/<id>)', async () => {
  let t = Date.parse('2026-10-11T10:00:00Z');
  const gh = fakeGh({ appearAfter: 2, created: () => new Date(t).toISOString() });
  const r = await fire(gh, { only: 'a', origin: 'window' }, { now: () => t, sleepFn: async (ms) => { t += ms; } });
  assert.equal(r.status, 'dispatched');
  assert.equal(r.run.id, 9);
  assert.ok(gh.log.some((l) => l.startsWith(`POST /actions/workflows/${cfg.deploy.workflow}/dispatches`) && l.includes('"origin":"window"') && l.includes(`"ref":"${BRANCH}"`)), 'ref = výchozí větev z kontextu');
  assert.ok(!gh.log.some((l) => /\/actions\/runs\/\d+/.test(l)), 'na stav běhu se neptá — nečeká');
});

test('běh do 5 min nevznikl → not-found (skript pak skončí chybou)', async () => {
  let t = 1_000_000;
  const gh = fakeGh({ appearAfter: Infinity });
  const r = await fire(gh, { only: 'a' }, { now: () => t, sleepFn: async (ms) => { t += ms; } });
  assert.equal(r.status, 'not-found');
  assert.ok(t - 1_000_000 >= 5 * 60_000 && t - 1_000_000 < 7 * 60_000, `hledání trvalo ${(t - 1_000_000) / 60000} min`);
  const run = await findDispatchedRunWithin(fakeGh({ appearAfter: 0, created: () => new Date(2_000_000).toISOString() }), 'd.yml', 2_000_000, { branch: BRANCH, now: () => 2_000_000 });
  assert.equal(run.id, 9);
});

test('T8-3: vstupy okna = prázdné only, fast, include_critical z konfigurace; počet vstupů v limitu (9 deklarovaných + origin/context)', () => {
  const inputs = windowDeployInputs({ cfg, workflowText: WF, dry: true });
  assert.deepEqual(inputs, { codebase: 'all', only: '', dry_run: 'true', include_critical: 'true', mode: 'fast' });
  assert.equal(windowDeployInputs({ cfg, workflowText: WF, dry: false }).dry_run, 'false');
  const full = withOrigin(inputs, { origin: 'window', context: windowContext({ window: 'noon' }), workflowText: WF });
  assert.ok(Object.keys(full).length <= 10, 'workflow_dispatch má limit 10 vstupů');
  // the window never sends `allow_frozen` (manual runs only); #355 the rollback rides in the context, no new input
  const rb = withRollback({ ...full, dry_run: 'false' }, { enabled: true });
  assert.deepEqual(Object.keys(rb), Object.keys(full), '#355: rollback nepřidá vstup, jen pole v context');
  assert.equal(JSON.parse(rb.context).rollback, true);
  assert.throws(() => windowDeployInputs({ cfg: { deploy: { ...cfg.deploy, mode: 'batch' } }, workflowText: WF, dry: false }), /mode=fast/);
});

// ── the CLIs (window-run, hotfix-run) with a scripted GitHub and an injected notify: no network, no real channel ──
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

test('window-run.mjs: dispatch s origin=window + context, odkaz do job summary, exit 0, žádný oznámení ze skriptu', async () => {
  // T8-3: the window does not know the plan — it dispatches with an empty `only`
  const r = await run(windowRun, { env: { ONLY: 'a,b', MANUAL: 'adminFn (admin)', WINDOW: 'noon', SOURCE: 'manual' }, argv: ['--dry-run'] });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 1);
  const { inputs, ref } = r.dispatches[0].body;
  assert.equal(ref, 'main', 'ref = výchozí větev');
  assert.equal(inputs.origin, 'window');
  assert.equal(inputs.dry_run, 'true', 'dry-run okna = deploy dry-run (rozhodnutí 6)');
  assert.equal(inputs.only, '', 'T8-3: plán okna počítá server, okno posílá prázdné only');
  assert.deepEqual(JSON.parse(inputs.context), { window: 'noon', source: 'manual', runUrl: RUN.replace('123', '9') });
  assert.equal(r.notify.sent.length, 0, 'souhrn pošle after, ne okno');
});

test('window-run.mjs: fronta deploy obsazená → nedispatchne, oznámení „čeká předchozí nasazení“, exit 0 (R1)', async () => {
  const busy = [{ id: 55, status: 'in_progress', html_url: 'https://github.com/o/r/actions/runs/55', created_at: '2026-10-11T10:00:00Z' }];
  const r = await run(windowRun, { env: { WINDOW: 'evening' }, routes: wfRoutes({ busy }) });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 0);
  assert.equal(r.notify.sent.length, 1);
  assert.match(r.notify.sent[0].text, /^🟡 Okno 20:00 nespuštěno — ve frontě deploy čeká jiné nasazení → spusťte okno znovu, až doběhne\nhttps:\/\/github\.com\/acme\/demo\/actions\/runs\/9/);
  assert.match(r.notify.sent[0].text, /čeká předchozí nasazení — https:\/\/github\.com\/o\/r\/actions\/runs\/55/);
});

test('T8-3: window-run.mjs dispatchne i bez funkcí k nasazení (neví o nich) — okno se nezasekne na prázdném plánu, žádný oznámení ze skriptu', async () => {
  const r = await run(windowRun, { env: { WINDOW: 'noon', SOURCE: 'timer' } });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 1);
  const i = r.dispatches[0].body.inputs;
  assert.deepEqual([i.only, i.dry_run, i.mode, i.origin], ['', 'false', 'fast', 'window']);
  assert.equal(r.notify.sent.length, 0, 'souhrn a varování plánu pošle after');
});

test('T8-3: window-run.mjs s neslitým PR s otisky nedispatchne a řekne to (deploy workflow by běh stejně odmítl)', async () => {
  const deploy = { recordsBranchPrefix: () => 'deploy-records/' };
  const r = await run(windowRun, { env: { WINDOW: 'noon' }, routes: wfRoutes({ pulls: [{ number: 409, head: { ref: 'deploy-records/38128204049' } }] }), deps: { deploy } });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 0);
  assert.match(r.notify.sent[0].text, /🟡 Okno 12:00 přeskočeno — čeká neslitý PR s otisky #409 → dejte mu štítek ready-to-ship \(kapitán ho sloučí\)/);
});

// INCIDENT T2 (run 38135945493): a manual window (the guard returns window=manual) failed in withOrigin on "window must be noon or evening".
test('T8-3 incident: window-run.mjs s WINDOW=manual (ruční okno) dispatchne s origin=window, context projde validací', async () => {
  const r = await run(windowRun, { env: { WINDOW: 'manual', SOURCE: 'manual' }, argv: ['--dry-run'] });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 1, 'ruční okno musí dispatchnout');
  assert.equal(r.dispatches[0].body.inputs.origin, 'window');
  assert.deepEqual(JSON.parse(r.dispatches[0].body.inputs.context), { window: 'manual', source: 'manual', runUrl: RUN.replace('123', '9') });
  assert.equal(validateContext(r.dispatches[0].body.inputs.context, { origin: 'window' }).ok, true);
});

test('T8-3: všechny kombinace WINDOW × SOURCE × dry-run, které okno dostane z guardu, dispatchnou a projdou validací context', async () => {
  for (const window of ['noon', 'evening', 'manual', '']) {
    for (const source of ['manual', 'timer', 'schedule']) {
      for (const dry of [true, false]) {
        const r = await run(windowRun, { env: { WINDOW: window, SOURCE: source }, argv: dry ? ['--dry-run'] : [] });
        const tag = `WINDOW=${window || '(prázdné)'} SOURCE=${source} dry=${dry}`;
        assert.equal(r.code, 0, tag);
        assert.equal(r.dispatches.length, 1, tag);
        assert.equal(r.dispatches[0].body.inputs.dry_run, String(dry), tag);
        assert.equal(validateContext(r.dispatches[0].body.inputs.context, { origin: 'window' }).ok, true, tag);
      }
    }
  }
});

