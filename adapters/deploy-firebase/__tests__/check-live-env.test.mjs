// CLI check-live-env (T2g4a2): ENV-1 over a FAKE Cloud Functions client. No network; the defaults are project data from `--defaults`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, symlinkSync } from 'node:fs';
import { main } from '../bin/check-live-env.mjs';
import { ENV, REGION, TOKEN, capture, fakeFetch, noSleep, project } from './cli-fixture.mjs';

const DEFAULTS = { defaults: { MAIL_FROM: ['noreply@acme.example'], NO_DEFAULT: [] }, approved: { OLD_FLAG: 'owner agreed' } };
const FN = (name, env) => ({ name: `projects/acme-demo/locations/${REGION}/functions/${name}`, serviceConfig: { environmentVariables: env } });
const live = (fns) => fakeFetch(() => ({ json: { functions: fns } }));
const run = async (argv, deps = {}) => { const c = capture(); const code = await main(argv, { stdout: c.stdout, stderr: c.stderr, sleep: noSleep, ...deps }); return { code, ...c }; };
const P = (extra = {}) => project({ 'deploy/live-env.json': DEFAULTS, ...extra });

test('--defaults is required (there is no built-in list); a bad file / an outside path is a usage error', async () => {
  const p = P();
  const none = await run(['--config', p.config, '--all'], { env: ENV, fetchImpl: live([]).fetchImpl });
  assert.equal(none.code, 2);
  assert.match(none.err.join('\n'), /--defaults <file> is required/);
  assert.equal((await run(['--config', p.config, '--defaults', 'deploy/missing.json', '--all'], { env: ENV, fetchImpl: live([]).fetchImpl })).code, 2);
  const broken = P({ 'deploy/bad.json': { nothing: 1 } });
  assert.equal((await run(['--config', broken.config, '--defaults', 'deploy/bad.json', '--all'], { env: ENV, fetchImpl: live([]).fetchImpl })).code, 2);
  assert.equal((await run(['--config', p.config, '--defaults', '../outside.json', '--all'], { env: ENV, fetchImpl: live([]).fetchImpl })).code, 2);
  mkdirSync(join(p.root, 'x'), { recursive: true });
  symlinkSync('/etc/hostname', join(p.root, 'x/link.json'));
  assert.equal((await run(['--config', p.config, '--defaults', 'x/link.json', '--all'], { env: ENV, fetchImpl: live([]).fetchImpl })).code, 2, 'a symlink out of the project');
});

test('no injected client / no token = exit 2, nothing is read, never an empty success', async () => {
  const p = P();
  const a = ['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'fnPublic'];
  const noClient = await run(a, { env: ENV });
  assert.equal(noClient.code, 2);
  assert.match(noClient.err.join('\n'), /no HTTP client was injected/);
  const f = live([]);
  assert.equal((await run(a, { env: {}, fetchImpl: f.fetchImpl })).code, 2);
  assert.equal(f.calls.length, 0);
  assert.ok(!noClient.out.some((l) => l.startsWith('✅')));
});

test('--only: live env equals the defaults -> exit 0; the call is a GET with the token; variables the code does not read are counted', async () => {
  const p = P();
  const f = live([FN('fnPublic', { MAIL_FROM: 'noreply@acme.example', STRAY: 'x' }), FN('fnCallable', {})]);
  const r = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'fnPublic,fnCallable'], { env: ENV, fetchImpl: f.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /✅ check-live-env: 2 functions to deploy, found live 2/);
  assert.match(r.text(), /1 functions also carry other variables/);
  assert.equal(f.calls[0].method, 'GET');
  assert.match(f.calls[0].url, /^https:\/\/cloudfunctions\.googleapis\.com\/v2\/projects\/acme-demo\/locations\/europe-west3\/functions/);
  assert.equal(f.calls[0].headers.authorization, `Bearer ${TOKEN}`);
});

test('a difference -> exit 1 with the function and the variable NAME, never the value; an approved drop is information only', async () => {
  const p = P();
  const f = live([FN('fnPublic', { MAIL_FROM: 'secret-value-123@elsewhere.example', NO_DEFAULT: 'abc', OLD_FLAG: 'v' })]);
  const r = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'fnPublic'], { env: ENV, fetchImpl: f.fetchImpl });
  assert.equal(r.code, 1);
  const t = r.text();
  assert.match(t, /fnPublic: MAIL_FROM/);
  assert.match(t, /fnPublic: NO_DEFAULT/);
  assert.ok(!t.includes('secret-value-123') && !t.includes('abc') && !t.includes(TOKEN));
  const ok = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'fnPublic'], { env: ENV, fetchImpl: live([FN('fnPublic', { OLD_FLAG: 'v' })]).fetchImpl });
  assert.equal(ok.code, 0);
  assert.match(ok.text(), /ℹ️ approved drop: OLD_FLAG at 1 functions - owner agreed/);
});

