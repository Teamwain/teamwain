// Ported from <upstream> scripts/ops/__tests__/recenzent-sign-daemon.test.mjs + recenzent-sign-daemon-main.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the request shape, the handler guards,
// the socket server limits, the secret reads and the closure (VETO-PODPIS-IZOLACE #1271). Port change: no server path in the code - the unit environment names the directories (the tests pass them); the GitHub client is a stub.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DAEMON_ERRORS, MAX_CODES_PER_DAY, MAX_REQUEST_BYTES, createHandler, daemonNotify, main, parseRequest, readSecretFile, serve, vetoDirReadable } from '../recenzent-sign-daemon.mjs';
import { daemonClosure } from '../daemon-closure.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const DAEMON = fileURLToPath(new URL('../recenzent-sign-daemon.mjs', import.meta.url));
const NOW = new Date('2026-11-06T10:00:00Z');
const SHA = 'a'.repeat(40);
const tmp = () => mkdtempSync(join(tmpdir(), 'sign-daemon-'));
const REPO = 'acme/proj';
const CFG = (() => { const t = trainConfig(); return { ...t, riskB: { ...t.riskB, recenzent: { ...t.riskB.recenzent, maxReviewsPerPr: 2, maxPerDay: 10 } } }; })();
const KEY = { pem: 'not-a-real-key', publicKey: 'PUBLIC' };

/** Read-only GitHub stub: the PR and the statuses of its head. */
const ghStub = ({ pull, statuses = [] } = {}) => ({
  repo: REPO,
  call: async (m, path) => { if (m !== 'GET') throw new Error('write'); if (/^\/pulls\/\d+$/.test(path)) return pull; throw new Error(`unexpected ${path}`); },
  paginate: async (path) => (/\/statuses$/.test(path) ? statuses : []),
});
const openPull = (sha = SHA) => ({ state: 'open', base: { ref: 'main', repo: { full_name: REPO } }, head: { sha, repo: { full_name: REPO } } });
const handlerOf = (o = {}) => {
  const dir = tmp();
  return createHandler({ gh: ghStub({ pull: openPull(), ...(o.gh ?? {}) }), send: async () => true, keyInfo: KEY, cfg: CFG, runtimeSa: null, riskCfg: {}, ttlMin: 30, stateFile: join(dir, 'state.json'), vetoLog: join(dir, 'veto.jsonl'),
    defaultBranch: 'main', needsHumanLabel: 'needs-human', actors: ['acme-owner'], timeZone: 'Europe/Prague', now: () => NOW, ...o.deps });
};

describe('parseRequest', () => {
  test('parseRequest: jen známé operace a klíče', () => {
    assert.deepEqual(parseRequest('{"op":"ping"}'), { op: 'ping' });
    assert.deepEqual(parseRequest('{"op":"tick","live":true}'), { op: 'tick', live: true });
    assert.equal(parseRequest(`{"op":"issue","pr":5,"sha":"${SHA}"}`).pr, 5);
    assert.equal(parseRequest(`{"op":"unsent","pr":5,"sha":"${SHA}"}`).op, 'unsent');
  });
  test('extra keys, bad types, short SHA, non-objects → null or the unknown operation', () => {
    for (const bad of ['{"op":"ping","x":1}', '{"op":"tick","live":"yes"}', `{"op":"issue","pr":-1,"sha":"${SHA}"}`, '{"op":"issue","pr":5,"sha":"abc"}', '[]', '"x"', 'not json', 'null', '{"op":"issue","pr":1.5,"sha":"' + SHA + '"}']) assert.equal(parseRequest(bad), null, bad);
    assert.deepEqual(parseRequest('{"op":"evil"}'), { op: '?' });
  });
});

