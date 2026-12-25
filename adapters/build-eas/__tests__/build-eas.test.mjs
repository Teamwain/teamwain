// Tests of the build-eas adapter. A fake `eas` executable stands in for the CLI: no network, no real EAS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assertBuildAdapter, probeBuildAdapter } from '#core/adapters/contract.mjs';
import { loadAdapters } from '#core/adapters/load.mjs';
import { REDACTED, REDACTION_PROBE } from '#core/adapters/redact.mjs';
import { create, createBuildEas, diagnose } from '../index.mjs';
import { runEas } from '../lib/cli.mjs';
import { parseRef } from '../lib/options.mjs';
import { OPTS, TOKEN, config, env, fakeEas } from './helpers.mjs';

const make = (fake, cfg = config()) => createBuildEas({ config: cfg, env: env(), bin: fake.bin });

test('satisfies the contract; the probe starts nothing (no process)', async () => {
  const fake = fakeEas();
  const a = make(fake);
  await probeBuildAdapter(assertBuildAdapter(a, 'eas'));
  assert.equal(fake.calls().length, 0);
  assert.deepEqual(await a.start({ ref: 'main', probe: true }), { started: false, outcome: 'vypnuto', reason: 'probe' });
  assert.deepEqual(await a.status({ id: 'b-1', probe: true }), { state: 'unknown' });
  assert.equal(fake.calls().length, 0);
});

test('the loader finds adapters/build-eas and binds the config', async () => {
  const adapters = await loadAdapters(config());
  assert.equal(adapters.build.name, 'eas');
  assert.equal(create(config()).name, 'eas');
});

test('start: success - fixed argv, one argument per value, the token only in the environment', async () => {
  const fake = fakeEas();
  const r = await make(fake).start({ ref: 'main' });
  assert.deepEqual(r, { started: true, outcome: 'spusteno', id: 'b-1' });
  const [c] = fake.calls();
  assert.deepEqual(c.argv, ['build', '--non-interactive', '--no-wait', '--json', '--platform', 'android', '--profile', 'preview', '--message', 'teamwain: main']);
  assert.equal(c.token, TOKEN);
  assert.ok(!c.argv.join(' ').includes(TOKEN), 'token never in an argument');
  assert.equal(c.leaked, null, 'other secrets of the parent environment do not reach the CLI');
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});

test('start: a named profile maps to its eas.json profile; an unknown name is refused before any process', async () => {
  const fake = fakeEas();
  await make(fake).start({ ref: 'refs/tags/v1.2.0', workflow: 'store' });
  assert.deepEqual(fake.calls()[0].argv.slice(6, 10), ['--profile', 'production', '--message', 'teamwain: v1.2.0']);
  const bad = await make(fake).start({ ref: 'main', workflow: 'nope' });
  assert.equal(bad.started, false);
  assert.equal(bad.outcome, 'chyba');
  assert.equal(fake.calls().length, 1);
});

test('start: tolerant output - noise around the JSON, an object instead of an array, a missing id is reported', async () => {
  const fake = fakeEas({ stdout: 'Loading...\n[{"id":"b-7","status":"NEW","extra":{"x":1}}]\nDone\n' });
  assert.equal((await make(fake).start({ ref: 'main' })).id, 'b-7');
  fake.set({ stdout: '{"id":"b-8"}' });
  assert.equal((await make(fake).start({ ref: 'main' })).id, 'b-8');
  fake.set({ stdout: 'not json at all' });
  const r = await make(fake).start({ ref: 'main' });
  assert.equal(r.started, true);
  assert.equal(r.id, undefined);
  assert.match(r.error, /no build id/);
});

test('start: CLI error -> chyba with a redacted message, no retry (one process)', async () => {
  const fake = fakeEas({ stderr: `Error: invalid credentials ${TOKEN}\n`, code: 1 });
  const r = await make(fake).start({ ref: 'main' });
  assert.equal(r.started, false);
  assert.equal(r.outcome, 'chyba');
  assert.match(r.error, /exit code 1/);
  assert.ok(!r.error.includes(TOKEN));
  assert.ok(r.error.includes(REDACTED));
  assert.equal(fake.calls().length, 1);
});