test('--plan makes a live finding of a CHANGED / MOVED function mandatory; an unreadable plan is a STOP', async () => {
  const p = P({ 'plan.json': { rows: [{ name: 'fnPublic', status: 'CHANGED' }, { name: 'fnCallable', status: 'NEW' }] } });
  const a = ['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'fnPublic,fnCallable'];
  const missing = await run([...a, '--plan', join(p.root, 'plan.json')], { env: ENV, fetchImpl: live([]).fetchImpl });
  assert.equal(missing.code, 1);
  assert.match(missing.err.join('\n'), /fnPublic/);
  const newOk = await run([...a, '--plan', join(p.root, 'plan.json')], { env: ENV, fetchImpl: live([FN('fnPublic', {})]).fetchImpl });
  assert.equal(newOk.code, 0, 'a NEW function may be missing live');
  const bad = await run([...a, '--plan', join(p.root, 'nope.json')], { env: ENV, fetchImpl: live([]).fetchImpl });
  assert.equal(bad.code, 1);
  assert.match(bad.err.join('\n'), /--plan: the plan cannot be read/);
});

test('--all: every function of the registry; --only validates names; a missing mode is a usage error', async () => {
  const p = P();
  const f = live([FN('fnPublic', {}), FN('fnCallable', {}), FN('fnFrozen', {})]);
  const all = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--all'], { env: ENV, fetchImpl: f.fetchImpl });
  assert.equal(all.code, 0, all.text());
  assert.match(all.text(), /3 functions to deploy, found live 3/);
  assert.equal((await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'a;b'], { env: ENV, fetchImpl: f.fetchImpl })).code, 2);
  assert.equal((await run(['--config', p.config, '--defaults', 'deploy/live-env.json'], { env: ENV, fetchImpl: f.fetchImpl })).code, 2);
});

test('--admin: the names come from the wide-rights selection of a plan; a selection error = exit 1', async () => {
  const registry = { functions: [{ name: 'fnAdmin', class: 'normal', trigger: 'callable', codebase: 'default', secrets: [] }, { name: 'fnPublic', class: 'normal', trigger: 'callable', codebase: 'default', secrets: [] }] };
  const sa = { accounts: { 'acme-fn-admin': { wideRights: true, deployerActAs: false }, 'acme-fn-web': { deployerActAs: true } },
    functions: { fnAdmin: { current: 'acme-fn-admin', target: 'acme-fn-admin' }, fnPublic: { current: 'acme-fn-web', target: 'acme-fn-web' } } };
  const plan = { rows: [{ name: 'fnAdmin', status: 'CHANGED', codebase: 'default', class: 'normal' }, { name: 'fnPublic', status: 'CHANGED', codebase: 'default', class: 'normal' }],
    steps: [{ kind: 'batch', codebase: 'default', names: ['fnAdmin', 'fnPublic'] }], errors: [], exitCode: 0 };
  const p = P({ 'deploy/registry.json': registry, 'deploy/service-accounts.json': sa, 'plan.json': plan });
  const f = live([FN('fnAdmin', {})]);
  const r = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--admin', join(p.root, 'plan.json'), '--functions', 'changed'], { env: ENV, fetchImpl: f.fetchImpl });
  assert.equal(r.code, 0, r.text());
  assert.match(r.text(), /1 functions to deploy, found live 1/);
  const bad = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--admin', join(p.root, 'plan.json'), '--functions', 'fnPublic'], { env: ENV, fetchImpl: f.fetchImpl });
  assert.equal(bad.code, 1);
  assert.match(bad.err.join('\n'), /fnPublic: not a wide-rights function/);
});

test('wiring: the injected check gets the names, mustExist, the project data and a client - and the token only as a closure', async () => {
  const p = P({ 'plan.json': { rows: [{ name: 'fnPublic', status: 'CHANGED' }] } });
  let seen;
  const f = live([]);
  const r = await run(['--config', p.config, '--defaults', 'deploy/live-env.json', '--only', 'fnPublic', '--plan', join(p.root, 'plan.json')],
    { env: ENV, fetchImpl: f.fetchImpl, assertLive: async (names, opts) => { seen = { names, opts }; return { checked: 1, withEnv: 0, approved: [] }; } });
  assert.equal(r.code, 0);
  assert.deepEqual(seen.names, ['fnPublic']);
  assert.deepEqual(seen.opts.mustExist, ['fnPublic']);
  assert.deepEqual([seen.opts.project, seen.opts.region], ['acme-demo', REGION]);
  assert.deepEqual(seen.opts.defaults, DEFAULTS.defaults);
  assert.ok(!JSON.stringify(Object.values(seen.opts).filter((v) => typeof v !== 'function')).includes(TOKEN));
});
