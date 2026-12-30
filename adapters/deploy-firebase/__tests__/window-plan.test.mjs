// Window plan of the deploy adapter (T2c3a) - node --test, synthetic plan / map / registry (the shape of `planWindow` and the runtime-account file). Nothing is executed, no network.
// Ported from <upstream> scripts/release/__tests__/window-plan.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); the build-account list is read through the adapter (`files.buildMigrated`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { estimateDeployMinutes, LARGE_DEPLOY_STEPS, splitByBudget } from '#core/train/window-plan.mjs';
import { waveLine } from '#core/train/wave.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import adapter from '../index.mjs';
import { planWindowDeploy } from '../lib/window-plan.mjs';
import { buildAccountReason } from '../lib/server-blocker.mjs';
import { makeProject, CONFIG, PROJECT_ID } from './fixture.mjs';

const OPTS = { projectId: PROJECT_ID, batchSize: 10, criticalBatchSize: 6, eventCanary: null, discoveryTimeout: 300 };
const call = (a) => planWindowDeploy({ opts: OPTS, ...a });
const map = {
  computeSa: 'c@x',
  accounts: {
    'svc-email': { email: 'e@x', deployerActAs: true },
    'svc-admin': { email: 'a@x', deployerActAs: false, wideRights: true },
    'svc-nope': { email: 'n@x', deployerActAs: false },
  },
  waves: { 'email.1': { order: 1 } },
  functions: {
    f1: { current: 'svc-email', target: 'svc-email', wave: 'email.1' },
    f2: { current: 'svc-email', target: 'svc-email', wave: 'email.1' },
    adm: { current: 'svc-admin', target: 'svc-admin', wave: 'email.1', flags: ['wide'] },
    moving: { current: 'compute', target: 'svc-email', wave: 'email.1' },
    noact: { current: 'svc-nope', target: 'svc-nope', wave: 'email.1' },
    crit: { current: 'svc-email', target: 'svc-email', wave: 'email.1' },
    froz: { current: 'compute', target: 'tbd', wave: 'email.1' },
  },
};
const reg = (extra = {}) => ({ functions: ['f1', 'f2', 'adm', 'moving', 'noact', 'crit', 'froz'].map((name) => ({ name, class: name === 'crit' ? 'critical' : name === 'froz' ? 'frozen' : 'normal', trigger: 'callable', codebase: 'default', ...(extra[name] ?? {}) })) });
const row = (name, status = UNIT_STATUS.changed) => ({ name, codebase: 'default', status });
const planOf = (rows) => ({ rows, toDeploy: rows.filter((r) => r.status === UNIT_STATUS.changed).map((r) => r.name), errors: [] });

test('nasadí jen nezamčené funkce účtu s actAs, ostatní jde do „ručně z notebooku“', () => {
  const r = call({ plan: planOf([row('f1'), row('f2'), row('adm'), row('moving'), row('noact'), row('crit')]), map, registry: reg() });
  assert.equal(r.go, true);
  assert.deepEqual([...r.only].sort(), ['crit', 'f1', 'f2']);
  assert.deepEqual(r.manual.map((m) => m.name).sort(), ['adm', 'moving', 'noact']);
  assert.match(r.manual.find((m) => m.name === 'moving').reason, /first move of the runtime account compute -> svc-email/);
});

test('critical se dá vypnout (zůstane nenasazená)', () => {
  const r = call({ plan: planOf([row('f1'), row('crit')]), map, registry: reg(), includeCritical: false });
  assert.deepEqual(r.only, ['f1']);
  assert.deepEqual(r.errors, []);
});

test('frozen se změnou = STOP, nic se nenasadí', () => {
  const r = call({ plan: planOf([row('f1'), row('froz')]), map, registry: reg() });
  assert.equal(r.go, false);
  assert.match(r.errors[0], /froz.*frozen/);
});

test('funkce mimo mapu = STOP', () => {
  const r = call({ plan: planOf([row('ghost')]), map, registry: { functions: [{ name: 'ghost', class: 'normal', trigger: 'callable', codebase: 'default' }] } });
  assert.equal(r.go, false);
  assert.match(r.errors[0], /chybí v mapě/);
});

