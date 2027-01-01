// Runtime service-account map - node --test. Ported from the upstream test: the invariants run over the sample project's map
// (the upstream numbers - 31 frozen, 27 wide-rights functions... - are data of that product and stay upstream).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { checkRuntimeSa, autoDeployAccounts, summarizeMap, WIDE_CAPS } from '../lib/runtime-sa.mjs';
import { computeFingerprints, hashesOnly } from '../lib/fingerprint.mjs';
import { makeProject, REGISTRY, RUNTIME_SA, PROJECT_ID, PREFIX, emailOf } from './fixture.mjs';
import { writeFileSync } from 'node:fs';

const check = (map, registry = REGISTRY) => checkRuntimeSa({ map, registry, projectId: PROJECT_ID, accountPrefix: PREFIX });
const clone = () => structuredClone(RUNTIME_SA);
const ADMIN = `${PREFIX}admin`;
const withAdmin = () => {
  const map = clone();
  map.accounts[ADMIN] = { email: emailOf(ADMIN), status: 'exists', deployerActAs: false, wideRights: true, needs: [...WIDE_CAPS], codeConst: { file: 'backend/src/sa.ts', name: 'ADMIN_SA' } };
  delete map.waves['web.2'];
  map.waves['admin.1'] = { order: 3, state: 'planned', kind: 'group', manual: true };
  map.functions.fnCallable = { current: 'compute', target: ADMIN, wave: 'admin.1', flags: ['wide'] };
  return map;
};

test('skutečná mapa pokrývá právě funkce z evidence a prochází strukturální kontrolou', () => {
  assert.deepEqual(check(RUNTIME_SA), []);
  assert.equal(Object.keys(RUNTIME_SA.functions).length, REGISTRY.functions.length);
});

test('nová funkce bez přiřazení v mapě = chyba (fail)', () => {
  const reg = { functions: [...REGISTRY.functions, { name: 'novaFunkce', class: 'normal' }] };
  const errors = check(RUNTIME_SA, reg);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].fn, 'novaFunkce');
  assert.match(errors[0].msg, /missing from the runtime SA map/);
});

test('nezamčené funkce pod svým cílovým účtem, zamčené zůstávají na compute SA', () => {
  const frozen = new Set(REGISTRY.functions.filter((f) => f.class === 'frozen').map((f) => f.name));
  for (const [n, e] of Object.entries(RUNTIME_SA.functions)) {
    if (frozen.has(n)) assert.equal(e.current, 'compute', n);
    else assert.equal(e.current, e.target, n);
  }
  const moved = Object.values(RUNTIME_SA.functions).filter((e) => e.current !== 'compute').length;
  assert.equal(moved, REGISTRY.functions.length - frozen.size);
});

test('compute ani appspot účet nikdy není runtime účtem skupiny; deployer má actAs jen na účtech, které se nasazují automaticky', () => {
  for (const [key, a] of Object.entries(RUNTIME_SA.accounts)) {
    assert.notEqual(a.email, RUNTIME_SA.computeSa, key);
    assert.doesNotMatch(a.email, /appspot|developer\.gserviceaccount/, key);
  }
  assert.deepEqual(autoDeployAccounts(RUNTIME_SA), [emailOf(`${PREFIX}web`)]);
  const bad = clone();
  bad.accounts[`${PREFIX}web`].email = RUNTIME_SA.computeSa;
  assert.ok(check(bad).some((e) => /compute or appspot/.test(e.msg)));
  assert.deepEqual(autoDeployAccounts(withAdmin()), [emailOf(`${PREFIX}web`)], 'the reserved wide-rights account is never auto-deployed');
});

