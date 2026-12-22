// Ported from <upstream> scripts/ops/__tests__/recenzent-sign-daemon.test.mjs + recenzent-sign-daemon-main.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - T2z-DOLADENI-PARITA-JMENA.
// VETO-PODPIS-IZOLACE (#1271): the handler of the signing daemon over a fake GitHub and a fake notify channel (the signing flow, the repeated delivery, the code issue), the socket over a temporary directory,
// the import scanner self-test and the symlink start. No network. Titles are the upstream ones (the parity tool matches them); the first half of the file (shape, guards) is recenzent-sign-daemon.test.mjs.
// Port change: the sample project's data (the train, the risk config, the service accounts), the owner is the fixture actor, the verdict path is the sample's endpoint (`src/svc/x.ts`);
// the closure is the import graph itself (daemon-closure.mjs), so the upstream equality test with a hand list is the SHAPE test "daemonClosure" in recenzent-sign-daemon.test.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, checkSigned, publicKeyOf } from '#core/approval/recenzent-sign.mjs';
import { codeMarker, issueCode } from '#core/approval/recenzent-code.mjs';
import { readSigningKey } from '#core/approval/recenzent-signer.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadCodeState, saveCodeState } from '../dispatch-sign.mjs';
import { TICK_TIMEOUT_MS, request } from '../recenzent-sign-client.mjs';
import { createHandler, parseRequest, serve, vetoDirReadable, MAX_CODES_PER_DAY, MAX_REQUEST_BYTES, MAX_SIGNS_PER_HOUR, PROCESS_TIMEOUT_MS } from '../recenzent-sign-daemon.mjs';
import { importGraph, packageRoot } from '../daemon-closure.mjs';
import { ACTORS, OWNER } from './work-helpers.mjs';

