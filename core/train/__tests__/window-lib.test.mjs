// Deploy window, part 2 (T2c3a): the guard, the preconditions, the hotfix checks, the rollback gate and alert, the smoke, the generic window plan - node --test, NO network, injected clients / adapters / notify.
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

test('platný cron se zpožděním 40 min → go, bez varování', async () => {
  const r = await guard({ KIND: 'captain', SCHEDULE: '30 11 * * *', RUN_CREATED_AT: '2026-10-09T12:10:00Z' });
  assert.deepEqual([r.out.go, r.out.window, r.out.late], ['true', 'noon', 'false']);
  assert.doesNotMatch(r.text, /::warning::/);
});

test('platný cron pozdě o 2 h → nejde, ::warning:: a zpráva „nespustil se včas“ (oznámení/souhrn běhu)', async () => {
  const r = await guard({ KIND: 'deploy', SCHEDULE: '0 12 * * *', RUN_CREATED_AT: '2026-10-09T14:00:00Z' });
  assert.deepEqual([r.out.go, r.out.late], ['false', 'true']);
  assert.match(r.text, /::warning::deploy:/);
  assert.match(r.notify.sent[0].text, /Okno nasazení se nespustil včas/);
  assert.match(r.summary, /zpoždění GitHubu 120 min/);
});

test('druhý cron páru → tiše přeskočit (notice, žádné varování)', async () => {
  const r = await guard({ KIND: 'captain', SCHEDULE: '30 10 * * *', RUN_CREATED_AT: '2026-10-09T10:30:00Z' });
  assert.deepEqual([r.out.go, r.out.late], ['false', 'false']);
  assert.match(r.text, /::notice::/);
  assert.doesNotMatch(r.text, /::warning::/);
});

test('vypnutý vlak (ENABLED≠true) nevaruje ani u pozdního cronu', async () => {
  const r = await guard({ KIND: 'captain', ENABLED: '', SCHEDULE: '30 11 * * *', RUN_CREATED_AT: '2026-10-09T15:00:00Z' });
  assert.deepEqual([r.out.go, r.out.late], ['false', 'false']);
});

test('workflow_dispatch: okno se nehlídá', async () => {
  const r = await guard({ KIND: 'deploy', EVENT: 'workflow_dispatch', DRY_RUN: 'true' });
  assert.deepEqual([r.out.go, r.out.window], ['true', 'manual']);
});

// MK6-1b BRZDA-VLAK (#583): an open `platform-brake` issue = go:false for the captain and the window, even in a dry-run and without ROLLBACK_ENABLED; fail closed.
const brakeFile = (list) => { const f = join(mkdtempSync(join(tmpdir(), 'brake-')), 'brake.json'); writeFileSync(f, typeof list === 'string' ? list : JSON.stringify(list)); return f; };
const VALID = { captain: { SCHEDULE: '30 11 * * *', RUN_CREATED_AT: '2026-10-09T12:10:00Z' }, deploy: { SCHEDULE: '0 12 * * *', RUN_CREATED_AT: '2026-10-09T12:05:00Z' } };