test('každá vlna: jeden cílový účet, nemíchá critical s normal, vlna 1 skupiny má jednu funkci (kanárek)', () => {
  const byWave = new Map();
  for (const [n, e] of Object.entries(RUNTIME_SA.functions)) (byWave.get(e.wave) ?? byWave.set(e.wave, []).get(e.wave)).push(n);
  for (const [id, names] of byWave) {
    if (id === 'frozen') continue;
    assert.equal(new Set(names.map((n) => RUNTIME_SA.functions[n].target)).size, 1, `wave ${id} mixes accounts`);
    if (id.endsWith('.1')) assert.equal(names.length, 1, `wave ${id} should be a canary (1 function)`);
  }
  const mixed = clone();
  mixed.functions.fnCallable.wave = 'web.1';
  assert.ok(check(mixed).some((e) => /empty wave/.test(e.msg)), 'web.2 is now empty');
  const critical = { functions: REGISTRY.functions.map((f) => (f.name === 'fnPublic' ? { ...f, class: 'critical', classReason: 'x' } : f)) };
  assert.ok(check(RUNTIME_SA, critical).some((e) => /critical function in wave/.test(e.msg)));
});

test('zamčené funkce: jen vlna frozen, current compute, target tbd', () => {
  for (const f of REGISTRY.functions.filter((x) => x.class === 'frozen')) {
    assert.deepEqual([RUNTIME_SA.functions[f.name].current, RUNTIME_SA.functions[f.name].target, RUNTIME_SA.functions[f.name].wave], ['compute', 'tbd', 'frozen'], f.name);
  }
  const bad = clone();
  bad.functions.fnFrozen.current = `${PREFIX}web`;
  assert.ok(check(bad).some((e) => e.fn === 'fnFrozen' && /frozen function must not run under its own account/.test(e.msg)));
});

test('mapa leží mimo vstupy otisku — její změna nepřenasadí žádnou funkci', () => {
  const root = makeProject();
  const fps = () => hashesOnly(computeFingerprints({ repoRoot: root, functionsDir: join(root, 'backend'), endpoints: { fnPublic: {}, fnCallable: {}, fnFrozen: {} } }));
  const before = fps();
  writeFileSync(join(root, 'deploy/service-accounts.json'), JSON.stringify({ ...RUNTIME_SA, waves: { ...RUNTIME_SA.waves, extra: { order: 99, state: 'planned' } } }));
  assert.deepEqual(fps(), before);
});

test('široká práva: jen účet s wideRights a jen funkce s příznakem wide, ve vlně manual', () => {
  assert.deepEqual(check(withAdmin()), []);
  const noFlag = withAdmin();
  noFlag.functions.fnCallable.flags = [];
  assert.ok(check(noFlag).some((e) => /without the wide flag/.test(e.msg)));
  const auto = withAdmin();
  auto.waves['admin.1'].manual = false;
  assert.ok(check(auto).some((e) => /not manual/.test(e.msg)));
  const leaked = clone();
  leaked.accounts[`${PREFIX}web`].needs = ['authAdmin'];
  assert.ok(check(leaked).some((e) => e.fn === `${PREFIX}web` && /wide rights/.test(e.msg)));
  const sum = summarizeMap({ map: withAdmin(), registry: REGISTRY });
  assert.equal(sum[ADMIN].wide, 1);
});

test('účet s právem do cizího projektu s deployerActAs nebo bez iamScript = chyba kontroly', () => {
  const bad = clone();
  bad.accounts[`${PREFIX}web`].needs = ['appRemoteConfig'];
  assert.ok(check(bad).some((e) => e.fn === `${PREFIX}web` && /right on another project/.test(e.msg)));
  const ok = clone();
  Object.assign(ok.accounts[`${PREFIX}web`], { needs: ['appRemoteConfig'], deployerActAs: false, iamScript: 'iam/app.sh' });
  assert.ok(!check(ok).some((e) => /right on another project/.test(e.msg)));
});

test('nic se nenasazuje pod compute — compute není účet mapy a deployer na něj actAs nemá', () => {
  assert.ok(!Object.values(RUNTIME_SA.accounts).some((a) => a.email === RUNTIME_SA.computeSa));
  assert.ok(!autoDeployAccounts(RUNTIME_SA).includes(RUNTIME_SA.computeSa));
});

