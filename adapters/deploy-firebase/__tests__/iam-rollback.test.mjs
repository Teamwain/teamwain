// Ported from <upstream> scripts/deploy/__tests__/iam-pm-{deployer}.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the CHECKING half (T4g #171).
// The writing half of upstream (`--apply`, add-iam-policy-binding, the idempotence of applying) is NOT ported on purpose (the factory never changes IAM): those tests are listed as omitted.
// node --test, no network: policies are injected; the guards prove that nothing here can write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROLE, SA_ROLE, checkRollbackIam, fixCommand, hasBinding, plannedAccounts, plannedBindings, policyApi, resultTable } from '../lib/iam-rollback.mjs';
import { READ_POST_ALLOWED, isReadPostUrl, restReadPost } from '../lib/gcp-read-post.mjs';
import { main } from '../bin/iam-rollback-check.mjs';
import { CONFIG, PROJECT_ID, RUNTIME_SA } from './fixture.mjs';
import { ENV, capture, fakeFetch, noSleep, project } from './cli-fixture.mjs';

const DEPLOYER = `deployer@${PROJECT_ID}.iam.gserviceaccount.com`;
const member = `serviceAccount:${DEPLOYER}`;
const policy = (...roles) => ({ bindings: roles.map((role) => ({ role, members: [member] })) });
const MAP = { accounts: {
  'fn-web': { email: `fn-web@${PROJECT_ID}.iam.gserviceaccount.com`, status: 'exists', deployerActAs: true },
  'fn-new': { email: `fn-new@${PROJECT_ID}.iam.gserviceaccount.com`, status: 'planned', deployerActAs: true },
  'fn-admin': { email: `fn-admin@${PROJECT_ID}.iam.gserviceaccount.com`, status: 'exists', deployerActAs: false, wideRights: true },
} };

test('accounts: targets = existing with deployerActAs; the wide-rights account is left out on purpose; a planned account is skipped with the reason', () => {
  const { targets, skipped } = plannedAccounts(MAP);
  assert.deepEqual(targets.map((t) => t.id), ['fn-web']);
  assert.deepEqual(skipped.map((s) => s.id).sort(), ['fn-admin', 'fn-new']);
  assert.match(skipped.find((s) => s.id === 'fn-admin').reason, /on purpose/);
  assert.match(skipped.find((s) => s.id === 'fn-new').reason, /does not exist yet/);
  assert.deepEqual(plannedAccounts(undefined), { targets: [], skipped: [] });
  const b = plannedBindings({ project: PROJECT_ID, targets });
  assert.deepEqual(b.map((x) => [x.scope === 'project' ? 'project' : 'sa', x.role]), [['project', PROJECT_ROLE], ['sa', SA_ROLE]]);
});

// parity: hasRole: přesná shoda řádku (i s CRLF z Windows)
test('hasBinding: the exact member and role, UNCONDITIONAL only (a conditional binding does not count), no prefix match', () => {
  assert.ok(hasBinding(policy(PROJECT_ROLE), PROJECT_ROLE, DEPLOYER));
  assert.ok(!hasBinding(policy(PROJECT_ROLE), SA_ROLE, DEPLOYER));
  assert.ok(!hasBinding({ bindings: [{ role: PROJECT_ROLE, members: [member], condition: { title: 't', expression: 'true' } }] }, PROJECT_ROLE, DEPLOYER));
  assert.ok(!hasBinding({ bindings: [{ role: PROJECT_ROLE, members: ['serviceAccount:other@x.iam.gserviceaccount.com'] }] }, PROJECT_ROLE, DEPLOYER));
  assert.ok(!hasBinding({ bindings: [{ role: `${PROJECT_ROLE}X`, members: [member] }] }, PROJECT_ROLE, DEPLOYER));
  assert.ok(!hasBinding(null, PROJECT_ROLE, DEPLOYER));
});

