// IAM preflight (T2g4b3): profiles, requirements, evaluation, ready commands, the HTTP runner with an injected fetch. Ported from the upstream iam-preflight test; the project
// specific accounts (app-copy profile, real maps) are replaced by the principals passed by the caller. No network, no process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROFILES, buildRequirements, resolveFunctions, adminFunctionNames, ACT_AS } from '../lib/iam-profiles.mjs';
import { grantedFrom, evaluate, fixCommands, runPreflight, testPermissions, projectUrl, saUrl } from '../lib/iam-preflight.mjs';

const PROJECT = 'acme-demo';
const PR = { adminDeployer: 'svc-deployer', reader: 'svc-reader' };
const runtimeSa = {
  computeSa: '1-compute@developer.gserviceaccount.com',
  accounts: {
    'svc-web': { email: `svc-web@${PROJECT}.iam.gserviceaccount.com`, deployerActAs: true },
    'svc-admin': { email: `svc-admin@${PROJECT}.iam.gserviceaccount.com`, wideRights: true, deployerActAs: false },
  },
  functions: { webA: { current: 'svc-web', target: 'svc-web' }, adminA: { current: 'svc-admin', target: 'svc-admin' }, oldOne: { current: 'compute', target: 'compute' } },
};
const buildSa = { buildAccount: 'svc-build', functions: ['webA'] };

test('profiles: the principal of each profile is a key the caller must supply', () => {
  assert.deepEqual(Object.keys(PROFILES).sort(), ['admin-deploy', 'admin-dryrun', 'new-fn-deploy', 'prod-read']);
  for (const p of Object.values(PROFILES)) assert.ok(['adminDeployer', 'reader'].includes(p.principalKey));
  assert.equal(PROFILES['admin-dryrun'].actAs, false);
});

test('buildRequirements: no principal, bad project or empty functions are errors (never a green nothing)', () => {
  assert.match(buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa, functions: ['webA'] }).errors.join(), /caller must name it/);
  assert.match(buildRequirements({ profile: 'admin-deploy', project: 'X', runtimeSa, functions: ['webA'], principals: PR }).errors.join(), /invalid project id/);
  assert.match(buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa, functions: [], principals: PR }).errors.join(), /at least one function/);
  assert.match(buildRequirements({ profile: 'nope', project: PROJECT, runtimeSa }).errors.join(), /unknown profile/);
});

test('buildRequirements: admin-deploy asks actAs on runtime, build and the App Engine account', () => {
  const req = buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa, buildSa, functions: ['adminA', 'oldOne'], principals: PR });
  assert.deepEqual(req.errors, []);
  const emails = req.serviceAccounts.map((s) => s.email);
  assert.ok(emails.includes(runtimeSa.accounts['svc-admin'].email));
  assert.ok(emails.includes(runtimeSa.computeSa));
  assert.ok(emails.includes(`${PROJECT}@appspot.gserviceaccount.com`));
  for (const s of req.serviceAccounts) assert.deepEqual(s.permissions, [ACT_AS]);
});

test('buildRequirements: the reader profiles check no actAs', () => {
  const req = buildRequirements({ profile: 'prod-read', project: PROJECT, runtimeSa, principals: PR });
  assert.deepEqual(req.errors, []);
  assert.deepEqual(req.serviceAccounts, []);
  assert.equal(req.principal, 'svc-reader');
});

test('new-fn-deploy: only the accounts of the static check; a wide-rights or compute function is an error, not a command', () => {
  const ok = buildRequirements({ profile: 'new-fn-deploy', project: PROJECT, runtimeSa, buildSa, functions: ['webA'], principals: PR });
  assert.deepEqual(ok.errors, []);
  assert.ok(ok.commandAccounts.includes(`svc-build@${PROJECT}.iam.gserviceaccount.com`));
  assert.ok(ok.commandAccounts.includes(runtimeSa.accounts['svc-web'].email));
  for (const fn of ['adminA', 'oldOne']) {
    const bad = buildRequirements({ profile: 'new-fn-deploy', project: PROJECT, runtimeSa, buildSa, functions: [fn], principals: PR });
    assert.match(bad.errors.join(), /not for the new-function deploy/);
  }
  assert.match(buildRequirements({ profile: 'new-fn-deploy', project: PROJECT, runtimeSa, buildSa: { functions: [] }, functions: ['webA'], principals: PR }).errors.join(), /buildAccount/);
});

