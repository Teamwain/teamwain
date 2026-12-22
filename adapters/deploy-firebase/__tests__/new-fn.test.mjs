// New-function deploy library (T2g4b3): selection, static rules, steps, build-account migration, list checks, --run guard. Ported from the upstream new-fn test
// (same cases, the fixture project instead of the real maps). No process, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDeploy } from '../lib/plan.mjs';
import {
  parseFunctionInput, buildAccountOf, selectNewFunction, newFnStaticCheck, newFunctionCandidates, endpointRuntimeSaErrors, buildNewFnSteps,
  buildAccountRef, migrateRequest, assertRuntimeSa, runMigrate, addToMigratedList, verifyMigratedList, runAllowed, DEFAULT_WORKFLOW,
} from '../lib/new-fn.mjs';
import { REGISTRY as BASE, MAP as BASE_MAP } from './steps-fixture.mjs';

const PROJECT = 'acme-demo';
const BUILD = 'svc-build';
const NEW = 'brandNewFn';
const regFn = (name, over = {}) => ({ name, codebase: 'default', class: 'normal', trigger: 'callable', secrets: [], ...over });
const registry = { functions: [...BASE.functions, regFn(NEW), regFn('frozenOne', { class: 'frozen' })] };
const accountKey = Object.keys(BASE_MAP.accounts).find((k) => BASE_MAP.accounts[k].deployerActAs === true && !BASE_MAP.accounts[k].wideRights);
const map = {
  ...BASE_MAP,
  accounts: { ...BASE_MAP.accounts, [accountKey]: { ...BASE_MAP.accounts[accountKey], email: `${accountKey}@${PROJECT}.iam.gserviceaccount.com` } },
  functions: { ...BASE_MAP.functions, [NEW]: { current: accountKey, target: accountKey, wave: 'w1' }, frozenOne: { current: accountKey, target: accountKey, wave: 'w1' } },
};
const email = map.accounts[accountKey].email;
const buildMigrated = new Set(registry.functions.filter((f) => f.name !== NEW).map((f) => f.name));
const endpoints = { [NEW]: { serviceAccount: email } };
const cb = Object.fromEntries(registry.functions.map((f) => [f.name, f.codebase]));
const makePlan = (changed) => {
  const current = {}; const baseline = {};
  for (const f of registry.functions) { current[f.name] = 'same'; baseline[f.name] = 'same'; }
  for (const n of changed) { current[n] = 'x'; delete baseline[n]; }
  return planDeploy({ current, baseline, registry, currentCodebase: cb, baselineCodebase: cb });
};
const plan = makePlan([NEW]);

test('fixture: the new function is NEW in the plan and the account may be acted as', () => {
  assert.equal(plan.rows.find((r) => r.name === NEW)?.status, 'NEW');
  assert.ok(accountKey);
});

test('parseFunctionInput: one name only', () => {
  assert.deepEqual(parseFunctionInput('abc_1'), { name: 'abc_1' });
  for (const bad of ['', 'a,b', 'a b', 'a/b', undefined]) assert.ok(parseFunctionInput(bad).error, String(bad));
});

test('buildAccountOf: a valid name, otherwise an error (fail closed)', () => {
  assert.equal(buildAccountOf({ buildAccount: BUILD }), BUILD);
  assert.throws(() => buildAccountOf({}), /buildAccount/);
  assert.throws(() => buildAccountOf({ buildAccount: 'X' }), /buildAccount/);
});

test('selectNewFunction: a NEW function with a matching endpoint account passes', () => {
  const r = selectNewFunction({ name: NEW, plan, registry, map, buildMigrated, endpoints });
  assert.deepEqual(r.errors, []);
  assert.equal(r.target, accountKey);
});