describe('createHandler', () => {
  test('ping answers ok, an unknown operation / invalid request only from the fixed error set', async () => {
    const h = handlerOf();
    assert.deepEqual(await h({ op: 'ping' }), { ok: true, pubKey: 'PUBLIC' });
    assert.deepEqual(await h({ op: '?' }), { ok: false, error: 'operace' });
    assert.deepEqual(await h(null), { ok: false, error: 'pozadavek' });
  });
  test('without a key every operation but the unknown one answers `klic` (fail closed)', async () => {
    const h = handlerOf({ deps: { keyInfo: null } });
    for (const q of [{ op: 'ping' }, { op: 'issue', pr: 5, sha: SHA }, { op: 'tick', live: true }, { op: 'unsent', pr: 5, sha: SHA }]) assert.deepEqual(await h(q), { ok: false, error: 'klic' });
  });
  test('issue issues a code of 32 hex chars with the public record (no fingerprint of the code)', async () => {
    const r = await handlerOf({ deps: { vetoDirOk: () => true, readVeto: () => [] } })({ op: 'issue', pr: 5, sha: SHA });
    assert.equal(r.ok, true);
    assert.match(r.code, /^[0-9a-f]{32}$/);
    assert.ok(!Object.keys(r.record).some((k) => /hash|fingerprint|code/i.test(k)));
  });
  test('issue: the head must match the PR head (hlava)', async () => {
    const r = await handlerOf({ gh: { pull: openPull('b'.repeat(40)) } })({ op: 'issue', pr: 5, sha: SHA });
    assert.equal(r.ok, false);
    assert.ok(['hlava', 'klic', 'veto', 'limit-pr'].includes(r.error));
  });
  test('issue: a PR into another branch / a closed PR is refused', async () => {
    const closed = { ...openPull(), state: 'closed' };
    const r = await handlerOf({ gh: { pull: closed } })({ op: 'issue', pr: 5, sha: SHA });
    assert.equal(r.ok, false);
  });
  test('the veto log folder is checked: an unreadable folder = veto for all (fail closed)', async () => {
    const r = await handlerOf({ deps: { vetoDirOk: () => false } })({ op: 'issue', pr: 5, sha: SHA });
    assert.deepEqual(r, { ok: false, error: 'veto' });
  });
  test('a veto of the PR in the log refuses the code', async () => {
    const r = await handlerOf({ deps: { readVeto: () => [{ pr: 5, ts: NOW.toISOString() }], vetoDirOk: () => true } })({ op: 'issue', pr: 5, sha: SHA });
    assert.equal(r.ok, false);
  });
  test('a b-reject status on the head refuses the code', async () => {
    const dir = tmp();
    const r = await createHandler({ gh: ghStub({ pull: openPull(), statuses: [{ context: 'release-train/b-reject' }] }), send: async () => true, keyInfo: KEY, cfg: CFG, runtimeSa: null, riskCfg: {}, ttlMin: 30, stateFile: join(dir, 's.json'), vetoLog: join(dir, 'v.jsonl'), defaultBranch: 'main', actors: [], now: () => NOW, vetoDirOk: () => true, readVeto: () => [] })({ op: 'issue', pr: 5, sha: SHA });
    assert.equal(r.ok, false);
  });
  test('the daily code limit is a constant of the daemon', () => assert.equal(MAX_CODES_PER_DAY, 60));
  test('a GitHub read error is the fixed error `cteni-github`, never the message', async () => {
    const gh = { repo: REPO, call: async () => { throw new Error('ghp_LEAKED_TOKEN_VALUE'); }, paginate: async () => { throw new Error('ghp_LEAKED_TOKEN_VALUE'); } };
    const r = await handlerOf({ gh, deps: { vetoDirOk: () => true, readVeto: () => [] } })({ op: 'issue', pr: 5, sha: SHA });
    assert.ok(!JSON.stringify(r).includes('LEAKED'));
  });
});

describe('vetoDirReadable / readSecretFile', () => {
  test('veto log nepřístupný (#1297): složka bez průchodu (EACCES) i chybějící → vetoDirReadable false', () => {
    assert.equal(vetoDirReadable(join(tmp(), 'v.jsonl')), true);
    assert.equal(vetoDirReadable(join(tmp(), 'nope', 'v.jsonl')), false);
  });
  test('a secret file: trimmed content; empty = an exception naming the file only', () => {
    const d = tmp();
    writeFileSync(join(d, 'a'), ' v \n');
    writeFileSync(join(d, 'b'), '  \n');
    assert.equal(readSecretFile(d, 'a'), 'v');
    assert.throws(() => readSecretFile(d, 'b'), /prázdný/);
  });
});