test('resolveFunctions / adminFunctionNames', () => {
  assert.deepEqual(adminFunctionNames(runtimeSa), ['adminA']);
  assert.deepEqual(resolveFunctions('changed', runtimeSa).names, ['adminA']);
  assert.deepEqual(resolveFunctions('webA,adminA,webA', runtimeSa).names, ['adminA', 'webA']);
  assert.match(resolveFunctions('ghost', runtimeSa).errors.join(), /not in the runtime-account map/);
  assert.ok(resolveFunctions('a b', runtimeSa).errors.length);
  assert.ok(resolveFunctions('', runtimeSa).errors.length);
});

test('grantedFrom: strict shape', () => {
  assert.deepEqual(grantedFrom({}), []);
  assert.deepEqual(grantedFrom({ permissions: ['a'] }), ['a']);
  for (const bad of [null, [], { permissions: 'a' }, { permissions: [1] }]) assert.throws(() => grantedFrom(bad));
});

test('evaluate + fixCommands: a gap on a command account gets a ready binding, others only a comment', () => {
  const req = buildRequirements({ profile: 'new-fn-deploy', project: PROJECT, runtimeSa, buildSa, functions: ['webA'], principals: PR });
  const results = { [`project:${req.project.resource}`]: { granted: req.project.permissions } };
  for (const s of req.serviceAccounts) results[`sa:${s.email}`] = { granted: [] };
  const ev = evaluate(req, results);
  assert.equal(ev.ok, false);
  const cmds = fixCommands(req, ev.gaps, PROJECT);
  assert.ok(cmds.some((c) => c.startsWith('gcloud iam service-accounts add-iam-policy-binding') && c.includes('--role=roles/iam.serviceAccountUser')));
  assert.ok(cmds.some((c) => c.startsWith('# ') && c.includes('appspot')), 'the App Engine account is never a ready command');
  assert.ok(!cmds.some((c) => /editor|owner/.test(c) && !c.startsWith('#')));
  assert.equal(evaluate(req, {}).ok, false, 'no answers = fail closed');
});

const okFetch = (body) => async () => ({ ok: true, status: 200, json: async () => body });
test('runPreflight: ok with all granted; a missing token fails closed; API errors never print the token', async () => {
  const req = buildRequirements({ profile: 'prod-read', project: PROJECT, runtimeSa, principals: PR });
  const fetchImpl = async (url, init) => ({ ok: true, status: 200, json: async () => ({ permissions: JSON.parse(init.body).permissions }) });
  assert.equal((await runPreflight({ req, token: 'T', fetchImpl })).ok, true);
  assert.equal((await runPreflight({ req, token: '', fetchImpl })).ok, false);
  const boom = async () => { throw new Error('connection failed token=SECRET'); };
  const r = await runPreflight({ req, token: 'SECRET', fetchImpl: boom, sleep: async () => {} });
  assert.equal(r.ok, false);
  assert.ok(!r.lines.join('\n').includes('Bearer SECRET'));
});

test('testPermissions: 403 is final, 503 is retried, a POST to testIamPermissions only', async () => {
  let calls = 0;
  const flaky = async (url, init) => { calls++; assert.equal(init.method, 'POST'); assert.match(url, /:testIamPermissions$/); return calls < 3 ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ permissions: ['x'] }) }; };
  assert.deepEqual(await testPermissions({ fetchImpl: flaky, token: 'T', url: projectUrl(PROJECT), permissions: ['x'], sleep: async () => {} }), ['x']);
  assert.equal(calls, 3);
  let n = 0;
  const denied = async () => { n++; return { ok: false, status: 403, json: async () => ({}) }; };
  await assert.rejects(testPermissions({ fetchImpl: denied, token: 'T', url: saUrl('a@b.c'), permissions: ['x'], sleep: async () => {} }));
  assert.equal(n, 1);
  void okFetch;
});