test('chyba plánu (exit ≠ 0 / errors) = STOP', () => {
  const r = call({ plan: { rows: [], toDeploy: [], errors: ['změna ve frozen: x'], exitCode: 1 }, map, registry: reg() });
  assert.equal(r.go, false);
  assert.equal(r.errors.length, 2);
});

test('plán 0 funkcí → go=false bez chyb; funkce beze změny se ignorují', () => {
  const r = call({ plan: planOf([row('f1', UNIT_STATUS.same)]), map, registry: reg() });
  assert.deepEqual([r.go, r.errors.length, r.total], [false, 0, 0]);
});

test('skupiny jsou po nejvýš 10 funkcích v příkazu a critical po 6', () => {
  const names = Array.from({ length: 23 }, (_, i) => `n${i}`);
  const crit = Array.from({ length: 8 }, (_, i) => `c${i}`);
  const m = { ...map, functions: Object.fromEntries([...names, ...crit].map((n) => [n, { current: 'svc-email', target: 'svc-email', wave: 'email.1' }])) };
  const rg = { functions: [...names.map((name) => ({ name, class: 'normal', trigger: 'callable', codebase: 'default' })), ...crit.map((name) => ({ name, class: 'critical', trigger: 'callable', codebase: 'default' }))] };
  const r = call({ plan: planOf([...names, ...crit].map((n) => row(n))), map: m, registry: rg });
  assert.equal(r.total, 31);
  for (const s of r.steps) assert.ok(s.names.length <= (s.kind === 'critical' ? 6 : 10), `${s.phase}: ${s.names.length}`);
  assert.equal(r.steps.filter((s) => s.kind === 'critical').length, 2);
});

// ── BUILD-SA: the build account of a function (the plan runs without a cloud identity, so a committed list `files.buildMigrated`) ──
test('nová funkce (build účet compute, mimo seznam) dostane cestu deploy-new-fn.yml, ne „notebook“; ostatní se nasadí', () => {
  const r = call({ plan: planOf([row('f1'), row('f2'), row('crit')]), map, registry: reg(), buildMigrated: new Set(['f1', 'crit']) });
  assert.equal(r.go, true);
  assert.deepEqual([...r.only].sort(), ['crit', 'f1']);
  assert.deepEqual(r.manual.map((m) => m.name), ['f2']);
  assert.match(r.manual[0].reason, /new function: the build account.*function = f2/);
  assert.doesNotMatch(r.manual[0].reason, /notebook/);
});

test('všechny funkce mimo seznam → nic se nenasadí (go=false), vše je „ručně“, bez chyby okna', () => {
  const r = call({ plan: planOf([row('f1'), row('f2')]), map, registry: reg(), buildMigrated: new Set(['jina']) });
  assert.deepEqual([r.go, r.total, r.errors.length], [false, 0, 0]);
  assert.deepEqual(r.manual.map((m) => m.name).sort(), ['f1', 'f2']);
});

test('svc-admin a první přesun mají přednost před build účtem (důvod zůstane přesný)', () => {
  const r = call({ plan: planOf([row('adm'), row('moving')]), map, registry: reg(), buildMigrated: new Set() });
  assert.match(r.manual.find((m) => m.name === 'adm').reason, /wide rights/);
  assert.match(r.manual.find((m) => m.name === 'moving').reason, /first move/);
});

test('bez seznamu (null) se kontrola build účtu nepoužije — zpětná kompatibilita volání', () => {
  const r = call({ plan: planOf([row('f1')]), map, registry: reg(), buildMigrated: null });
  assert.deepEqual([...r.only], ['f1']);
});

test('sebetest: bez kontroly by funkce s compute build účtem prošla, s kontrolou ne', () => {
  const plan = planOf([row('f1')]);
  assert.deepEqual([...call({ plan, map, registry: reg() }).only], ['f1']);
  assert.deepEqual([...call({ plan, map, registry: reg(), buildMigrated: new Set() }).only], []);
});