const ROOT = packageRoot();
const DAEMON = fileURLToPath(new URL('../recenzent-sign-daemon.mjs', import.meta.url));
const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const KEY = { pem: PEM, publicKey: publicKeyOf(PEM) };
const TRAIN = trainConfig();
const CFG = { ...TRAIN, riskB: { ...TRAIN.riskB, mode: 'veto', vetoMin: 50, vetoNight: true, recenzent: { maxFiles: 60, maxPatchChars: 400000, maxReviewsPerPr: 2, maxPerDay: 20, maxAgeDays: 7, signWaitMin: 60, publicKey: KEY.publicKey } } };
const RUNTIME_SA = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy/service-accounts.json'), 'utf8'));
const RISK = loadRisk(FIXTURE_PROJECT);
const REPO = 'acme/proj';
const SHA = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const EP = 'src/svc/x.ts'; // an endpoint file of the sample project (content scope + veto paths, outside the tap paths)
const T0 = new Date('2026-11-06T10:00:00Z');
const iso = (min) => new Date(T0.getTime() + min * 60_000).toISOString();
const at = (min) => () => new Date(T0.getTime() + min * 60_000);
const tmp = () => mkdtempSync(join(tmpdir(), 'sign-flow-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = { op: 'tick', live: true };

function fakeGh(sc) {
  const calls = [];
  const fail = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  return {
    repo: REPO,
    calls,
    async call(method, path) {
      calls.push(`${method} ${path}`);
      const m = path.match(/^\/pulls\/(\d+)$/);
      if (method === 'GET' && m && sc.pulls[m[1]]) return structuredClone(sc.pulls[m[1]]);
      throw fail(method === 'GET' ? 404 : 418);
    },
    async raw(method, path) {
      const m = path.match(/^\/contents\/(.+)\?ref=([0-9a-f]{40})$/);
      const v = m ? sc.contents[m[2]]?.[decodeURIComponent(m[1])] : undefined;
      return v === undefined ? { status: 404, ok: false, data: null } : { status: 200, ok: true, data: { encoding: 'base64', content: Buffer.from(v).toString('base64') } };
    },
    async paginate(path) {
      calls.push(`GET ${path}`);
      let m;
      if ((m = path.match(/^\/pulls\/(\d+)\/files$/))) return structuredClone(sc.files[m[1]] ?? []);
      if ((m = path.match(/^\/issues\/(\d+)\/comments$/))) return structuredClone(sc.comments[m[1]] ?? []);
      if ((m = path.match(/^\/commits\/([0-9a-f]{40})\/statuses$/))) return structuredClone(sc.statuses[m[1]] ?? []);
      throw fail(418);
    },
  };
}

const scenario = (over = {}) => ({
  pulls: { 42: { number: 42, state: 'open', title: 'T', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: BASE, ref: 'main', repo: { full_name: REPO } } } },
  files: { 42: [{ filename: EP, status: 'modified', patch: '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;' }] },
  comments: { 42: [] },
  contents: { [SHA]: { [EP]: 'export const f = onCall(() => 1);' }, [BASE]: { [EP]: 'export const f = onCall(() => 0);' } },
  statuses: {},
  ...over,
});

const verdict = (code, over = {}) => ({
  user: { login: OWNER }, performed_via_github_app: { slug: 'claude' }, created_at: iso(5), updated_at: iso(5),
  body: `## RECENZE — schváleno (B)\n<!-- recenzent:${SHA} -->\n${codeMarker(SHA, code)}`, ...over,
});

function setup({ sc = scenario(), send = async () => true, vetoLines = [], keyInfo = KEY, vetoDirOk } = {}) {
  const dir = tmp();
  const stateFile = join(dir, 'state.json');
  const vetoLog = join(dir, 'veto.jsonl');
  if (vetoLines.length) writeFileSync(vetoLog, vetoLines.map((l) => JSON.stringify(l)).join('\n'));
  const gh = fakeGh(sc);
  const events = [];
  let clock = at(0);
  const handle = createHandler({
    gh, keyInfo, cfg: CFG, runtimeSa: RUNTIME_SA, riskCfg: RISK, ttlMin: 120, stateFile, vetoLog, defaultBranch: 'main', needsHumanLabel: 'needs-human', actors: ACTORS, timeZone: 'Europe/Prague',
    now: () => clock(), ...(vetoDirOk ? { vetoDirOk } : {}), send: async (t) => { events.push({ send: t }); return send(t); },
  });
  return { sc, gh, events, handle, stateFile, setNow: (min) => { clock = at(min); } };
}

async function issueAndVerdict(s, over) {
  const r = await s.handle({ op: 'issue', pr: 42, sha: SHA });
  assert.equal(r.ok, true, r.error);
  s.sc.comments[42] = [verdict(r.code, over)];
  s.setNow(10);
  return r;
}

describe('démon — podpis', () => {
  test('platný tok: verdikt z aplikace claude → zpráva PŘED podpisem, podpis ověřitelný, kód nikde', async () => {
    const s = setup();
    const r = await issueAndVerdict(s);
    assert.equal(r.record.codeHash, undefined, 'the fingerprint of the code does not go to the Dispatcher');
    const t = await s.handle({ op: 'tick', live: true });
    assert.equal(t.ok, true);
    assert.equal(s.events.length, 1, 'the veto message is sent by the daemon');
    assert.equal(t.statuses.length, 1);
    const st = t.statuses[0];
    assert.equal(st.context, RECENZENT_CONTEXT);
    assert.equal(st.state, 'success');
    assert.equal(st.sha, SHA);
    const c = checkSigned([st], { repo: REPO, n: 42, sha: SHA, publicKey: KEY.publicKey, now: Math.floor(T0.getTime() / 1000) + 7200, maxAgeDays: 7, vetoMin: 50 });
    assert.equal(c.ok, true, c.reason);
    assert.ok(!s.gh.calls.some((x) => !x.startsWith('GET ')), 'the daemon does not write to GitHub');
    const all = JSON.stringify([t, readFileSync(s.stateFile, 'utf8'), s.events]);
    assert.ok(!all.includes(r.code), 'the code leaked');
    assert.ok(!all.includes('PRIVATE KEY'), 'the key leaked');
    assert.equal(t.records[0].state, 'signed');
  });

  test('verdikt přes PAT (bez performed_via_github_app) / jiná aplikace → odmítne (aplikace)', async () => {
    for (const over of [{ performed_via_github_app: undefined }, { performed_via_github_app: null }, { performed_via_github_app: { slug: 'cizi' } }]) {
      const s = setup();
      await issueAndVerdict(s, over);
      const t = await s.handle({ op: 'tick', live: true });
      assert.equal(s.events.length, 0, 'no message');
      assert.deepEqual(t.statuses.map((x) => `${x.state} ${x.description}`), ['failure Recenzent B ✗ aplikace']);
    }
  });

  test('chybí verdikt / editovaný / dva s kódem / cizí autor → nepodepíše', async () => {
    const s0 = setup();
    await s0.handle({ op: 'issue', pr: 42, sha: SHA });
    s0.setNow(10);
    const w = await s0.handle({ op: 'tick', live: true });
    assert.deepEqual(w.statuses, []);
    assert.match(w.lines.join('\n'), /čeká na verdikt/);
    const cases = [
      ['editovano', (code) => [verdict(code, { updated_at: iso(7) })]],
      ['kod-vice-komentaru', (code) => [verdict(code), verdict(code, { created_at: iso(6), updated_at: iso(6) })]],
      ['autor', (code) => [verdict(code, { user: { login: 'cizi' } })]],
    ];
    for (const [id, mk] of cases) {
      const s = setup();
      const r = await s.handle({ op: 'issue', pr: 42, sha: SHA });
      s.sc.comments[42] = mk(r.code);
      s.setNow(10);
      const t = await s.handle({ op: 'tick', live: true });
      assert.deepEqual(t.statuses.map((x) => x.description), [`Recenzent B ✗ ${id}`], id);
    }
  });

  test('zpráva kanálem neodeslána → žádný podpis, consumed-unsent', async () => {
    const s = setup({ send: async () => false });
    await issueAndVerdict(s);
    const t = await s.handle({ op: 'tick', live: true });
    assert.equal(t.statuses.filter((x) => x.state === 'success').length, 0);
    assert.equal(t.records[0].state, 'consumed-unsent');
  });

  test('kód vydaný mimo démona (otisk není ve stavu démona) → nic nepodepíše', async () => {
    const s = setup();
    const { code } = issueCode({ pr: 42, sha: SHA, now: T0, ttlMin: 120 });
    s.sc.comments[42] = [verdict(code)];
    s.setNow(10);
    const t = await s.handle({ op: 'tick', live: true });
    assert.deepEqual(t.statuses, []);
    assert.equal(s.events.length, 0);
  });

  test(`limit ${MAX_SIGNS_PER_HOUR} podpisů / h → nic nepodepíše`, async () => {
    const s = setup();
    const r = await issueAndVerdict(s);
    const st = loadCodeState(s.stateFile).state;
    for (let i = 0; i < MAX_SIGNS_PER_HOUR; i += 1) st.records.push({ pr: 1000 + i, sha: SHA, state: 'signed', issuedAt: iso(-30), expiresAt: iso(60), signedAt: iso(-5) });
    saveCodeState(s.stateFile, st);
    const t = await s.handle({ op: 'tick', live: true });
    assert.deepEqual(t.statuses, []);
    assert.equal(s.events.length, 0);
    assert.ok(r.code);
  });

  test('opakované doručení (#1297): ztracená odpověď → další tick vrátí týž status; po zápisu na hlavu, jiném statusu B nebo vypršení už ne', async () => {
    const s = setup();
    await issueAndVerdict(s);
    const t1 = await s.handle(LIVE); // the answer was "lost" - the Dispatcher did not write the status
    assert.equal(t1.statuses.length, 1);
    assert.deepEqual((await s.handle(LIVE)).statuses, t1.statuses);
    assert.equal(s.events.length, 1, 'the veto message only once');
    s.sc.statuses[SHA] = [{ context: RECENZENT_CONTEXT, state: 'success', description: t1.statuses[0].description }];
    assert.deepEqual((await s.handle(LIVE)).statuses, []);
    s.sc.statuses[SHA] = [];
    assert.deepEqual((await s.handle(LIVE)).statuses, [], 'delivered = the end');
    const o = setup();
    await issueAndVerdict(o);
    await o.handle(LIVE);
    o.sc.statuses[SHA] = [{ context: RECENZENT_CONTEXT, state: 'failure', description: 'Recenzent B ✗ veto' }];
    assert.deepEqual((await o.handle(LIVE)).statuses, [], 'another B status is not overwritten');
    const e = setup();
    await issueAndVerdict(e);
    await e.handle(LIVE);
    e.setNow(200);
    assert.deepEqual((await e.handle(LIVE)).statuses, [], 'after expiresAt no');
  });

  test('live:false → nic neodešle ani neuloží', async () => {
    const s = setup();
    await issueAndVerdict(s);
    const before = readFileSync(s.stateFile, 'utf8');
    const t = await s.handle({ op: 'tick', live: false });
    assert.deepEqual(t.statuses, []);
    assert.equal(s.events.length, 0);
    assert.equal(readFileSync(s.stateFile, 'utf8'), before);
  });
});

describe('démon — vydání kódu', () => {
  test('hlava z API ≠ sha / zavřené PR / b-reject na hlavě / veto v logu / čekající kód / denní limit → odmítne', async () => {
    const other = 'c'.repeat(40);
    assert.equal((await setup().handle({ op: 'issue', pr: 42, sha: other })).error, 'hlava');
    const closed = scenario();
    closed.pulls[42].state = 'closed';
    assert.equal((await setup({ sc: closed }).handle({ op: 'issue', pr: 42, sha: SHA })).error, 'pr-stav');
    assert.equal((await setup({ sc: scenario({ statuses: { [SHA]: [{ context: REJECT_CONTEXT, state: 'failure' }] } }) }).handle({ op: 'issue', pr: 42, sha: SHA })).error, 'b-reject');
    assert.equal((await setup({ vetoLines: [{ ts: iso(-1), since: iso(-1), pr: 42, written: [], unwritten: [] }] }).handle({ op: 'issue', pr: 42, sha: SHA })).error, 'veto');
    assert.equal((await setup({ vetoDirOk: () => false }).handle({ op: 'issue', pr: 42, sha: SHA })).error, 'veto', 'an inaccessible veto log = fail closed');
    const s = setup();
    assert.equal((await s.handle({ op: 'issue', pr: 42, sha: SHA })).ok, true);
    assert.equal((await s.handle({ op: 'issue', pr: 42, sha: SHA })).error, 'ceka');
    const full = setup();
    const st = { records: Array.from({ length: MAX_CODES_PER_DAY }, (_, i) => ({ pr: 2000 + i, sha: SHA, state: 'failed', issuedAt: iso(-60), expiresAt: iso(60) })) };
    saveCodeState(full.stateFile, st);
    assert.equal((await full.handle({ op: 'issue', pr: 42, sha: SHA })).error, 'limit-kodu');
  });

  test('veto log nepřístupný (#1297): složka bez průchodu (EACCES) i chybějící → vetoDirReadable false', () => {
    const eacces = () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); };
    assert.equal(vetoDirReadable('/var/lib/dispatch/veto.jsonl', eacces), false);
    assert.equal(vetoDirReadable(join(tmp(), 'neni', 'veto.jsonl')), false);
    assert.equal(vetoDirReadable(join(tmp(), 'veto.jsonl')), true);
  });

  test('unsent zneplatní vydaný kód; bez klíče jen chyba klic', async () => {
    const s = setup();
    await s.handle({ op: 'issue', pr: 42, sha: SHA });
    assert.deepEqual(await s.handle({ op: 'unsent', pr: 42, sha: SHA }), { ok: true, changed: true });
    assert.equal(loadCodeState(s.stateFile).state.records[0].state, 'unsent');
    const nokey = setup({ keyInfo: null });
    assert.equal((await nokey.handle({ op: 'issue', pr: 42, sha: SHA })).error, 'klic');
    assert.equal((await nokey.handle({ op: 'ping' })).error, 'klic');
  });
});

