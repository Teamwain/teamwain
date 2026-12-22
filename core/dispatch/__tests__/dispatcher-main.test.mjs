// Ported from <upstream> scripts/ops/__tests__/dispatcher.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the `main` groups: the subcommands, the fail-closed GitHub read, shadow `stav`,
// the mode file and the GitHub token guards (T2l5). Port change: the GitHub client is the in-memory fake, the project is the sample project, the Routine start is the sessions adapter stub.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, SUBCOMMANDS, USAGE, stageAlert } from '../dispatcher.mjs';
import { readMode, readGithubToken, redactLine, fireVia, readinessOf, mtimeOf, readJson } from '../dispatcher-io.mjs';
import { serverPaths, loadDispatcherContext, sessionsCheck } from '../dispatcher-context.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { repair } from './work-helpers.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'dispatch-main-'));
const sessions = (log = []) => ({ fire: async (a) => { log.push(a); return { fired: true, id: 's1', http: 200 }; } });
const notify = { ok: true, send: async () => ({ sent: true }) };
/** The sample project's context with the upstream PR repair data and every state file in a temp dir (the fixture tree is never written). */
const ctxIn = (dir) => { const c = loadDispatcherContext(FIXTURE_PROJECT, { repair }); for (const k of Object.keys(c.files)) c.files[k] = join(dir, `${k}.json`); return c; };
const run = async (argv, deps = {}) => {
  const out = [];
  const dir = tmp();
  const code = await main(argv, { root: FIXTURE_PROJECT, write: (s) => out.push(s), env: {}, deps: { ctx: deps.ctx ?? ctxIn(dir), adapters: { notify: { send: async () => ({ sent: true }) }, sessions: sessions() }, check: () => ({ ok: true }), daemon: null, ...deps, ...(deps.ledger === false ? {} : {}) } });
  rmSync(dir, { recursive: true, force: true });
  return { code, out: out.join('\n') };
};
const goodClient = () => ghClient({ token: 't', repo: 'acme/proj', fetchImpl: fakeGithub({}).fetchImpl, retries: 0 });
const badClient = () => ghClient({ token: 'ghp_SECRETVALUE123', repo: 'acme/proj', fetchImpl: async () => new Response('{}', { status: 500 }), retries: 0 });

describe('main: arguments', () => {
  test('an unknown subcommand prints the usage and exits 1', async () => {
    const r = await run(['nope']);
    assert.equal(r.code, 1);
    assert.equal(r.out, USAGE);
  });
  test('a bad --now is an error, not a guess', async () => {
    const r = await run(['stav', '--now', 'not-a-date']);
    assert.equal(r.code, 1);
    assert.match(r.out, /--now: neplatný čas/);
  });
  test('the subcommands are tick, stav, selftest and the command-channel pass', () => assert.deepEqual([...SUBCOMMANDS], ['tick', 'stav', 'selftest', 'bot']));
});

describe('main: fail closed', () => {
  test('a failed GitHub read = exit 1, nothing started, the token never in the output', async () => {
    const log = [];
    const r = await run(['tick', '--ledger', join(tmp(), 'l.jsonl')], { makeClient: badClient, adapters: { notify: { send: async () => ({ sent: true }) }, sessions: sessions(log) } });
    assert.equal(r.code, 1);
    assert.match(r.out, /čtení GitHubu selhalo — v ticku se nic nespouští/);
    assert.ok(!r.out.includes('SECRETVALUE'));
    assert.equal(log.length, 0);
  });
  test('a missing GitHub token path is a fail-closed error (no client is built)', async () => {
    const r = await run(['stav']);
    assert.equal(r.code, 1);
    assert.match(r.out, /githubToken is not set/);
  });
});

describe('main: stav is read only', () => {
  test('stav over an empty repo: exit 0, the state text, no start', async () => {
    const log = [];
    const r = await run(['stav', '--ledger', join(tmp(), 'l.jsonl')], { makeClient: goodClient, adapters: { notify: { send: async () => ({ sent: true }) }, sessions: sessions(log) } });
    assert.equal(r.code, 0);
    assert.match(r.out, /Teamwain: režim shadow/);
    assert.equal(log.length, 0);
  });
  test('tick in shadow (no mode file) starts nothing', async () => {
    const log = [];
    const r = await run(['tick', '--ledger', join(tmp(), 'l.jsonl')], { makeClient: goodClient, adapters: { notify: { send: async () => ({ sent: true }) }, sessions: sessions(log) }, writer: () => ({ ok: false }) });
    assert.equal(log.length, 0);
    assert.ok([0, 1].includes(r.code));
  });
});

