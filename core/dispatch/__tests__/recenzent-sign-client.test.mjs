// Ported from <upstream> scripts/ops/__tests__/recenzent-sign-client.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the signing daemon itself is not part of the port (it is a server
// service), so the test talks to a FAKE daemon that speaks the same line protocol (ping / issue / unsent / tick) from a child process (the sync helpers block the event loop of the test).
// The socket path is a parameter / TEAMWAIN_SIGN_SOCKET; the key never goes through the Dispatcher (the daemon owns it). No network: a unix socket in a temporary directory.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, publicKeyOf } from '#core/approval/recenzent-sign.mjs';
import { codeBook, defaultDaemon, loadCodeState, mirrorRecords, signerReady, tickSign } from '../dispatch-sign.mjs';
import { DEFAULT_SOCKET, SOCKET_ENV, daemonClient, issueSync, ping, pingSync, request, socketPath, tick } from '../recenzent-sign-client.mjs';

const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const PUB = publicKeyOf(PEM);
const TRAIN = { riskB: { mode: 'veto', vetoMin: 50, vetoNight: true, recenzent: { publicKey: '', maxReviewsPerPr: 3, maxPerDay: 10 } } };
const CFG = { ...TRAIN, riskB: { ...TRAIN.riskB, recenzent: { ...TRAIN.riskB.recenzent, publicKey: PUB } } };
const REPO = 'acme/proj';
const SHA = 'a'.repeat(40);
const CODE = '0123456789abcdef0123456789abcdef';
const T0 = new Date('2026-11-06T10:00:00Z');
const tmp = (p) => join(mkdtempSync(join(tmpdir(), 'tov-signc-')), p);