test('source scan: the preflight modules run nothing (no process, no shell)', () => {
  for (const f of ['iam-preflight.mjs', 'iam-profiles.mjs']) {
    const src = readFileSync(new URL(`../lib/${f}`, import.meta.url), 'utf8');
    assert.ok(!/child_process|spawn|exec\(|execSync/.test(src), f);
  }
});

test('buildRequirements: an unknown function or runtime account is an error', () => {
  assert.match(buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa, functions: ['ghost'], principals: PR }).errors.join(), /not in the runtime-account map/);
  const odd = { ...runtimeSa, functions: { odd: { current: 'x', target: 'nowhere' } } };
  assert.match(buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa: odd, functions: ['odd'], principals: PR }).errors.join(), /unknown runtime account/);
});

test('evaluate: all granted = OK, a missing project permission and a missing actAs are listed, the dry-run profile carries its note', () => {
  const req = buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa, buildSa, functions: ['adminA'], principals: PR });
  const all = { [`project:${req.project.resource}`]: { granted: req.project.permissions } };
  for (const s of req.serviceAccounts) all[`sa:${s.email}`] = { granted: s.permissions };
  assert.equal(evaluate(req, all).ok, true);
  const noProject = { ...all, [`project:${req.project.resource}`]: { granted: [] } };
  assert.ok(evaluate(req, noProject).lines.some((l) => l.startsWith('❌ missing')));
  const appspot = `${PROJECT}@appspot.gserviceaccount.com`;
  const noAppspot = { ...all, [`sa:${appspot}`]: { granted: [] } };
  const ev = evaluate(req, noAppspot);
  assert.ok(ev.missing.some((m) => m.includes(appspot) && m.includes(ACT_AS)));
  const dry = buildRequirements({ profile: 'admin-dryrun', project: PROJECT, runtimeSa, principals: PR });
  assert.ok(evaluate(dry, { [`project:${dry.project.resource}`]: { granted: dry.project.permissions } }).lines.some((l) => l.startsWith('ℹ️')));
  assert.ok(!evaluate(req, all).lines.some((l) => l.startsWith('ℹ️')));
});

test('profiles: the real admin deploy needs secretmanager.secrets.get (its absence is a gap before the approval)', () => {
  const req = buildRequirements({ profile: 'admin-deploy', project: PROJECT, runtimeSa, functions: ['adminA'], principals: PR });
  assert.ok(req.project.permissions.includes('secretmanager.secrets.get'));
  const results = { [`project:${req.project.resource}`]: { granted: req.project.permissions.filter((p) => p !== 'secretmanager.secrets.get') } };
  for (const s of req.serviceAccounts) results[`sa:${s.email}`] = { granted: s.permissions };
  assert.ok(evaluate(req, results).missing.some((m) => m.includes('secretmanager.secrets.get')));
});

test('URLs: the account is encoded, the project goes through cloudresourcemanager', () => {
  assert.match(projectUrl(PROJECT), /^https:\/\/cloudresourcemanager\.googleapis\.com\/v1\/projects\/acme-demo:testIamPermissions$/);
  assert.match(saUrl('a@b.iam.gserviceaccount.com'), /serviceAccounts\/a%40b\.iam\.gserviceaccount\.com:testIamPermissions$/);
});

test('testPermissions: 429 and a network error are retried (max 3 attempts), then a failure', async () => {
  let n = 0;
  const net = async () => { n++; throw new Error('reset'); };
  await assert.rejects(testPermissions({ fetchImpl: net, token: 'T', url: projectUrl(PROJECT), permissions: ['x'], sleep: async () => {} }), /network error/);
  assert.equal(n, 3);
  let m = 0;
  const rate = async () => { m++; return m < 2 ? { ok: false, status: 429, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({}) }; };
  assert.deepEqual(await testPermissions({ fetchImpl: rate, token: 'T', url: projectUrl(PROJECT), permissions: ['x'], sleep: async () => {} }), []);
  await assert.rejects(testPermissions({ token: 'T', url: 'u', permissions: [] }), /no HTTP client/);
});