describe('démon — socket a protokol', () => {
  test('readSigningKey: démon čte klíč 0400 jen s volbou mode; výchozí 600 beze změny; jiný režim = výjimka', () => {
    // port: the signer refuses a symlink (lstatSync is required) and reads through one descriptor; the fake file system answers all of it
    const st = (mode) => ({ lstatSync: () => ({ isSymbolicLink: () => false }), openSync: () => 3, fstatSync: () => ({ isFile: () => true, mode: 0o100000 | mode, uid: 7 }), closeSync: () => {}, readFileSync: () => PEM });
    assert.equal(readSigningKey('/k', { uid: 7, fs: st(0o400), mode: 0o400 }).publicKey, KEY.publicKey);
    assert.throws(() => readSigningKey('/k', { uid: 7, fs: st(0o400) }), /očekáván 600/);
    assert.throws(() => readSigningKey('/k', { uid: 7, fs: st(0o644), mode: 0o644 }), /nepovolený/);
  });

  test('socket: ping, nevalidní JSON, neznámá operace, velký požadavek', async () => {
    const s = setup();
    const path = join(tmp(), 'sock');
    const server = serve(s.handle, { path });
    await new Promise((r) => server.once('listening', r));
    try {
      assert.deepEqual(await request({ op: 'ping' }, { path }), { ok: true, pubKey: KEY.publicKey });
      assert.equal((await request({ op: 'smaz' }, { path })).error, 'operace');
      assert.equal((await request({ op: 'issue', pr: 'x' }, { path })).error, 'pozadavek');
      assert.equal((await request({ op: 'ping', pad: 'x'.repeat(MAX_REQUEST_BYTES) }, { path })).error, 'velikost');
    } finally { server.close(); }
    assert.deepEqual(parseRequest('{"op":"ping"}'), { op: 'ping' });
  });

  test('socket (#1297): zpracování delší než timeout čtení → odpověď dojde; ztracenou odpověď ticku vrátí další tick', async () => {
    assert.ok(TICK_TIMEOUT_MS > PROCESS_TIMEOUT_MS, 'the client waits for the tick longer than the daemon processes');
    const path = join(tmp(), 'sock');
    const slow = serve(async () => { await sleep(150); return { ok: true }; }, { path }, { requestMs: 50, processMs: 2000 });
    await new Promise((r) => slow.once('listening', r));
    try { assert.deepEqual(await request({ op: 'ping' }, { path, timeoutMs: 2000 }), { ok: true }); } finally { slow.close(); }
    const s = setup({ send: async () => { await sleep(200); return true; } });
    await issueAndVerdict(s);
    const p2 = join(tmp(), 'sock');
    const server = serve(s.handle, { path: p2 }, { processMs: 50 });
    await new Promise((r) => server.once('listening', r));
    try { await assert.rejects(request(LIVE, { path: p2, timeoutMs: 2000 })); } finally { server.close(); }
    const again = await s.handle(LIVE); // waits in the queue behind the lost tick
    assert.deepEqual(again.statuses.map((x) => `${x.state} ${x.sha}`), [`success ${SHA}`]);
    assert.equal(s.events.length, 1);
  });
});