test('loadBuildMigrated: platný seznam, chybějící soubor, rozbitý JSON a prázdný seznam (fail closed)', async () => {
  const run = async (over) => {
    const config = parseProjectConfig(CONFIG);
    const root = makeProject(over);
    return adapter.windowPlan({ plan: { rows: [row('fnCallable')], toDeploy: ['fnCallable'], errors: [] }, ctx: { root, config }, budgetMin: null });
  };
  assert.deepEqual((await run({})).only, ['fnCallable']);                                                         // valid list
  const broken = await run({ 'deploy/build-migrated.json': '{ rozbité' });                                          // broken JSON
  assert.deepEqual([broken.go, broken.only], [false, []]);
  assert.ok(broken.errors.length);
  const empty = await run({ 'deploy/build-migrated.json': { functions: [] } });                                     // empty list
  assert.match(empty.errors.join(), /empty/);
  assert.equal(empty.go, false);
});

test('T-OKNO-1 (VELKA-VLNA-1): odhad doby a práh velkého nasazení zůstávají (lokální nasazení je používá), okno už nevaruje, ale dělí', () => {
  assert.equal(LARGE_DEPLOY_STEPS, 12);
  assert.equal(estimateDeployMinutes(22), 63); // 22 × 2,5 + 8
  assert.equal(estimateDeployMinutes(40), 108);
  assert.equal(waveLine({ done: 40, total: 55 }), '🟡 Velká vlna: nasazeno 40 z 55, zbytek 15 kroků v dalším okně (nic nedělejte)');
});

// ── Port tests (T2c3a): the budget split goes through the adapter result ──
test('port: rozpočet okna rozdělí kroky (critical první), zbytek je odložen do dalšího okna a zůstává v stepsAll', () => {
  const names = Array.from({ length: 40 }, (_, i) => `n${i}`);
  const m = { ...map, functions: Object.fromEntries([...names, 'crit'].map((n) => [n, { current: 'svc-email', target: 'svc-email', wave: 'email.1' }])) };
  const rg = { functions: [...names.map((name) => ({ name, class: 'normal', trigger: 'callable', codebase: 'default' })), { name: 'crit', class: 'critical', trigger: 'callable', codebase: 'default' }] };
  const plan = planOf([...names, 'crit'].map((n) => row(n)));
  const all = call({ plan, map: m, registry: rg, budgetMin: null });
  assert.equal(all.deferredSteps, 0);
  const cut = call({ plan, map: m, registry: rg, budgetMin: 16 });             // 16 min = 3 steps (3 × 2.5 + 8)
  assert.equal(cut.steps.length, 3);
  assert.equal(cut.stepsAll, all.steps.length);
  assert.ok(cut.steps.some((s) => s.kind === 'critical'), 'critical goes first');
  assert.equal(cut.deferredSteps, all.steps.length - 3);
  assert.deepEqual([...cut.only, ...cut.deferredNames].sort(), [...all.only].sort());
  assert.deepEqual(splitByBudget([], 10), { kept: [], deferred: [] });
});

// ── hotfix units (`unitProblems`) and the contract extension (T2c3a) ──
const ctxFor = (over, config = CONFIG) => ({ root: makeProject(over), config: parseProjectConfig(config) });

test('port: unitProblems — funkce mimo seznam build účtů je odmítnuta (jedno pravidlo s oknem), v seznamu projde', async () => {
  const ctx = ctxFor({ 'deploy/build-migrated.json': { functions: ['fnPublic'] } });
  assert.deepEqual(await adapter.unitProblems({ names: ['fnPublic'], ctx }), []);
  const p = await adapter.unitProblems({ names: ['fnCallable'], ctx });
  assert.equal(p.length, 1);
  assert.match(p[0], /fnCallable: hotfix ji nenasadí — new function: the build account/);
  assert.match(p[0], /function = fnCallable/);
});

