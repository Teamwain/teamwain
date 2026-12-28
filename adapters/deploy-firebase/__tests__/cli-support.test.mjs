// Shared CLI parts (T2g4a2): lib/cli-support.mjs - arguments, the project context and the INJECTED live client. No network (a fake client).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliUsageError, DEFAULT_TOKEN_ENV, loadCliContext, makeLiveClient, requireValue, safeMessage, splitList, valueOf, exitCodeOf } from '../lib/cli-support.mjs';
import { CONFIG } from './fixture.mjs';
import { ENV, REGION, TOKEN, fakeFetch, noSleep, project } from './cli-fixture.mjs';

test('valueOf: --k v, --k=v, absent = undefined, no value or the next token is a flag = null (#1256 upstream)', () => {
  assert.equal(valueOf(['--only', 'a,b'], 'only'), 'a,b');
  assert.equal(valueOf(['--only=a,b'], 'only'), 'a,b');
  assert.equal(valueOf(['--x'], 'only'), undefined);
  assert.equal(valueOf(['--only'], 'only'), null);
  assert.equal(valueOf(['--only', '--apply'], 'only'), null);
  assert.equal(valueOf(['--only', ''], 'only'), '');
  assert.throws(() => requireValue(['--only'], 'only'), CliUsageError);
  assert.deepEqual(splitList(' a, b ,,c'), ['a', 'b', 'c']);
  assert.deepEqual(splitList(null), []);
});

test('loadCliContext: the config gives root, ctx and options; a broken or missing config is a usage error (exit 2)', () => {
  const p = project();
  const c = loadCliContext(['--config', p.config]);
  assert.equal(c.root, p.root);
  assert.equal(c.opts.projectId, CONFIG.adapterOptions['deploy-firebase'].projectId);
  assert.equal(c.ctx.config.files.runtimeSa, 'deploy/service-accounts.json');
  assert.throws(() => loadCliContext(['--config', join(p.root, 'nope.json')]), CliUsageError);
  const bad = project({ 'teamwain.config.json': '{ broken' });
  assert.throws(() => loadCliContext(['--config', bad.config]), /config:/);
  assert.equal(exitCodeOf(new CliUsageError('x')), 2);
  assert.equal(exitCodeOf(new Error('x')), 1);
});

test('makeLiveClient: no injected client = an error; no token = an error; a bad token variable name = an error (never an empty success)', () => {
  const { ctx } = loadCliContext(['--config', project().config]);
  const { fetchImpl } = fakeFetch(() => ({}));
  assert.throws(() => makeLiveClient({ ctx, env: ENV, fetchImpl: undefined }), /no HTTP client was injected/);
  assert.throws(() => makeLiveClient({ ctx, env: {}, fetchImpl }), new RegExp(`${DEFAULT_TOKEN_ENV} is empty or not set`));
  assert.throws(() => makeLiveClient({ ctx, env: { GCP_ACCESS_TOKEN: '  ' }, fetchImpl }), /empty or not set/);
  assert.throws(() => makeLiveClient({ ctx, env: ENV, fetchImpl, tokenEnv: 'bad name; rm' }), /NAME of an environment variable/);
  assert.throws(() => makeLiveClient({ ctx: { ...ctx, config: { ...ctx.config, adapterOptions: {} } }, env: ENV, fetchImpl }), /projectId|adapterOptions/);
  const named = makeLiveClient({ ctx, env: { MY_TOKEN: 'abc' }, fetchImpl, tokenEnv: 'MY_TOKEN' });
  assert.equal(named.project, 'acme-demo');
  assert.equal(named.region, REGION);
  assert.equal(JSON.stringify(Object.keys(named).sort()), JSON.stringify(['getJson', 'http', 'project', 'readPost', 'region', 'scrub']), 'the token is not a property of the client');
});

test('makeLiveClient: GET carries the bearer token and retries 5xx; PATCH is sent ONCE; another method is refused', async () => {
  const { ctx } = loadCliContext(['--config', project().config]);
  let n = 0;
  const f = fakeFetch(({ method }) => (method === 'GET' ? (++n < 2 ? { status: 503, text: 'busy' } : { json: { ok: 1 } }) : { status: 500, text: 'boom' }));
  const c = makeLiveClient({ ctx, env: ENV, fetchImpl: f.fetchImpl, sleep: noSleep });
  assert.deepEqual(await c.getJson('https://x.googleapis.com/v1/a'), { ok: 1 });
  assert.equal(f.calls.length, 2, 'one retry');
  assert.equal(f.calls[0].headers.authorization, `Bearer ${TOKEN}`);
  await assert.rejects(c.http({ method: 'PATCH', url: 'https://x.googleapis.com/v1/b', body: { a: 1 } }), (e) => e.status === 500);
  assert.equal(f.calls.filter((x) => x.method === 'PATCH').length, 1, 'a write is never retried');
  await assert.rejects(c.http({ method: 'DELETE', url: 'https://x.googleapis.com/v1/c' }), /not allowed/);
  assert.equal(f.calls.length, 3);
});

test('the token never reaches a message: an error with the token in it is scrubbed; a 404 carries status 404', async () => {
  const { ctx } = loadCliContext(['--config', project().config]);
  const f = fakeFetch(({ url }) => (url.includes('/gone') ? { status: 404, text: 'nope' } : new Error(`socket closed for ${TOKEN}`)));
  const c = makeLiveClient({ ctx, env: ENV, fetchImpl: f.fetchImpl, sleep: noSleep });
  await assert.rejects(c.getJson('https://x.googleapis.com/v1/a'), (e) => !e.message.includes(TOKEN) && !e.message.includes('FAKE-token'));
  await assert.rejects(c.http({ method: 'GET', url: 'https://x.googleapis.com/v1/gone' }), (e) => e.status === 404);
  assert.ok(!c.scrub(`value ${TOKEN} end`).includes('FAKE-token'));
  assert.ok(!safeMessage(new Error(`Bearer ${TOKEN}`), c.scrub).includes('FAKE-token'));
});

test('source scan: the CLI modules never start a process, never read ambient credentials and never use a global HTTP function', () => {
  const dir = new URL('..', import.meta.url).pathname;
  const files = ['lib/cli-support.mjs', 'bin/check-secrets.mjs', 'bin/check-live-env.mjs', 'bin/rollback-run.mjs', 'bin/ci-steps.mjs',
    'lib/local-steps.mjs', 'lib/admin-steps.mjs', 'lib/server-scope.mjs', 'lib/context.mjs', 'lib/codebases.mjs', 'lib/server-bundle.mjs'];
  for (const f of files) {
    const src = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    assert.ok(!/child_process|execFile|execSync|(?<![.\w])spawn\(/.test(src), `${f}: a process`);
    assert.ok(!/print-access-token|metadata\.google|application_default_credentials|GOOGLE_APPLICATION_CREDENTIALS/.test(src), `${f}: ambient credential lookup`);
    assert.ok(!/(?<![.\w])fetch\(/.test(src), `${f}: a call of a global fetch`);
  }
});