describe('mode file and token guards', () => {
  test('only exactly `live` is live', () => {
    const f = join(tmp(), 'mode');
    for (const [content, expected] of [['live\n', 'live'], ['live', 'live'], ['LIVE', 'shadow'], ['livee', 'shadow'], ['', 'shadow'], ['shadow', 'shadow']]) { writeFileSync(f, content); assert.equal(readMode(f), expected, content); }
    assert.equal(readMode(join(tmp(), 'missing')), 'shadow');
    assert.equal(readMode(undefined), 'shadow');
  });
  test('the GitHub token must be mode 600 and owned by the process user', () => {
    const f = join(tmp(), 'tok');
    writeFileSync(f, ' value \n');
    chmodSync(f, 0o644);
    assert.throws(() => readGithubToken(f), /režim 644, očekáván 600/);
    chmodSync(f, 0o600);
    assert.equal(readGithubToken(f), 'value');
    assert.throws(() => readGithubToken(f, { uid: process.getuid() + 1 }), /nepatří uživateli/);
    assert.throws(() => readGithubToken(undefined), /not set/);
  });
  test('a symlinked state file is never followed', () => {
    const d = tmp();
    writeFileSync(join(d, 'real.json'), '{"a":1}');
    symlinkSync(join(d, 'real.json'), join(d, 'link.json'));
    assert.deepEqual(readJson(join(d, 'real.json')), { a: 1 });
    assert.throws(() => readJson(join(d, 'link.json')));
    assert.deepEqual(readJson(join(d, 'missing.json')), {});
    assert.equal(mtimeOf(join(d, 'none')), null);
  });
});

describe('fireVia / readinessOf / redactLine', () => {
  test('payload is `#N` or `#N kod:<code>`, never anything else', async () => {
    const log = [];
    await fireVia(sessions(log), 'recenzent-a', 7);
    await fireVia(sessions(log), 'recenzent-b', 8, { kod: 'a'.repeat(32) });
    assert.deepEqual(log.map((x) => x.payload), ['#7', `#8 kod:${'a'.repeat(32)}`]);
  });
  test('an adapter exception is a ledger result without a token in it', async () => {
    const r = await fireVia({ fire: async () => { throw new Error('boom sk-ant-SECRET1 ghp_ABC123'); } }, 'x', 1);
    assert.equal(r.vysledek, 'chyba');
    assert.equal(r.http, 0);
    assert.ok(!/SECRET1|ABC123/.test(r.error));
  });
  test('a readiness error blocks the Routine; no probe = ready', () => {
    assert.deepEqual(readinessOf(() => ({ error: 'no token sk-ant-XYZ' }), { tokenMtime: 'T' })('r'), { ok: false, reason: 'no token [redacted]', tokenMtime: 'T' });
    assert.deepEqual(readinessOf(undefined)('r'), { ok: true, tokenMtime: null });
  });
  test('redactLine hides tokens', () => assert.equal(redactLine('a github_pat_AB_12 b ghs_Q1'), 'a [redacted] b [redacted]'));
  test('stageAlert: only ⛔ is an alert kind', () => { assert.equal(stageAlert('⛔'), 'tokeny-stop'); assert.equal(stageAlert('🔴'), null); });
});

describe('context: server paths and sessions probe', () => {
  test('serverPaths keeps only known absolute keys', () => {
    assert.deepEqual(serverPaths({ mode: '/srv/x/mode' }), { mode: '/srv/x/mode' });
    assert.deepEqual(serverPaths(undefined), {});
    assert.throws(() => serverPaths({ mode: 'relative' }), /absolute path/);
    assert.throws(() => serverPaths({ mode: '/a/../b' }), /absolute path/);
    assert.throws(() => serverPaths({ other: '/a' }), /not a known key/);
    assert.throws(() => serverPaths([]), /must be an object/);
  });
  test('the sample project context loads with the loop files', () => {
    const c = loadDispatcherContext(FIXTURE_PROJECT);
    assert.equal(c.cfg.repo, c.config.project.repo);
    for (const k of ['ledger', 'metrics', 'control', 'signState', 'vetoLog', 'watch']) assert.equal(typeof c.files[k], 'string');
  });
  test('the sessions probe: `none` = nothing is ready', async () => {
    const check = await sessionsCheck({ adapters: { sessions: 'none' } });
    assert.match(check('r').error, /nothing can be started/);
  });
});