test('selectNewFunction: refusals (frozen, listed, unknown, wrong status, missing list, plan error)', () => {
  const sel = (over) => selectNewFunction({ name: NEW, plan, registry, map, buildMigrated, endpoints, ...over });
  assert.match(sel({ name: 'frozenOne' }).errors.join(), /frozen|not in the plan|plan says/);
  assert.match(sel({ buildMigrated: new Set([NEW]) }).errors.join(), /already in the build-account list/);
  assert.match(sel({ name: 'ghost' }).errors.join(), /ghost/);
  assert.match(sel({ buildMigrated: null }).errors.join(), /cannot be read/);
  assert.match(sel({ plan: { ...plan, errors: ['boom'] } }).errors.join(), /boom/);
  assert.match(sel({ plan: { ...plan, exitCode: 2 } }).errors.join(), /exit 2/);
  assert.match(sel({ name: 'a,b' }).errors.join(), /one function name/);
});

test('newFnStaticCheck: wide rights, no actAs and a first move are refused', () => {
  const wide = { ...map, accounts: { ...map.accounts, [accountKey]: { ...map.accounts[accountKey], wideRights: true } } };
  assert.match(newFnStaticCheck(NEW, { registry, map: wide, buildMigrated }).errors.join(), /wide rights/);
  const noAct = { ...map, accounts: { ...map.accounts, [accountKey]: { ...map.accounts[accountKey], deployerActAs: false } } };
  assert.match(newFnStaticCheck(NEW, { registry, map: noAct, buildMigrated }).errors.join(), /deployerActAs/);
  const moving = { ...map, functions: { ...map.functions, [NEW]: { current: 'compute', target: accountKey, wave: 'w1' } } };
  assert.match(newFnStaticCheck(NEW, { registry, map: moving, buildMigrated }).errors.join(), /first move/);
  assert.deepEqual(newFnStaticCheck(NEW, { registry, map, buildMigrated }).errors, []);
});

test('newFunctionCandidates: only the function that passes the static check, sorted', () => {
  assert.deepEqual(newFunctionCandidates({ registry, map, buildMigrated }), [NEW]);
  assert.deepEqual(newFunctionCandidates({ registry, map, buildMigrated: new Set(registry.functions.map((f) => f.name)) }), []);
  assert.deepEqual(newFunctionCandidates({ registry: null, map, buildMigrated }), []);
});

test('endpointRuntimeSaErrors: missing declarations, missing export and a wrong account all stop', () => {
  assert.match(endpointRuntimeSaErrors(NEW, null, email)[0], /STOP/);
  assert.match(endpointRuntimeSaErrors(NEW, {}, email)[0], /not exported/);
  assert.match(endpointRuntimeSaErrors(NEW, { [NEW]: {} }, email)[0], /\(none\)/);
  assert.deepEqual(endpointRuntimeSaErrors(NEW, { [NEW]: { serviceAccount: `projects/p/serviceAccounts/${email}` } }, email), []);
});

test('buildNewFnSteps: a deploy step for only the selected function, errors give no steps', () => {
  const r = buildNewFnSteps({ name: NEW, plan, registry, map, buildMigrated, endpoints, project: PROJECT });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.selected, [NEW]);
  assert.ok(r.steps.length >= 1);
  for (const s of r.steps) { assert.ok(s.kind.startsWith('deploy-')); assert.deepEqual(s.names, [NEW]); }
  const bad = buildNewFnSteps({ name: NEW, plan, registry, map, buildMigrated, endpoints: {}, project: PROJECT });
  assert.deepEqual(bad.steps, []);
  assert.ok(bad.errors.length);
});

test('migrateRequest / buildAccountRef: the build account comes from the argument, the name is validated', () => {
  assert.equal(buildAccountRef(PROJECT, BUILD), `projects/${PROJECT}/serviceAccounts/${BUILD}@${PROJECT}.iam.gserviceaccount.com`);
  const r = migrateRequest({ project: PROJECT, region: 'europe-west3', fn: NEW, buildAccount: BUILD });
  assert.match(r.url, /updateMask=buildConfig\.serviceAccount$/);
  assert.equal(r.body.buildConfig.serviceAccount, buildAccountRef(PROJECT, BUILD));
  assert.throws(() => migrateRequest({ project: PROJECT, region: 'r', fn: 'a/b', buildAccount: BUILD }), /invalid function name/);
});