for (const kind of ['captain', 'deploy']) {
  test(`${kind}: otevřené issue platform-brake → go:false „brzda platformy zatažena (issue #N)“, bez ROLLBACK_ENABLED`, async () => {
    const r = await guard({ KIND: kind, ...VALID[kind], ROLLBACK_ENABLED: '', BRAKE_CHECK: 'ok', BRAKE_ISSUES: brakeFile([{ number: 901 }]) });
    assert.deepEqual([r.out.go, r.out.late], ['false', 'false']);
    assert.match(r.out.reason, /brzda platformy zatažena \(issue #901\)/);
  });

  test(`${kind}: dry-run (workflow_dispatch) s otevřeným platform-brake → go:false`, async () => {
    const r = await guard({ KIND: kind, EVENT: 'workflow_dispatch', DRY_RUN: 'true', ENABLED: '', BRAKE_CHECK: 'ok', BRAKE_ISSUES: brakeFile([{ number: 7 }]) });
    assert.equal(r.out.go, 'false');
    assert.match(r.out.reason, /brzda platformy zatažena \(issue #7\)/);
  });

  test(`${kind}: BRAKE_CHECK=failed nebo nečitelný výpis → go:false (fail closed)`, async () => {
    for (const env of [{ BRAKE_CHECK: 'failed' }, { BRAKE_CHECK: 'ok', BRAKE_ISSUES: brakeFile('{nejson') }, { BRAKE_CHECK: 'ok', BRAKE_ISSUES: '/nonexistent/brake.json' }, { BRAKE_CHECK: 'ok', BRAKE_ISSUES: brakeFile({ number: 1 }) }]) {
      const r = await guard({ KIND: kind, ...VALID[kind], ...env });
      assert.equal(r.out.go, 'false', JSON.stringify(env));
      assert.match(r.out.reason, /brzd[ayu] platformy/);
    }
  });

  test(`${kind}: bez otevřeného platform-brake beze změny (go:true)`, async () => {
    const r = await guard({ KIND: kind, ...VALID[kind], BRAKE_CHECK: 'ok', BRAKE_ISSUES: brakeFile([]) });
    assert.equal(r.out.go, 'true');
    assert.doesNotMatch(r.out.reason, /brzd/);
  });
}

test('port: mimo okna a v noci (quietHours z configu) se okno nasazení nepustí; ranní okno a ruční běh beze změny', async () => {
  const off = await guard({ KIND: 'deploy', SCHEDULE: '0 15 * * *', RUN_CREATED_AT: '2026-10-09T15:00:00Z' });
  assert.deepEqual([off.out.go, off.out.late], ['false', 'false']);
  assert.match(off.out.reason, /mimo okna/);
  const day = await guard({ KIND: 'deploy', SCHEDULE: '0 12 * * *', RUN_CREATED_AT: '2026-10-09T12:05:00Z' }, { edit: NIGHT });
  assert.equal(day.out.go, 'true', 'den: okno projde i s noční konfigurací');
  const night = await guard({ KIND: 'deploy', SCHEDULE: '0 23 * * *', RUN_CREATED_AT: '2026-10-09T23:05:00Z' }, { edit: NIGHT });
  assert.equal(night.out.go, 'false');
  assert.match(night.out.reason, /v nočních hodinách \(quietHours 22:00–06:00\), v noci se nenasazuje/);
  const manual = await guard({ KIND: 'deploy', EVENT: 'workflow_dispatch', SOURCE: 'manual', DRY_RUN: 'false', RUN_CREATED_AT: '2026-10-09T23:05:00Z' }, { edit: NIGHT });
  assert.equal(manual.out.go, 'true', 'ruční běh se v noci nezavírá (jako upstream)');
});

test('port: guard čte okna z dat VÝCHOZÍ VĚTVE a nečitelná data = žádné rozhodnutí (výjimka, bez výstupu go)', async () => {
  await assert.rejects(call(guardMain, { env: { KIND: 'deploy', ENABLED: 'true', EVENT: 'schedule' }, argv: ['--github-output'], deps: { readRef: async () => { throw new Error('nečitelné'); } } }), /nečitelné/);
});

// ── preconditions of a manual deploy (deploy-precheck) ──
test('openRecordsPrs: jen větve deploy-records/*, vzestupně; nesmysly se ignorují', () => {
  const pulls = [{ number: 12, head: { ref: 'deploy-records/99' } }, { number: 3, head: { ref: 'claude/x' } }, { number: 7, head: { ref: 'deploy-records/1' } }, { number: 'x', head: { ref: 'deploy-records/2' } }, null, {}];
  assert.deepEqual(openRecordsPrs(pulls, 'deploy-records/'), [7, 12]);
  assert.deepEqual(openRecordsPrs(undefined, 'deploy-records/'), []);
  assert.deepEqual(openRecordsPrs(pulls, ''), [], 'adaptér bez otisků (none): není na co čekat');
});

test('inRegistry: přesné jméno; neplatné jméno nebo evidence = ne (fail closed)', () => {
  const reg = [{ name: 'fooFn' }, { name: 'bar_2' }];
  assert.equal(inRegistry(reg, 'fooFn'), true);
  assert.equal(inRegistry(reg, 'foo'), false);
  for (const bad of ['', 'foo,bar', 'a b', undefined]) assert.equal(inRegistry(reg, bad), false, String(bad));
  assert.equal(inRegistry({}, 'fooFn'), false);
});

test('evaluatePrecheck: otevřené PR s otisky, chyba čtení i funkce mimo evidenci = nesplněno; jinak ok', async () => {
  const reg = [{ name: 'newFn' }];
  const prefix = 'deploy-records/';
  const none = async () => [];
  assert.deepEqual(await evaluatePrecheck({ listOpenPulls: none, registry: reg, fn: 'newFn', prefix }), { ok: true, reasons: [] });
  assert.deepEqual(await evaluatePrecheck({ listOpenPulls: none, prefix }), { ok: true, reasons: [] }, 'bez --function se evidence nekontroluje');
  const open = await evaluatePrecheck({ listOpenPulls: async () => [{ number: 409, head: { ref: 'deploy-records/1' } }], prefix });
  assert.equal(open.ok, false);
  assert.match(open.reasons[0], /#409/);
  const err = await evaluatePrecheck({ listOpenPulls: async () => { const e = new Error('boom'); e.status = 502; throw e; }, prefix });
  assert.equal(err.ok, false, 'chyba čtení = fail closed');
  assert.match(err.reasons[0], /HTTP 502/);
  const missing = await evaluatePrecheck({ listOpenPulls: none, registry: reg, fn: 'otherFn', prefix });
  assert.equal(missing.ok, false);
  assert.match(missing.reasons[0], /otherFn není v evidenci funkcí/);
  const unreadable = await evaluatePrecheck({ listOpenPulls: none, registry: new Error('neexistuje'), fn: 'newFn', prefix });
  assert.equal(unreadable.ok, false);
});

test('precheckMessage: 🟡 verdikt (zvoní), schválení platí dál, jedna akce na řádek, odkaz naposled', () => {
  const t = precheckMessage({ label: 'nová funkce', reason: 'čeká neslité PR s otisky (#409) → slijte ho; funkce x není v evidenci', runUrl: 'https://github.com/o/r/actions/runs/1' });
  const lines = t.split('\n');
  assert.match(lines[0], /^🟡 nová funkce se nespustilo .*NEspotřebovalo a platí dál/);
  assert.equal(lines.filter((l) => l.startsWith('🟡')).length, 3);
  assert.equal(lines.at(-1), 'https://github.com/o/r/actions/runs/1');
  assert.match(precheckMessage({ reason: '' }), /důvod neznámý/);
  assert.equal(cleanReason('a\nb`*_[x]'), 'a b_x');
});

const unitsAdapter = (names, prefix = 'deploy-records/') => ({ recordsBranchPrefix: () => prefix, inventory: async () => names.map((name) => ({ name, class: 'normal' })) });
const pre = (args, pulls, names = ['newFn', 'bar']) => call(precheckMain, { argv: args, routes: [['GET', /^\/pulls$/, pulls]], deps: { deploy: unitsAdapter(names) } });

test('CLI: simulace (b) — otevřené PR s otisky → reason neprázdný, exit 0 (zastaví další krok)', async () => {
  const r = await pre(['--function', 'newFn'], [{ number: 409, head: { ref: 'deploy-records/77' } }]);
  assert.equal(r.code, 0);
  assert.match(r.out.reason, /^čeká neslité PR s otisky .*#409/);
});

test('CLI: bez PR s otisky a funkce v evidenci → prázdný reason; funkce mimo evidenci → reason', async () => {
  assert.equal((await pre(['--function', 'newFn'], [])).out.reason, '');
  assert.equal((await pre([], [{ number: 1, head: { ref: 'claude/x' } }])).out.reason, '');
  assert.match((await pre(['--function', 'zzNeexistujeFn'], [])).out.reason, /^funkce zzNeexistujeFn není/);
});

test('#1084: deploy-new-fn se seznamem — každé jméno musí být v evidenci, jinak reason s chybějícím jménem', async () => {
  assert.equal((await pre(['--function', 'newFn,bar'], [])).out.reason, '');
  assert.match((await pre(['--function', 'newFn,zzNeexistujeFn'], [])).out.reason, /^funkce zzNeexistujeFn není/);
  const r = await evaluatePrecheck({ listOpenPulls: async () => [], registry: [{ name: 'a' }], fn: 'a,b,c', prefix: '' });
  assert.equal(r.reasons.length, 2);
});

test('port: precheck — nečitelná nebo nesedící konfigurace = reason (schválení se nespotřebuje); --notify jde přes notify adaptér', async () => {
  const bad = await call(precheckMain, { argv: [], deps: { readRef: async () => { throw new Error('nečitelné'); }, deploy: unitsAdapter([]) } });
  assert.equal(bad.code, 0);
  assert.match(bad.out.reason, /^konfigurace výchozí větve není ověřená/);
  const n = await call(precheckMain, { argv: ['--notify'], env: { PRECHECK_LABEL: 'nová funkce', PRECHECK_REASON: 'čeká PR; x', RUN_URL: 'https://github.com/o/r/actions/runs/1' } });
  assert.match(n.notify.sent[0].text, /^🟡 nová funkce se nespustilo/);
});

// ── the hotfix checks ──
const hfAdapter = (problems = () => []) => ({ inventory: async () => [{ name: 'f1', class: 'normal' }, { name: 'novaFn', class: 'normal' }, { name: 'froz', class: 'frozen' }], unitProblems: async ({ names }) => problems(names) });
const hf = (names, adapter = hfAdapter(), reason = 'produkce je rozbitá') => hotfixProblems({ adapter, names, reason, maxFunctions: 10 });

test('hotfix: funkce v seznamu build účtů projde', async () => {
  assert.deepEqual(await hf(['f1']), []);
});

test('hotfix: funkce mimo seznam je odmítnuta s odkazem na deploy-new-fn.yml (nová funkce, build účet compute SA)', async () => {
  const p = await hf(['novaFn'], hfAdapter((names) => names.filter((n) => n === 'novaFn').map((n) => `${n}: hotfix ji nenasadí — new function: build account … function = ${n}`)));
  assert.equal(p.length, 1);
  assert.match(p[0], /novaFn: hotfix ji nenasadí — new function/);
});

test('hotfix: chybějící nebo rozbitý seznam = stop (fail closed)', async () => {
  const stop = await hf(['f1'], hfAdapter(() => ['files.buildMigrated is not configured - build accounts cannot be verified, the hotfix stops (fail closed).']));
  assert.equal(stop.length, 1);
  assert.match(stop[0], /fail closed/);
  const thrown = await hf(['f1'], { ...hfAdapter(), unitProblems: async () => { throw new Error('boom'); } });
  assert.match(thrown[0], /fail closed/, 'a failing adapter check never approves');
  const noInv = await hf(['f1'], { ...hfAdapter(), inventory: async () => { throw new Error('neexistuje'); } });
  assert.match(noInv.join(), /fail closed/);
});

test('hotfix-check: prázdné only, příliš mnoho funkcí, krátký důvod, neznámá funkce → zamítnuto', async () => {
  const deploy = hfAdapter();
  const run = (ONLY, REASON) => call(hotfixCheck, { env: { ONLY, REASON }, deps: { deploy } });
  assert.equal((await run('', 'produkce je rozbitá')).code, 1);
  assert.match((await run(Array.from({ length: 11 }, (_, i) => `f${i}`).join(','), 'produkce je rozbitá')).text, /nejvýš 10/);
  assert.match((await run('f1', 'oprava')).text, /důvod/);
  assert.match((await run('neexistujeFunkce', 'produkce je rozbitá')).text, /není v evidenci/);
});

test('hotfix-check: existující nezamčená funkce a důvod → schváleno; frozen → zamítnuto', async () => {
  const deploy = hfAdapter();
  const ok = await call(hotfixCheck, { argv: ['--github-output'], env: { ONLY: 'f1', REASON: 'produkce je rozbitá' }, deps: { deploy } });
  assert.deepEqual([ok.code, ok.out.only, ok.out.count], [0, 'f1', '1']);
  const frozen = await call(hotfixCheck, { env: { ONLY: 'froz', REASON: 'produkce je rozbitá' }, deps: { deploy } });
  assert.equal(frozen.code, 1);
  assert.match(frozen.text, /frozen/);
});

test('port: hotfix jen podle pravidel upstreamu — duplicity, neplatné jméno, krátký důvod a konfigurace ≠ výchozí větev (hotfix se nespouští)', async () => {
  const p = await hf(['f1', 'f1', 'bad name']);
  assert.match(p.join('\n'), /duplicity/);
  assert.match(p.join('\n'), /bad name: neplatné jméno funkce/);
  const blocked = await call(hotfixCheck, { env: { ONLY: 'f1', REASON: 'produkce je rozbitá' }, deps: { deploy: hfAdapter() }, p: project({ edit: { 'deploy/release-train.json': (t) => { t.deploy.mode = 'batch'; } }, checkoutToo: false }) });
  assert.equal(blocked.code, 1, 'konfigurace v checkoutu ≠ výchozí větev = mergeBlocked: hotfix se nespouští');
  assert.match(blocked.text, /hotfix se nespouští/);
  assert.equal((await call(hotfixCheck, { env: { ONLY: 'f1', REASON: 'produkce je rozbitá' }, deps: { deploy: hfAdapter() } })).code, 0, 'stejná data v checkoutu = bez blokace');
  const ctxBad = await call(hotfixCheck, { env: { ONLY: 'f1', REASON: 'produkce je rozbitá' }, deps: { deploy: deployNone } });
  assert.equal(ctxBad.code, 1, 'adaptér none: žádné jednotky = „není v evidenci“');
});

// ── rollback gate ──