test('checkRollbackIam: all present = ok; a missing binding = MISSING with a command for a HUMAN; an unreadable policy = ERROR (fail closed), the others continue', async () => {
  const mk = (proj, sas) => ({ getProjectPolicy: async () => { if (proj instanceof Error) throw proj; return proj; }, getServiceAccountPolicy: async (e) => { const p = sas[e]; if (p instanceof Error) throw p; return p ?? {}; } });
  const web = MAP.accounts['fn-web'].email;
  const ok = await checkRollbackIam({ project: PROJECT_ID, deployerEmail: DEPLOYER, runtimeSa: MAP, api: mk(policy(PROJECT_ROLE), { [web]: policy(SA_ROLE) }) });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.skipped.map((s) => s.id).sort(), ['fn-admin', 'fn-new']);
  const miss = await checkRollbackIam({ project: PROJECT_ID, deployerEmail: DEPLOYER, runtimeSa: MAP, api: mk(policy(PROJECT_ROLE), {}) });
  assert.equal(miss.ok, false);
  const row = miss.rows.find((r) => r.status === 'MISSING');
  assert.equal(row.label, 'fn-web');
  assert.match(row.fix, /^gcloud iam service-accounts add-iam-policy-binding /);
  assert.match(row.fix, new RegExp(`--member=serviceAccount:${DEPLOYER}`));
  const err = await checkRollbackIam({ project: PROJECT_ID, deployerEmail: DEPLOYER, runtimeSa: MAP, api: mk(new Error('403 forbidden'), { [web]: policy(SA_ROLE) }) });
  assert.equal(err.ok, false);
  assert.deepEqual(err.rows.map((r) => r.status), ['ERROR', 'ok']);
  assert.match(resultTable(err.rows), /\| not verified|could not be read/);
  assert.equal((await checkRollbackIam({ project: PROJECT_ID, deployerEmail: DEPLOYER, runtimeSa: null, api: mk({}, {}) })).ok, false, 'no map = fail closed');
  assert.equal((await checkRollbackIam({ project: PROJECT_ID, deployerEmail: '', runtimeSa: MAP, api: mk({}, {}) })).ok, false, 'no deployer = fail closed');
});

// parity: příkazy: kontrola je jen čtení, přidání jen dvě povolené role, nic nemaže
test('fixCommand: only the two allowed roles, an add (never a removal); the project form carries --condition=None', () => {
  const c1 = fixCommand({ project: PROJECT_ID, scope: 'project', role: PROJECT_ROLE, deployerEmail: DEPLOYER });
  assert.match(c1, /^gcloud projects add-iam-policy-binding /);
  assert.match(c1, /--condition=None/);
  for (const c of [c1, fixCommand({ project: PROJECT_ID, scope: 'x@y.iam.gserviceaccount.com', role: SA_ROLE, deployerEmail: DEPLOYER })]) assert.doesNotMatch(c, /remove|delete|set-iam-policy|owner|editor/);
});

test('READ-ONLY by construction: the read client refuses every write URL BEFORE the network; only :getIamPolicy / logging / firestore reads pass', async () => {
  const { fetchImpl, calls } = fakeFetch(() => ({ json: {} }));
  const bad = [
    `https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:setIamPolicy`,
    `https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:testIamPermissions`,
    `https://iam.googleapis.com/v1/projects/-/serviceAccounts/${DEPLOYER}:setIamPolicy`,
    `https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/x/services/s:setIamPolicy`,
    `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`,
    `https://logging.googleapis.com/v2/entries:write`,
    `http://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:getIamPolicy`,
    `https://evil.example/v1/projects/${PROJECT_ID}:getIamPolicy`,
    `https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:getIamPolicy?x=../`,
  ];
  for (const url of bad) { assert.equal(isReadPostUrl(url), false, url); await assert.rejects(() => restReadPost(url, {}, { token: 't', fetchImpl }), /refused/); }
  assert.deepEqual(calls, [], 'nothing reached the network');
  for (const url of [`https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:getIamPolicy`, `https://iam.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(DEPLOYER)}:getIamPolicy`, 'https://logging.googleapis.com/v2/entries:list']) assert.equal(isReadPostUrl(url), true, url);
  assert.equal(READ_POST_ALLOWED.length, 4);
  await assert.rejects(() => restReadPost(bad[0].replace('setIamPolicy', 'getIamPolicy'), {}, { token: '', fetchImpl }), /token is missing/);
});