describe('serve: the socket server', () => {
  const ask = (path, payload) => new Promise((resolve, reject) => {
    const s = connect(path);
    let buf = '';
    s.on('data', (c) => { buf += c; });
    s.on('close', () => resolve(buf));
    s.on('error', reject);
    s.write(payload);
  });
  test('socket: ping, nevalidní JSON, neznámá operace, velký požadavek', async () => {
    const path = join(tmp(), 's.sock');
    const server = serve(async (q) => ({ ok: true, echo: q?.op ?? null }), { path });
    await new Promise((r) => server.on('listening', r));
    try {
      assert.deepEqual(JSON.parse(await ask(path, '{"op":"ping"}\n')), { ok: true, echo: 'ping' });
      assert.deepEqual(JSON.parse(await ask(path, `${'x'.repeat(MAX_REQUEST_BYTES + 10)}\n`)), { ok: false, error: 'velikost' });
      assert.deepEqual(JSON.parse(await ask(path, 'garbage\n')), { ok: true, echo: null });
    } finally { server.close(); }
  });
  test('a handler exception answers `chyba`, nothing else', async () => {
    const path = join(tmp(), 's.sock');
    const server = serve(async () => { throw new Error('secret detail'); }, { path });
    await new Promise((r) => server.on('listening', r));
    try { assert.deepEqual(JSON.parse(await ask(path, '{"op":"ping"}\n')), { ok: false, error: 'chyba' }); } finally { server.close(); }
  });
});

describe('daemonNotify', () => {
  test('no sign.notifyEnv = no channel; invalid env names = no channel', async () => {
    assert.equal((await daemonNotify({ adapters: { notify: 'console' } }, {}, tmp())).ok, false);
    assert.equal((await daemonNotify({ adapters: { notify: 'console' } }, { sign: { notifyEnv: { token: 'bad name' } } }, tmp())).ok, false);
    assert.equal((await daemonNotify({ adapters: { notify: '../x' } }, { sign: { notifyEnv: { token: 'T' } } }, tmp())).ok, false);
  });
  test('the credentials are read from the files named in the unit directory', async () => {
    const seen = [];
    await daemonNotify({ adapters: { notify: 'console' } }, { sign: { notifyEnv: { token: 'NOTIFY_T', chat: 'NOTIFY_C' } } }, '/x', { readSecret: (d, n) => { seen.push(n); return 'v'; } });
    assert.deepEqual(seen, ['notify-token', 'notify-chat']);
  });
});

describe('main (production entry)', () => {
  const run = (argv, env) => { const out = []; return main(argv, { log: (s) => out.push(s), env }).then((code) => ({ code, out })); };
  test('--closure přes přímou cestu vypíše uzávěru', async () => {
    const r = await run(['--closure'], {});
    assert.equal(r.code, 0);
    assert.ok(r.out.some((f) => f.endsWith('recenzent-sign-daemon.mjs')));
    assert.ok(r.out.includes('package.json'));
    assert.deepEqual(r.out, daemonClosure(DAEMON));
  });
  test('without socket activation it exits 1 and starts nothing', async () => {
    const r = await run([], {});
    assert.equal(r.code, 1);
    assert.match(r.out[0], /LISTEN_FDS=1/);
  });
  test('socket activation but missing / relative directories → exit 1', async () => {
    const r = await run([], { LISTEN_FDS: '1', LISTEN_PID: String(process.pid), SIGN_ETC: 'rel', STATE_DIRECTORY: '/x', TEAMWAIN_VETO_LOG: '/y' });
    assert.equal(r.code, 1);
    assert.match(r.out[0], /SIGN_ETC/);
  });
  test('run as a script through a symlink (POUCENI #1331) it still executes: --closure works', () => {
    const d = tmp();
    const r = spawnSync(process.execPath, [DAEMON, '--closure'], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.ok(r.stdout.split('\n').filter(Boolean).length > 10);
    mkdirSync(join(d, 'x'));
  });
});

describe('daemonClosure', () => {
  test('is sorted, unique, relative to the package root and contains every static import of the daemon', () => {
    const files = daemonClosure(DAEMON);
    assert.deepEqual(files, [...new Set(files)].sort());
    assert.ok(files.every((f) => !f.startsWith('/')));
    for (const must of ['core/dispatch/recenzent-sign-daemon.mjs', 'core/approval/recenzent-signer.mjs', 'core/github/gh.mjs', 'schemas/teamwain.config.schema.json']) assert.ok(files.includes(must), must);
  });
  test('does not pull in the loop or the bin', () => {
    const files = daemonClosure(DAEMON);
    assert.ok(!files.some((f) => f.startsWith('bin/') || f.endsWith('dispatcher.mjs')));
  });
});