describe('uzávěra démona', () => {
  test('sebetest skeneru na syntetickém vstupu (záludnost 24)', () => {
    // port: the scanner is importGraph (daemon-closure.mjs) over a synthetic package tree - relative, alias, multi-line, side-effect imports and imports only in comments / strings
    const root = tmp();
    for (const [f, src] of Object.entries({
      'core/entry.mjs': "import { a } from './x.mjs';\nexport { b } from '../core/y.mjs';\nimport './z.mjs';\nimport fs from 'node:fs';\n// import { c } from './skip.mjs' v komentáři\n/* import './skip2.mjs'; */\nconst s = \"from './ne.mjs'\";",
      'core/x.mjs': "import {\n  a,\n  b,\n} from '#core/multi.mjs';\nexport const x = 1;",
      'core/y.mjs': 'export const y = 1;', 'core/z.mjs': 'export const z = 1;', 'core/multi.mjs': 'export const a = 1; export const b = 2;',
      'core/skip.mjs': 'export const skip = 1;', 'core/skip2.mjs': 'export const skip2 = 1;', 'core/ne.mjs': 'export const ne = 1;',
    })) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), src); }
    assert.deepEqual(importGraph([join(root, 'core/entry.mjs')], root), ['core/entry.mjs', 'core/multi.mjs', 'core/x.mjs', 'core/y.mjs', 'core/z.mjs']);
    writeFileSync(join(root, 'core/z.mjs'), "import './gone.mjs';");
    assert.throws(() => importGraph([join(root, 'core/entry.mjs')], root), /missing file core\/gone\.mjs/, 'a missing file is an error (fail closed)');
  });

  test('README opisuje uzávěru', () => {
    // port: the closure is not listed by hand - the README of the server template describes the verification of the closure against the blob ids and install.sh computes the list with `--closure`
    const dir = join(ROOT, 'templates', 'server', 'dispatcher');
    assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /ověří uzávěru démona proti blob id/);
    assert.match(readFileSync(join(dir, 'install.sh'), 'utf8'), /--closure/);
    assert.ok(existsSync(join(ROOT, 'core', 'dispatch', 'daemon-closure.mjs')));
  });
});

describe('start přes symlink (POUCENI #1331)', () => {
  const run = (script) => spawnSync(process.execPath, [script, '--closure'], { encoding: 'utf8', timeout: 20000 });
  test('--closure přes symlink current vypíše stejnou uzávěru', () => {
    const d = tmp();
    try {
      symlinkSync(ROOT, join(d, 'current'));
      const viaLink = run(join(d, 'current', 'core', 'dispatch', 'recenzent-sign-daemon.mjs'));
      const direct = run(DAEMON);
      assert.equal(direct.status, 0);
      assert.equal(viaLink.status, 0, viaLink.stderr);
      assert.ok(viaLink.stdout.includes('core/dispatch/recenzent-sign-daemon.mjs'));
      assert.equal(viaLink.stdout, direct.stdout);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