// The fake daemon: one JSON line in, one JSON line out. `issue` answers with a fixed code and the record (no hash), `tick` with one status and the records it keeps.
const CHILD = `
import { createServer } from 'node:net';
import { appendFileSync } from 'node:fs';
const a = JSON.parse(process.argv[1]);
const records = [];
const iso = (m) => new Date(Date.parse(a.t0) + m * 60000).toISOString();
const server = createServer((sock) => {
  sock.setEncoding('utf8');
  let buf = '';
  sock.on('data', (d) => {
    buf += d;
    const nl = buf.indexOf('\\n');
    if (nl < 0) return;
    const q = JSON.parse(buf.slice(0, nl));
    let r = { ok: false, error: 'op' };
    if (q.op === 'ping') r = { ok: true, pubKey: a.pub };
    if (q.op === 'issue') { const rec = { pr: q.pr, sha: q.sha, state: 'issued', issuedAt: iso(0), expiresAt: iso(120) }; records.push(rec); r = { ok: true, code: a.code, record: rec }; }
    if (q.op === 'unsent') { r = { ok: true }; }
    if (q.op === 'tick') {
      if (q.live) { for (const x of records) x.state = 'signed'; appendFileSync(a.sent, 'veto-message\\n'); }
      r = { ok: true, statuses: q.live ? [{ sha: a.sha, state: 'success', context: a.context, description: 'podpis', target_url: 'https://github.com/' + a.repo + '/pull/42' }] : [], lines: ['podpis OK'], records };
    }
    sock.end(JSON.stringify(r) + '\\n');
  });
});
server.listen(a.sock, () => process.stdout.write('ready\\n'));
`;
const files = { sent: tmp('sent.jsonl') };
const sentCount = () => { try { return readFileSync(files.sent, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
let child;
let sockPath;

before(async () => {
  sockPath = tmp('sock');
  const args = { sock: sockPath, pub: PUB, code: CODE, sha: SHA, repo: REPO, context: RECENZENT_CONTEXT, t0: T0.toISOString(), sent: files.sent };
  child = spawn(process.execPath, ['--input-type=module', '-e', CHILD, JSON.stringify(args)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', (c) => reject(new Error(`daemon exited ${c}`))); });
});
after(() => { child?.kill(); });

describe('režim démona — celý tok přes socket', () => {
  test('signerReady přes ping; issueSync vydá kód, Dispečer drží jen zrcadlo; tickSign zapíše vrácený podpis statusWriterem', async () => {
    const daemon = daemonClient(sockPath);
    assert.deepEqual(await ping({ path: sockPath }), { ok: true, pubKey: PUB });
    assert.equal(pingSync(sockPath).pubKey, PUB);
    const ready = signerReady(tmp('nic.pem'), CFG, { daemon });
    assert.equal(ready.ok, true, ready.reason);
    assert.equal(ready.daemon, true);
    assert.equal(ready.keyInfo, undefined, 'Dispečer klíč nemá');
    assert.equal(signerReady(tmp('nic.pem'), TRAIN, { daemon }).ok, false, 'veřejný klíč v masteru nesedí → nepřipraveno');

    const file = tmp('mirror.json');
    const book = codeBook({ file, loaded: loadCodeState(file), ready: true, now: T0, train: CFG, ttlMin: 120, daemon });
    const code = book.issue(42, SHA);
    assert.match(code, /^[0-9a-f]{32}$/);
    const mirror = readFileSync(file, 'utf8');
    assert.ok(!mirror.includes('codeHash') && !mirror.includes(code), 'zrcadlo bez otisku a kódu');
    assert.equal(book.pending(42, SHA), true);
    assert.throws(() => book.issue(42, SHA), /čeká/);

    const clock = new Date(T0.getTime() + 10 * 60_000);
    const posts = [];
    const client = { repo: REPO, call: async (m, p, b) => { posts.push({ m, p, ...b }); return b; } };
    const notify = { ok: true, send: async () => ({ sent: true }) };
    const r = await tickSign({ client, train: CFG, runtimeSa: {}, riskCfg: {}, now: clock, live: true, ready, loaded: loadCodeState(file), notify, file, daemon });
    assert.equal(sentCount(), 1, 'zprávu veta poslal démon');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].p, `/statuses/${SHA}`);
    assert.equal(posts[0].context, RECENZENT_CONTEXT);
    assert.equal(posts[0].state, 'success');
    assert.match(r.lines.join('\n'), /podpis přes démona/);
    assert.equal(loadCodeState(file).state.records[0].state, 'signed');
    assert.ok(!r.lines.join('\n').includes(code));
  });

  test('tick live:false přes socket nic nevrací k zápisu', async () => {
    const r = await tick({ live: false }, { path: sockPath });
    assert.equal(r.ok, true);
    assert.deepEqual(r.statuses, []);
  });

  test('mirrorRecords odmítne cizí tvar', () => {
    assert.throws(() => mirrorRecords([{ pr: 1, sha: 'x', state: 'issued', issuedAt: T0.toISOString(), expiresAt: T0.toISOString() }]));
    assert.throws(() => mirrorRecords([{ pr: 1, sha: SHA, state: 'hack', issuedAt: T0.toISOString(), expiresAt: T0.toISOString() }]));
    assert.throws(() => mirrorRecords(null));
  });
});

describe('fail closed: socket existuje, démon neodpovídá', () => {
  async function silent() {
    const p = tmp('silent.sock');
    const s = createServer((sock) => sock.end()); // přijme a zavře bez odpovědi
    s.listen(p);
    await new Promise((r) => s.once('listening', r));
    return { p, s };
  }
  test('signerReady nepřipraveno, codeBook nevydá, tickSign nic nezapíše', async () => {
    const { p, s } = await silent();
    try {
      const daemon = defaultDaemon(p);
      assert.ok(daemon, 'socket existuje → režim démona');
      const ready = signerReady(tmp('nic.pem'), CFG, { daemon });
      assert.equal(ready.ok, false);
      assert.equal(ready.daemon, true);
      const file = tmp('m.json');
      const book = codeBook({ file, loaded: loadCodeState(file), ready: true, now: T0, train: CFG, ttlMin: 120, daemon });
      assert.throws(() => book.issue(42, SHA), /démon kód nevydal/);
      assert.deepEqual(loadCodeState(file).state.records, [], 'nic se neuložilo');
      const client = { repo: REPO, call: async () => assert.fail('zápis na GitHub') };
      const r = await tickSign({ client, train: CFG, runtimeSa: {}, riskCfg: {}, now: T0, live: true, ready: { ok: true, daemon: true }, loaded: { ok: true, state: { records: [] } }, notify: { ok: true, send: async () => ({ sent: true }) }, file, daemon });
      assert.match(r.lines.join('\n'), /démon neodpověděl/);
      await assert.rejects(request({ op: 'ping' }, { path: p }), /bez odpovědi/);
      const notSock = tmp('plain');
      writeFileSync(notSock, '');
      await assert.rejects(request({ op: 'ping' }, { path: notSock }), /nedostupný/);
      assert.throws(() => issueSync({ pr: 0, sha: SHA }, p), /neplatné/);
    } finally { s.close(); }
  });

  test('socket neexistuje → dosavadní cesta (bez démona)', () => {
    assert.equal(defaultDaemon(tmp('neni.sock')), null);
    assert.equal(signerReady(tmp('nic.pem'), CFG, { daemon: null, readKey: () => ({ publicKey: PUB }) }).daemon, undefined);
  });
});

describe('socket path (new in the port: upstream hard-wires a server path)', () => {
  test('the environment overrides the default, nothing else is consulted; the default is a local file, not an address', () => {
    assert.equal(socketPath({}), DEFAULT_SOCKET);
    assert.equal(socketPath({ [SOCKET_ENV]: '/tmp/x.sock' }), '/tmp/x.sock');
    assert.ok(DEFAULT_SOCKET.startsWith('/') && !/:\/\//.test(DEFAULT_SOCKET));
  });
  test('the sync helper uses the path of the caller, not the global environment', () => {
    const prev = process.env[SOCKET_ENV];
    process.env[SOCKET_ENV] = tmp('wrong.sock');
    try { assert.equal(pingSync(sockPath).pubKey, PUB); } finally { if (prev === undefined) delete process.env[SOCKET_ENV]; else process.env[SOCKET_ENV] = prev; }
  });
});