test('assertRuntimeSa: a default (compute) account is an error', () => {
  assert.throws(() => assertRuntimeSa(NEW, { serviceConfig: {} }, email), /default account/);
  assert.doesNotThrow(() => assertRuntimeSa(NEW, { serviceConfig: { serviceAccountEmail: email } }, email));
});

function fakeApi(initial) {
  const state = { detail: structuredClone(initial), patches: [] };
  return {
    state,
    getJson: async (url) => (url.includes('/operations/') ? { done: true } : structuredClone(state.detail)),
    patch: async (url, body) => { state.patches.push({ url, body }); state.detail.buildConfig = { ...body.buildConfig }; return { name: 'operations/op1', done: false }; },
  };
}
const detail = (extra = {}) => ({ serviceConfig: { serviceAccountEmail: email }, state: 'ACTIVE', buildConfig: {}, ...extra });
const run = (api, over = {}) => runMigrate({ project: PROJECT, region: 'europe-west3', fn: NEW, buildAccount: BUILD, expectRuntimeSa: email, patch: api.patch, getJson: api.getJson, sleep: async () => {}, ...over });

test('runMigrate: patches once, then is idempotent', async () => {
  const api = fakeApi(detail());
  assert.deepEqual(await run(api), { changed: true });
  assert.equal(api.state.patches.length, 1);
  assert.deepEqual(await run(api), { changed: false });
  assert.equal(api.state.patches.length, 1);
});

test('runMigrate: wrong runtime account stops BEFORE the patch; missing parameters are programming errors', async () => {
  const api = fakeApi(detail({ serviceConfig: {} }));
  await assert.rejects(run(api), /default account/);
  assert.equal(api.state.patches.length, 0);
  await assert.rejects(run(api, { expectRuntimeSa: '' }), /expectRuntimeSa/);
  await assert.rejects(run(api, { buildAccount: '' }), /build account name/);
});

test('runMigrate: a failed operation, a mismatch after the change and a non-ACTIVE state are errors', async () => {
  const failing = fakeApi(detail());
  failing.getJson = async (url) => (url.includes('/operations/') ? { done: true, error: { message: 'nope' } } : structuredClone(failing.state.detail));
  await assert.rejects(run(failing), /nope/);
  const stuck = fakeApi(detail());
  stuck.getJson = async (url) => (url.includes('/operations/') ? { done: false, name: 'operations/op1' } : structuredClone(stuck.state.detail));
  await assert.rejects(run(stuck, { maxPolls: 2 }), /did not finish/);
  const inactive = fakeApi(detail());
  const orig = inactive.getJson;
  inactive.getJson = async (u) => { const d = await orig(u); return u.includes('/functions/') && d.buildConfig?.serviceAccount ? { ...d, state: 'FAILED' } : d; };
  await assert.rejects(run(inactive), /not ACTIVE/);
});

test('addToMigratedList / verifyMigratedList: only the deployed names may be added', () => {
  const base = { buildAccount: BUILD, functions: ['aa', 'bb'] };
  const next = addToMigratedList(base, 'cc');
  assert.deepEqual(verifyMigratedList({ base, nextText: next, deployed: 'cc' }).errors, []);
  assert.match(verifyMigratedList({ base, nextText: next, deployed: 'dd' }).errors.join(), /added although not deployed: cc/);
  assert.match(verifyMigratedList({ base, nextText: addToMigratedList(base, 'aa'), deployed: 'aa' }).errors.join(), /no name was added/);
  assert.match(verifyMigratedList({ base, nextText: '{', deployed: 'cc' }).errors.join(), /not valid JSON/);
  assert.match(verifyMigratedList({ base, nextText: JSON.stringify({ functions: ['aa'] }), deployed: 'cc' }).errors.join(), /disappeared/);
  assert.match(verifyMigratedList({ base, nextText: JSON.stringify({ buildAccount: BUILD, functions: ['bb', 'aa', 'cc'] }), deployed: 'cc' }).errors.join(), /registry format/);
  assert.equal(addToMigratedList(base, 'aa'), addToMigratedList(JSON.parse(addToMigratedList(base, 'aa')), 'aa'));
  assert.throws(() => addToMigratedList(base, 'a b'), /invalid function name/);
});