test('start: output that carries the token (whole or a piece) is redacted', async () => {
  const fake = fakeEas({ stderr: `EXPO_TOKEN=${TOKEN} and a wrapped piece ${TOKEN.slice(5, 22)}\n`, code: 2 });
  const r = await make(fake).start({ ref: 'main' });
  assert.ok(!r.error.includes(TOKEN));
  assert.ok(!r.error.includes(TOKEN.slice(5, 22)));
  const a = make(fake);
  assert.ok(!a.redact(`x ${REDACTION_PROBE}`).includes(REDACTION_PROBE));
  assert.ok(!a.redact(`failed with ${TOKEN}`).includes(TOKEN));
});

test('start: missing token variable, a placeholder projectId and a bad ref / labels are refused without a process', async () => {
  const fake = fakeEas();
  const noTok = createBuildEas({ config: config(), env: { PATH: process.env.PATH }, bin: fake.bin });
  assert.match((await noTok.start({ ref: 'main' })).error, /missing environment variable: EAS_TEST_TOKEN/);
  const ph = createBuildEas({ config: config({ ...OPTS, projectId: 'SET-EAS-PROJECT-ID' }), env: env(), bin: fake.bin });
  assert.match((await ph.start({ ref: 'main' })).error, /projectId/);
  assert.equal((await make(fake).start({ ref: 'main', labels: ['ok', 'a b'] })).outcome, 'chyba');
  assert.equal((await make(fake).start({ ref: '' })).outcome, 'chyba');
  assert.equal(fake.calls().length, 0);
});

test('injection: a hostile ref / workflow never reaches a shell - refused, or (at the runner level) passed as ONE argument', async () => {
  const fake = fakeEas();
  const evil = join(fake.dir, 'PWNED');
  for (const ref of [`main;touch ${evil}`, `$(touch ${evil})`, '--platform', '-x', 'main && id', 'a\nb']) assert.ok(parseRef(ref).error, ref);
  const r = await make(fake).start({ ref: `main;touch ${evil}`, workflow: `x;touch ${evil}` });
  assert.equal(r.outcome, 'chyba');
  assert.equal(fake.calls().length, 0);
  // The runner itself: shell metacharacters in an argument are ONE argument of the process, nothing is executed (a `shell: true` would run the touch).
  const res = await runEas({ args: ['build', `;touch ${evil}`, '$(touch x)'], token: TOKEN, tokenEnv: 'EAS_TEST_TOKEN', bin: fake.bin, timeoutMs: 10000, parentEnv: env() });
  assert.equal(res.ok, true);
  assert.deepEqual(fake.calls()[0].argv, ['build', `;touch ${evil}`, '$(touch x)']);
  assert.equal(existsSync(evil), false);
});

test('allowlist: a subcommand outside build / build:view is refused before a process starts', async () => {
  const fake = fakeEas();
  for (const sub of ['submit', 'login', 'update', 'build:cancel', 'BUILD', '']) {
    const res = await runEas({ args: [sub, '--json'], token: TOKEN, tokenEnv: 'EAS_TEST_TOKEN', bin: fake.bin, timeoutMs: 5000, parentEnv: env() });
    assert.equal(res.ok, false, sub);
    assert.match(res.reason, /allowlist|arguments/);
  }
  assert.equal((await runEas({ args: 'build', token: TOKEN, tokenEnv: 'X', bin: fake.bin })).ok, false);
  assert.equal(fake.calls().length, 0);
});

test('a missing binary or a timeout does not throw', async () => {
  const a = createBuildEas({ config: config(), env: env(), bin: '/nonexistent/eas-xyz' });
  const r = await a.start({ ref: 'main' });
  assert.equal(r.outcome, 'chyba');
  assert.ok(!JSON.stringify(r).includes(TOKEN));
  const res = await runEas({ args: ['build'], token: TOKEN, tokenEnv: 'EAS_TEST_TOKEN', bin: fakeEas().bin, timeoutMs: 1, parentEnv: env() });
  assert.equal(typeof res.ok, 'boolean');
});