test('policyApi calls exactly the two getIamPolicy endpoints with an empty body; an API error carries the status and never the token', async () => {
  const seen = [];
  const api = policyApi(async (url, body) => { seen.push([url, body]); return { bindings: [] }; });
  await api.getProjectPolicy(PROJECT_ID);
  await api.getServiceAccountPolicy(DEPLOYER);
  assert.deepEqual(seen.map(([u]) => u.split('/').pop()), [`${PROJECT_ID}:getIamPolicy`, `${encodeURIComponent(DEPLOYER)}:getIamPolicy`]);
  assert.ok(seen.every(([, b]) => Object.keys(b).length === 0));
  const { fetchImpl } = fakeFetch(() => ({ status: 403, text: 'denied for token-secret-123' }));
  await assert.rejects(() => restReadPost(`https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:getIamPolicy`, {}, { token: 'token-secret-123', fetchImpl }), (e) => /403/.test(e.message) && !e.message.includes('token-secret-123'));
});

test('no code of the adapter / the doctor can WRITE IAM: no setIamPolicy, no gcloud / exec, no add-iam-policy-binding outside a printed text (source scan of the new files)', () => {
  const root = join(import.meta.dirname, '..');
  const files = ['lib/iam-rollback.mjs', 'lib/gcp-read-post.mjs', 'lib/invoker-audit.mjs', 'lib/invoker-public.mjs', 'bin/iam-rollback-check.mjs', 'bin/invoker-audit.mjs', '../../core/doctor/online-gcp.mjs'];
  for (const f of files) {
    const text = readFileSync(join(root, f), 'utf8').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(text, /setIamPolicy|child_process|spawn|exec(File)?Sync|\bgcloud\b.*\.(run|exec)/, f);
    const adds = text.match(/add-iam-policy-binding/g) ?? [];
    if (adds.length) assert.ok(f === 'lib/iam-rollback.mjs' && /^\s*(?:\? )?`gcloud/m.test(text), `${f}: add-iam-policy-binding only inside the printed fix text`);
  }
  assert.ok(readdirSync(join(root, 'bin')).includes('iam-rollback-check.mjs'));
});

test('CLI: reads only; all present = 0; a missing binding = 1 with the owner command; the output never carries the token; bad input / no client / no token = 2', async () => {
  const web = RUNTIME_SA.accounts['acme-fn-web'].email;
  const state = { project: policy(PROJECT_ROLE), sa: { [web]: policy(SA_ROLE) } };
  const handler = ({ method, url }) => {
    if (method !== 'POST') return { status: 404 };
    if (url.includes('cloudresourcemanager')) return { json: state.project };
    const email = decodeURIComponent(url.split('/serviceAccounts/')[1].replace(':getIamPolicy', ''));
    return { json: state.sa[email] ?? {} };
  };
  const p = project({ 'teamwain.config.json': { ...CONFIG, workflows: { deployerSa: DEPLOYER } } });
  const run = async (args, over = {}) => { const { fetchImpl, calls } = fakeFetch(handler); const c = capture(); const code = await main(['--config', p.config, ...args], { env: ENV, fetchImpl, sleep: noSleep, ...c, ...over }); return { code, text: c.text(), calls }; };
  const okRun = await run([]);
  assert.equal(okRun.code, 0, okRun.text);
  assert.ok(okRun.calls.every((c) => c.method === 'POST' && c.url.endsWith(':getIamPolicy')), 'only getIamPolicy was called');
  assert.ok(!okRun.text.includes(ENV.GCP_ACCESS_TOKEN));
  state.sa = {};
  const miss = await run([]);
  assert.equal(miss.code, 1);
  assert.match(miss.text, /For the owner .* a human runs/);
  assert.match(miss.text, /gcloud iam service-accounts add-iam-policy-binding/);
  assert.equal((await run(['--deployer', 'not an email'])).code, 2);
  assert.equal((await run([], { env: {} })).code, 2);
  assert.equal((await run([], { fetchImpl: undefined })).code, 2);
});