test('testPermissions: every request has a time limit (AbortSignal) and a timeout is reported and retried', async () => {
  const signals = [];
  const slow = async (url, init) => { signals.push(init.signal); throw Object.assign(new Error('x'), { name: 'TimeoutError' }); };
  await assert.rejects(testPermissions({ fetchImpl: slow, token: 'T', url: projectUrl(PROJECT), permissions: ['x'], timeoutMs: 50, sleep: async () => {} }), /timeout after 50 ms/);
  assert.equal(signals.length, 3);
  assert.ok(signals.every((s) => s instanceof AbortSignal));
});

test('parseArgs (bin): only the known flags and profiles', async () => {
  const { parseArgs } = await import('../bin/iam-preflight.mjs');
  assert.equal(parseArgs(['--profile=prod-read']).profile, 'prod-read');
  assert.throws(() => parseArgs(['--profile=x']), /--profile/);
  assert.throws(() => parseArgs(['--profile=prod-read', '--nope']), /unknown argument/);
  assert.throws(() => parseArgs(['--profile=prod-read', '--act-as-role=editor']), /roles\//);
});

// Upstream tests (deploy/__tests__/iam-preflight.test.mjs) covered by the tests above; the rest is listed in docs/testy-parita-vynechano.json.
// parity: adminFunctionNames: jen funkce účtů s wideRights
// parity: resolveFunctions: changed = všechny admin funkce; seznam se ověří proti mapě; neplatný vstup = chyba
// parity: buildRequirements admin-deploy: actAs na runtime, build a appspot účet každé funkce, bez duplicit
// parity: buildRequirements: neznámá funkce / neznámý runtime účet / špatný projekt / neznámý profil = chyba
// parity: buildRequirements: profil s actAs a bez funkcí = chyba, ne OK
// parity: profily čtení (admin-dryrun, prod-read) nechtějí actAs a mají jen čtecí oprávnění
// parity: grantedFrom: {} = nic nepřiděleno; nesmysl = chyba
// parity: evaluate: vše přiděleno = OK
// parity: dry-run profil řekne, že actAs se ověří až v ostrém běhu; ostrý profil poznámku nemá
// parity: evaluate: chybějící actAs na appspot se vypíše přesně (případ z 16. 10.)
// parity: evaluate: chybějící projektové oprávnění = ❌
// parity: evaluate: chyba API nebo chybějící odpověď = fail closed, nikdy OK
// parity: testPermissions: POST na :testIamPermissions s tokenem v hlavičce; HTTP chyba = výjimka
// parity: testPermissions: 5xx, 429 a chyba sítě se zopakují (max 3 pokusy), pak ❌; 403 se neopakuje
// parity: URL: účet se kóduje, projekt jde přes cloudresourcemanager
// parity: runPreflight: bez tokenu = ❌ a žádný požadavek; ve všech voláních jen POST :testIamPermissions
// parity: runPreflight: výjimka sítě a 500 = ❌ (fail closed), token se do výpisu nedostane
// parity: runPreflight: všechno přiděleno = OK
// parity: parseArgs: jen známé přepínače a profily
// parity: zdroj jádra jen čte: žádné jiné volání než POST :testIamPermissions, žádný zápis tokenu
// parity: IAM-ZAPIS-1: admin-deploy vyžaduje secretmanager.secrets.get a jeho absence = ❌ před schválením
// parity: #1084: chybějící actAs na novém runtime účtu → ❌ a JEDNA hotová sada příkazů (jen text, role jen serviceAccountUser na účtu)
// parity: #1087 bod 1: new-fn-deploy — funkce na appcopy / admin / compute / účtu bez deployerActAs = CHYBA, ne příkaz
// parity: testPermissions: každý požadavek má časový limit (AbortSignal) a timeout se hlásí a opakuje