test('jména účtů a e-maily se řídí options (prefix a projekt), ne konstantou', () => {
  assert.ok(check(RUNTIME_SA).length === 0);
  const wrongPrefix = checkRuntimeSa({ map: RUNTIME_SA, registry: REGISTRY, projectId: PROJECT_ID, accountPrefix: 'zz-' });
  assert.ok(wrongPrefix.some((e) => /must start with 'zz-'/.test(e.msg)));
  const wrongProject = checkRuntimeSa({ map: RUNTIME_SA, registry: REGISTRY, projectId: 'other-proj', accountPrefix: PREFIX });
  assert.ok(wrongProject.some((e) => /email/.test(e.msg)));
});

test('codeConst: soubor s konstantou účtu musí obsahovat přesný řádek, jinak chyba', () => {
  const good = { 'backend/src/sa.ts': `export const WEB_SA = '${emailOf(`${PREFIX}web`)}';\n` };
  assert.deepEqual(checkRuntimeSa({ map: RUNTIME_SA, registry: REGISTRY, projectId: PROJECT_ID, accountPrefix: PREFIX, constText: good }), []);
  const bad = checkRuntimeSa({ map: RUNTIME_SA, registry: REGISTRY, projectId: PROJECT_ID, accountPrefix: PREFIX, constText: { 'backend/src/sa.ts': 'export const WEB_SA = "x";' } });
  assert.ok(bad.some((e) => /does not contain/.test(e.msg)));
});

test('summarizeMap: součty po účtech a vlnách sedí s mapou (funkce, klíče, běžící pod cílem)', () => {
  const sum = summarizeMap({ map: RUNTIME_SA, registry: REGISTRY });
  assert.equal(sum[`${PREFIX}web`].functions, 2);
  assert.deepEqual(sum[`${PREFIX}web`].waves, { 'web.1': 1, 'web.2': 1 });
  assert.deepEqual(sum[`${PREFIX}web`].secrets, ['MAIL_KEY']);
  assert.equal(sum[`${PREFIX}web`].running, 2);
  assert.equal(sum.tbd.functions, 1);
});

test('právo do cizího projektu má jen ručně nasazovaný účet s vlastním iamScript, bez actAs a bez širokých práv', () => {
  const map = clone();
  map.accounts[`${PREFIX}copy`] = { email: emailOf(`${PREFIX}copy`), status: 'exists', deployerActAs: false, iamScript: 'iam/copy.sh', needs: ['appRemoteConfig'], codeConst: { file: 'backend/src/sa.ts', name: 'COPY_SA' } };
  map.waves['copy.1'] = { order: 3, state: 'planned', kind: 'group', manual: true };
  map.functions.fnCallable = { current: 'compute', target: `${PREFIX}copy`, wave: 'copy.1' };
  delete map.waves['web.2'];
  assert.deepEqual(check(map), []);
  assert.ok(!autoDeployAccounts(map).includes(map.accounts[`${PREFIX}copy`].email));
  map.accounts[`${PREFIX}copy`].wideRights = true;
  assert.ok(check(map).some((e) => /right on another project/.test(e.msg)));
});

test('#1256: deployerActAs / wideRights musí být boolean (fail closed)', () => {
  const key = `${PREFIX}web`;
  const withAcc = (patch) => { const m = clone(); m.accounts[key] = { ...m.accounts[key], ...patch }; return m; };
  const bad = withAcc({ deployerActAs: 'false' });
  assert.ok(check(bad).some((e) => /deployerActAs\/wideRights must be true\/false/.test(e.msg)));
  assert.ok(!autoDeployAccounts(bad).includes(bad.accounts[key].email));
  assert.ok(check(withAcc({ wideRights: 'true' })).some((e) => /must be true\/false/.test(e.msg)));
  const missing = withAcc({}); delete missing.accounts[key].deployerActAs;
  assert.ok(check(missing).some((e) => /must be true\/false/.test(e.msg)));
  assert.deepEqual(check(RUNTIME_SA), []);
});
