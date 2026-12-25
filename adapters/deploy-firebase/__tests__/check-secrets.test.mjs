// CLI check-secrets (T2g4a2): the secrets check over a FAKE Secret Manager client. No network; without an injected client the CLI ends with an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../bin/check-secrets.mjs';
import { ENV, TOKEN, capture, fakeFetch, noSleep, project } from './cli-fixture.mjs';

const SM = (names) => ({ json: { secrets: names.map((n) => ({ name: `projects/123/secrets/${n}` })) } });
const run = async (argv, deps = {}) => { const c = capture(); const code = await main(argv, { stdout: c.stdout, stderr: c.stderr, sleep: noSleep, ...deps }); return { code, ...c }; };

test('--offline: prints what would be checked, needs no client and no token, makes no call', async () => {
  const p = project();
  const r = await run(['--config', p.config, '--offline']);
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /Keys to check: 1 \(bound 1, defined in source 1\)/);
  assert.match(r.text(), /MAIL_KEY\s+bound by 1 functions/);
  assert.match(r.text(), /project acme-demo/);
});

test('online without an injected client = exit 2 and nothing is read; without a token = exit 2', async () => {
  const p = project();
  const noClient = await run(['--config', p.config], { env: ENV });
  assert.equal(noClient.code, 2);
  assert.match(noClient.err.join('\n'), /no HTTP client was injected/);
  const f = fakeFetch(() => SM(['MAIL_KEY']));
  const noToken = await run(['--config', p.config], { env: {}, fetchImpl: f.fetchImpl });
  assert.equal(noToken.code, 2);
  assert.match(noToken.err.join('\n'), /GCP_ACCESS_TOKEN is empty or not set/);
  assert.equal(f.calls.length, 0, 'no call without a token');
});

test('online: every key exists -> exit 0; only GET of Secret Manager names with the bearer token; extra keys are information', async () => {
  const p = project();
  const f = fakeFetch(() => SM(['MAIL_KEY', 'OLD_UNUSED']));
  const r = await run(['--config', p.config], { env: ENV, fetchImpl: f.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /all 1 keys exist in Secret Manager/);
  assert.match(r.text(), /nobody binds or defines it: OLD_UNUSED/);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, 'GET');
  assert.match(f.calls[0].url, /^https:\/\/secretmanager\.googleapis\.com\/v1\/projects\/acme-demo\/secrets\?pageSize=250/);
  assert.equal(f.calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.ok(!r.text().includes(TOKEN));
});

test('online: a missing key -> exit 1 naming the key and the functions that bind it', async () => {
  const p = project();
  const r = await run(['--config', p.config], { env: ENV, fetchImpl: fakeFetch(() => SM(['OTHER'])).fetchImpl });
  assert.equal(r.code, 1);
  assert.match(r.err.join('\n'), /❌ MAIL_KEY is missing in Secret Manager - bound by: fnPublic/);
});

test('online: an API error -> exit 1 without the token in the output', async () => {
  const p = project();
  const r = await run(['--config', p.config], { env: ENV, fetchImpl: fakeFetch(() => ({ status: 403, text: `denied for Bearer ${TOKEN}` })).fetchImpl });
  assert.equal(r.code, 1);
  assert.match(r.err.join('\n'), /Secret Manager could not be read/);
  assert.ok(!r.text().includes(TOKEN) && !r.text().includes('FAKE-token'));
});

test('--token-env reads another variable; a bad name is a usage error', async () => {
  const p = project();
  const f = fakeFetch(() => SM(['MAIL_KEY']));
  assert.equal((await run(['--config', p.config, '--token-env', 'CI_GCP_TOKEN'], { env: { CI_GCP_TOKEN: 'abc-token' }, fetchImpl: f.fetchImpl })).code, 0);
  assert.equal(f.calls[0].headers.authorization, 'Bearer abc-token');
  assert.equal((await run(['--config', p.config, '--token-env', 'lower'], { env: ENV, fetchImpl: f.fetchImpl })).code, 2);
});

test('--server: functions the server will not deploy are left out (and their only-secrets are not required); a missing list is a warning', async () => {
  const sa = {
    accounts: { 'acme-fn-web': { deployerActAs: true, status: 'exists' } },
    functions: { fnPublic: { current: 'compute', target: 'acme-fn-web' }, fnCallable: { current: 'acme-fn-web', target: 'acme-fn-web' }, fnFrozen: { current: 'compute', target: 'tbd' } },
  };
  const p = project({ 'deploy/service-accounts.json': sa });
  const r = await run(['--config', p.config, '--server', '--offline']);
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /\(--server\) skipped \d+ functions/);
  assert.match(r.text(), /Keys to check: 0/, 'MAIL_KEY is bound only by a skipped function');
  const noList = project({ 'deploy/service-accounts.json': sa, 'deploy/build-migrated.json': { functions: [] } });
  const w = await run(['--config', noList.config, '--server', '--offline']);
  assert.match(w.err.join('\n'), /files\.buildMigrated: the functions array is missing or empty - the secrets of ALL functions are checked/);
  assert.match(w.out.join('\n'), /Keys to check: 1/);
});

test('config problems = exit 2: no config file, no registry, --server without a map', async () => {
  assert.equal((await run(['--config', '/nonexistent/teamwain.config.json'])).code, 2);
  const noReg = project({ 'teamwain.config.json': { schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { deploy: 'firebase' }, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', region: 'europe-west3', codebaseRoots: ['backend'] } } } });
  assert.equal((await run(['--config', noReg.config, '--offline'])).code, 2);
  const noMap = project({ 'teamwain.config.json': { schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { deploy: 'firebase' }, files: { functionsRegistry: 'deploy/registry.json' }, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', region: 'europe-west3', codebaseRoots: ['backend'] } } } });
  assert.equal((await run(['--config', noMap.config, '--server', '--offline'])).code, 2);
});