test('port: unitProblems — chybějící / rozbitý / prázdný seznam build účtů = stop (fail closed); buildAccountCheck=false kontrolu vypne jen výslovně', async () => {
  for (const [label, over] of [['broken', { 'deploy/build-migrated.json': '{ rozbité' }], ['empty', { 'deploy/build-migrated.json': { functions: [] } }]]) {
    const p = await adapter.unitProblems({ names: ['fnPublic'], ctx: ctxFor(over) });
    assert.match(p.join('\n'), /fail closed/, label);
  }
  const noKey = { ...CONFIG, files: { ...CONFIG.files, buildMigrated: undefined } };
  delete noKey.files.buildMigrated;
  assert.match((await adapter.unitProblems({ names: ['fnPublic'], ctx: ctxFor({}, noKey) })).join(), /not configured.*fail closed/);
  const off = { ...noKey, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], buildAccountCheck: false } } };
  assert.deepEqual(await adapter.unitProblems({ names: ['fnPublic'], ctx: ctxFor({}, off) }), []);
  const wp = await adapter.windowPlan({ plan: { rows: [row('fnPublic')], toDeploy: ['fnPublic'], errors: [] }, ctx: ctxFor({}, noKey), budgetMin: null });
  assert.deepEqual([wp.go, wp.only], [false, []], 'okno bez seznamu build účtů se zastaví (jako upstream)');
});

test('port: unitProblems — funkce chybějící v mapě účtů je problém; recordsBranchPrefix je větev PR s otisky', async () => {
  const ctx = ctxFor({ 'deploy/service-accounts.json': { ...JSON.parse(JSON.stringify((await import('./fixture.mjs')).RUNTIME_SA)), functions: {} } });
  assert.match((await adapter.unitProblems({ names: ['fnPublic'], ctx })).join(), /fnPublic: chybí v mapě runtime SA/);
  assert.equal(adapter.recordsBranchPrefix(ctx), 'deploy-records/');
});

test('port: windowPlan adaptéru nikdy nevyhodí: nečitelná data = STOP s chybou; includeCritical=false z configu se předá', async () => {
  const broken = await adapter.windowPlan({ plan: { rows: [], toDeploy: [], errors: [] }, ctx: ctxFor({ 'deploy/registry.json': '{ rozbité' }) });
  assert.deepEqual([broken.go, broken.only], [false, []]);
  assert.ok(broken.errors.length);
  const none = await adapter.windowPlan({ plan: { rows: [], toDeploy: [], errors: [] }, ctx: { root: makeProject(), config: parseProjectConfig({ ...CONFIG, files: {} }) } });
  assert.match(none.errors[0], /fail closed/);
});

test('hotfix a okno sdílí stejné pravidlo (buildAccountReason)', () => {
  const ok = new Set(['f1']);
  assert.equal(buildAccountReason('f1', ok), null);
  assert.match(buildAccountReason('novaFn', ok), /build account is the default compute account|the build account is still the default compute account/);
  assert.equal(buildAccountReason('novaFn', null), null);                                        // null = check off
  const r = call({ plan: planOf([row('novaFn')]), map: { ...map, functions: { ...map.functions, novaFn: map.functions.f1 } }, registry: { functions: [...reg().functions, { name: 'novaFn', class: 'normal', trigger: 'callable', codebase: 'default' }] }, buildMigrated: ok });
  assert.ok(r.manual[0].reason.includes(buildAccountReason('novaFn', ok).slice(0, 30)), 'okno používá tutéž funkci jako hotfix');
});

// Port fix (review PR #74): upstream hotfix-check loads the runtime SA map unconditionally; an unconfigured map stops the hotfix too.
test('port: unitProblems — bez files.runtimeSa = stop (fail closed), ne průchod bez kontroly', async () => {
  const noSa = { ...CONFIG, files: { ...CONFIG.files } };
  delete noSa.files.runtimeSa;
  const p = await adapter.unitProblems({ names: ['fnPublic'], ctx: ctxFor({}, noSa) });
  assert.match(p.join('\n'), /runtimeSa is not configured.*fail closed/);
});