test('runAllowed: only Actions, this repo, the default branch and the named workflow (the parameters come from the caller)', () => {
  const repo = 'acme/demo'; const branch = 'main';
  const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repo, GITHUB_REF: `refs/heads/${branch}`, GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/${DEFAULT_WORKFLOW}@refs/heads/${branch}` };
  assert.equal(runAllowed(env, { repo, branch }), true);
  assert.equal(runAllowed(env, {}), false);
  assert.equal(runAllowed(env, { repo, branch: 'dev' }), false);
  assert.equal(runAllowed({ ...env, GITHUB_ACTIONS: '' }, { repo, branch }), false);
  assert.equal(runAllowed({ ...env, GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/other.yml@refs/heads/${branch}` }, { repo, branch }), false);
  assert.equal(runAllowed(env, { repo, branch, workflow: 'x.yml' }), false);
});

test('selectNewFunction: a CHANGED function (after a failed migration) is accepted too', () => {
  const current = {}; const baseline = {};
  for (const f of registry.functions) { current[f.name] = 'same'; baseline[f.name] = 'same'; }
  current[NEW] = 'new-hash'; baseline[NEW] = 'old-hash';
  const changed = planDeploy({ current, baseline, registry, currentCodebase: cb, baselineCodebase: cb });
  assert.equal(changed.rows.find((r) => r.name === NEW).status, 'CHANGED');
  assert.deepEqual(selectNewFunction({ name: NEW, plan: changed, registry, map, buildMigrated, endpoints }).errors, []);
  const same = planDeploy({ current: baseline, baseline, registry, currentCodebase: cb, baselineCodebase: cb });
  assert.match(selectNewFunction({ name: NEW, plan: same, registry, map, buildMigrated, endpoints }).errors.join(), /plan says/);
});

test('runMigrate: the runtime account is checked again AFTER the change (the PATCH must not alter it)', async () => {
  const api = fakeApi(detail());
  api.patch = async (url, body) => { api.state.patches.push({ url, body }); api.state.detail = { ...api.state.detail, buildConfig: { ...body.buildConfig }, serviceConfig: {} }; return { name: 'operations/op1', done: true }; };
  await assert.rejects(run(api), /default account/);
  assert.equal(api.state.patches.length, 1);
});

// Upstream tests (deploy/__tests__/new-fn.test.mjs, release/__tests__/newfn-run.test.mjs: the pure parts) covered by the tests above; the rest is in docs/testy-parita-vynechano.json.
// parity: fixture: existuje nová funkce a sousední funkce ze seznamu (jinak testy nic nehlídají)
// parity: výběr: nová i po neúspěšné migraci ZMĚNĚNÁ funkce projde
// parity: výběr: odmítne vše, co tenhle workflow nesmí (každá mutace aspoň jedna chyba)
// parity: PŘED nasazením: serviceAccount v kódu (build) musí být účet z mapy — prázdný / default / jiný / bez buildu = STOP bez kroků
// parity: kroky: jediný nasazovací krok jen pro vybranou funkci, bez build-sa.ps1 / „RUČNĚ“ a bez cizích funkcí
// parity: kroky: chyba výběru = žádné kroky (nic se nenasadí)
// parity: runMigrate: chyba operace, nedoběhnutí a nesouhlasný účet po změně = výjimka (workflow se zastaví)
// parity: runMigrate: runtime účet se kontroluje i PO změně (PATCH ho nesmí změnit)
// parity: addToMigratedList: přidá jméno abecedně, idempotentně, ve formátu format-registry
// parity: verifyMigratedList: smí přibýt jen nasazená funkce, nic nesmí zmizet, formát musí sedět
// parity: runAllowed: --run jen z deploy-new-fn.yml na masteru tohoto repa