test('status: maps EAS statuses to BUILD_STATES, keeps only an expo.dev url, unknown stays unknown', async () => {
  const fake = fakeEas();
  const a = make(fake);
  const cases = { NEW: 'queued', IN_QUEUE: 'queued', IN_PROGRESS: 'building', FINISHED: 'finished', ERRORED: 'failed', CANCELED: 'canceled', PENDING_CANCEL: 'canceled', WEIRD: 'unknown' };
  for (const [raw, state] of Object.entries(cases)) {
    fake.set({ stdout: JSON.stringify({ id: 'b-1', status: raw, buildDetailsPageUrl: 'https://expo.dev/accounts/a/projects/p/builds/b-1' }) });
    const r = await a.status({ id: 'b-1' });
    assert.equal(r.state, state, raw);
    if (state !== 'unknown' || raw === 'WEIRD') assert.equal(r.url, 'https://expo.dev/accounts/a/projects/p/builds/b-1');
  }
  assert.deepEqual(fake.calls()[0].argv, ['build:view', 'b-1', '--json']);
  fake.set({ stdout: JSON.stringify({ status: 'FINISHED', buildDetailsPageUrl: 'http://evil.example/x' }) });
  assert.deepEqual(await a.status({ id: 'b-1' }), { state: 'finished' });
  fake.set({ stdout: 'garbage' });
  assert.deepEqual(await a.status({ id: 'b-1' }), { state: 'unknown' });
});

test('status: bad id is refused (no option injection), CLI error is redacted, one process per call', async () => {
  const fake = fakeEas({ stderr: `boom ${TOKEN}`, code: 1 });
  const a = make(fake);
  for (const id of ['--json', '-x', 'a b', '../x', '', 5, undefined]) assert.equal((await a.status({ id })).state, 'unknown');
  assert.equal(fake.calls().length, 0);
  const r = await a.status({ id: 'b-1' });
  assert.equal(r.state, 'unknown');
  assert.ok(!r.error.includes(TOKEN));
  assert.equal(fake.calls().length, 1);
});

test('diagnose: reports every problem, names only; tokenEnv is a NAME; a missing variable is a warning', () => {
  const ids = (cfg, e = {}) => diagnose({ config: cfg, env: e }).map((f) => `${f.level}:${f.id}`);
  assert.deepEqual(ids({}), ['error:build-options']);
  assert.deepEqual(ids(config(), { EAS_TEST_TOKEN: TOKEN }), []);
  assert.deepEqual(ids(config()), ['warn:build-token-missing']);
  assert.ok(ids(config({ ...OPTS, projectId: 'SET-EAS-PROJECT-ID' }), { EAS_TEST_TOKEN: 'x' }).includes('error:build-project-id'));
  const all = ids(config({ tokenEnv: TOKEN, projectId: '', platform: 'all' }));
  for (const id of ['error:build-project-id', 'error:build-profile', 'error:build-platform', 'error:build-token-env']) assert.ok(all.includes(id), id);
  const msgs = JSON.stringify(diagnose({ config: config({ ...OPTS, tokenEnv: TOKEN }), env: {} }));
  assert.ok(!msgs.includes(TOKEN), 'a token written into tokenEnv is never echoed');
});

test('diagnose: messages come from the catalogs in en / cs / de', () => {
  const msg = (lang) => diagnose({ config: { project: { language: lang }, ...config({ ...OPTS, projectId: '' }) }, env: { EAS_TEST_TOKEN: 'x' } })[0].message;
  const [en, cs, de] = ['en', 'cs', 'de'].map(msg);
  assert.match(en, /not a valid project id/);
  assert.match(cs, /není platné ID projektu/);
  assert.match(de, /keine gültige Projekt-ID/);
  assert.ok(!en.startsWith('build-eas.'), 'no raw key');
});
