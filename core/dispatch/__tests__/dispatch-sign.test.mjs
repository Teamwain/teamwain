// Ported from <upstream> scripts/ops/__tests__/dispatch-sign.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l4): the chat-bot goes through the notify channel (`pollStep` with a fake `notify`,
// the sender authorisation is the adapter's: the bot test of the notify adapter, bot.test.mjs), the owner is `actors`, the branch / label are parameters, the daemon client is passed in. The tests that drive `runTick` / `main` /
// `loadSnapshot` of dispatcher.mjs (the loop) belong to #117 and are listed in docs/testy-parita-vynechano.json. No network, no socket (the daemon is a plain object).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSigningKey, signPhase } from '#core/approval/recenzent-signer.mjs';
import { issueCode } from '#core/approval/recenzent-code.mjs';
import { publicKeyOf, REJECT_CONTEXT, RECENZENT_CONTEXT } from '#core/approval/recenzent-sign.mjs';
import { codeBook, loadCodeState, selftestLine, signerReady, tickSign } from '../dispatch-sign.mjs';
import { appendVetoLog, botUnveto, botVeto, readVetoLog, retryVetoes, vetoedPrs } from '../dispatch-veto-log.mjs';
import { pollStep } from '../dispatch-poll.mjs';
import { readControl } from '../dispatch-control.mjs';
import { recenzentCandidates } from '../dispatch-work.mjs';
import { ACTORS, REPO, OWNER, gateRisk, labels, repair } from './work-helpers.mjs';

const TRAIN = { riskB: { mode: 'tap', vetoMin: 50, vetoNight: true, recenzent: { maxFiles: 60, maxPatchChars: 400000, maxReviewsPerPr: 2, maxPerDay: 20, maxAgeDays: 7, signWaitMin: 60, publicKey: '' } } };
const VETO = { ...TRAIN, riskB: { ...TRAIN.riskB, mode: 'veto' } };
const NOW = new Date('2026-11-05T10:00:00Z');
const SHA = 'a'.repeat(40);
const CODE = '0123456789abcdef0123456789abcdef';
const rand = () => Buffer.from(CODE, 'hex');
const owner = (body, at = '2026-11-05T09:00:00Z') => ({ user: { login: OWNER }, body, created_at: at, updated_at: at });
const tmp = (p) => join(mkdtempSync(join(tmpdir(), 'dsign-')), p);
const book = (file, over = {}) => codeBook({ file, loaded: loadCodeState(file), ready: true, now: NOW, train: VETO, ttlMin: 180, rand, daemon: null, ...over });
const prB = (n, over = {}) => ({ number: n, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-05T08:30:00Z', comments: [owner('## REPORT pro Chat')], files: ['src/x.ts'], risk: 'B', vetoPlanOk: true, statuses: [], ...over });
const snapOf = (prs) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
const NOTIFY_OK = { ok: true, send: async () => ({ sent: true }) };

describe('kód v ticku: kniha kódů', () => {
  test('po vetu (vetoLog nebo b-reject na hlavě) žádný nový kód ani po novém pushi; nečitelný stav / bez podpisu → žádný kód', () => {
    const file = tmp('s.json');
    assert.equal(book(file, { vetoed: new Set([30]) }).allowed(30), false);
    assert.equal(book(file, { rejected: (n) => n === 31 }).allowed(31), false);
    assert.equal(book(file).allowed(32), true);
    assert.equal(book(file, { ready: false }).allowed(32), false);
    writeFileSync(file, '{rozbité');
    assert.equal(book(file).allowed(32), false);
  });
  test('POUCENI(#1008): the record is saved before the code is handed out; a failing save = no code (the caller fires without it)', () => {
    const file = tmp('s.json');
    const broken = book(file, { save: () => { throw new Error('EROFS'); } });
    assert.throws(() => broken.issue(23, SHA), /EROFS/);
    const saved = [];
    const ok = book(file, { save: (f, s) => saved.push(s.records.length) });
    assert.equal(ok.issue(24, SHA), CODE);
    assert.deepEqual(saved, [1]);
  });
  test('/fire 500 → záznam unsent (kód spálený, počítá se do limitu): markUnsent', () => {
    const file = tmp('s.json');
    const b = book(file);
    b.issue(21, SHA);
    b.markUnsent(21, SHA);
    assert.deepEqual(loadCodeState(file).state.records.map((r) => r.state), ['unsent']);
    assert.equal(b.pending(21, SHA), false, 'an unsent code no longer blocks a new run');
    b.markUnsent(21, SHA); // nothing issued any more: a no-op
    assert.deepEqual(loadCodeState(file).state.records.map((r) => r.state), ['unsent']);
  });
  test('bod 1: pro hlavu s čekajícím kódem (issued) druhý kód ani nový běh B', () => {
    const b = book(tmp('recenzent-b.json'));
    b.issue(30, SHA);
    assert.equal(b.pending(30, SHA), true);
    assert.equal(b.pending(30, 'c'.repeat(40)), false, 'jiná hlava nečeká');
    assert.throws(() => b.issue(30, SHA), /čeká vydaný kód/);
    const ctx = { repair, labels, train: VETO, gateRisk, actors: ACTORS, codeAllowed: () => true, codePending: (n, sha) => b.pending(n, sha) };
    const w = recenzentCandidates(snapOf([prB(30)]), ctx);
    assert.deepEqual(w.candidates.filter((c) => c.target === 30), [], 'no second run of B for the same head');
    assert.ok(w.notes.some((n) => n.kind === 'ceka-na-kod' && n.target === 30));
  });
});

describe('bod 2: vrať štítek po schválení B (veto)', () => {
  test('bod 2: vrať štítek po `schváleno (B, veto)` v režimu veto bez chat-ok; v režimu tap / bez plánu veta dál čeká na Chat', () => {
    const X = 'c'.repeat(40);
    const pr = (over = {}) => prB(31, { acceptShas: [SHA, X], comments: [owner('## REPORT pro Chat', '2026-11-05T08:40:00Z'), owner(`## RECENZE — schváleno (B, veto)\n<!-- recenzent:${X} -->`, '2026-11-05T08:50:00Z'), owner('## REPORT pro Chat — Dorovnání', '2026-11-05T09:10:00Z')], ...over });
    const sig = (p, train) => recenzentCandidates(snapOf([p]), { repair, labels, train, gateRisk, actors: ACTORS, codeAllowed: () => false }).candidates.map((c) => `${c.druh}#${c.target}${c.relabel ? ':vrat' : ''}`);
    assert.deepEqual(sig(pr(), VETO), ['recenzent#31:vrat']);
    assert.deepEqual(sig(pr(), TRAIN), [], 'tap: bez chat-ok ne');
    assert.deepEqual(sig(pr({ vetoPlanOk: false }), VETO), [], 'bez plánu veta ne');
    const schvalenoChat = pr({ comments: [owner(`## RECENZE — schváleno (B, Chat OK)\n<!-- recenzent:${X} -->`, '2026-11-05T08:50:00Z'), owner('## REPORT pro Chat — Dorovnání', '2026-11-05T09:10:00Z')] });
    assert.deepEqual(sig(schvalenoChat, VETO), [], 'schváleno přes Chat dál potřebuje chat-ok');
  });
});

describe('signPhase / klíč', () => {
  test('signPhase: failure Recenzenta B na hlavě → selhání BEZ zprávy vlastníkovi (recenze #1014 bod 1)', async () => {
    const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
    const { record } = issueCode({ pr: 40, sha: SHA, now: new Date(NOW.getTime() - 600_000), ttlMin: 180, rand });
    const posts = [];
    const verdict = owner(`## RECENZE — schváleno (B, veto)\n<!-- recenzent:${SHA} -->\n<!-- recenzent-b-kod:${SHA}:${CODE} -->`, '2026-11-05T09:55:00Z');
    const gh = {
      repo: REPO,
      call: async (m, p, b) => { if (m === 'POST') { posts.push(b); return b; } return { state: 'open', head: { sha: SHA, repo: { full_name: REPO } }, base: { ref: 'main', repo: { full_name: REPO } }, labels: [] }; },
      paginate: async (p) => (p.endsWith('/comments') ? [verdict] : p.endsWith('/statuses') ? [{ context: RECENZENT_CONTEXT, state: 'failure' }] : []),
    };
    let sent = 0;
    const r = await signPhase({ gh, writer: { post: async (sha, b) => gh.call('POST', `/statuses/${sha}`, b) }, state: { records: [record] }, cfg: VETO, runtimeSa: {}, riskCfg: {}, keyInfo: { pem, publicKey: publicKeyOf(pem) },
      now: NOW, send: async () => { sent += 1; return true; }, live: true, saveState: () => {}, actors: ACTORS, defaultBranch: 'main', needsHumanLabel: 'needs-human' });
    assert.equal(sent, 0);
    assert.equal(r.state.records[0].state, 'failed');
    assert.equal(r.state.records[0].reason, 'failure-hlavy');
    assert.deepEqual(posts.map((b) => b.state), ['failure'], 'the failure of the head is recorded, the owner is not messaged');
  });
  test('readSigningKey bez uid procesu → výjimka (fail closed, recenze #1014 bod 2); selftest jen veřejný klíč', () => {
    const f = tmp('k.pem');
    const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
    writeFileSync(f, pem);
    chmodSync(f, 0o600);
    assert.throws(() => readSigningKey(f, { proc: {} }), /nejde ověřit/);
    assert.equal(readSigningKey(f).publicKey, publicKeyOf(pem));
    const none = { daemon: null };
    const line = selftestLine(f, TRAIN, none);
    assert.match(line, /klíč ano, veřejný MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=, v masteru prázdný$/);
    assert.equal(line.includes('PRIVATE'), false);
    assert.equal(signerReady(f, { riskB: { recenzent: { publicKey: `MCowBQYDK2VwAyEA${'A'.repeat(43)}=` } } }, none).master, 'NESHODA');
    assert.match(selftestLine(tmp('nic.pem'), TRAIN, none), /klíč ne/);
  });
  test('the key is read through one O_NOFOLLOW descriptor: a symlink at the key path is refused (new in the port, hardening)', async () => {
    const { symlinkSync } = await import('node:fs');
    const real = tmp('real.pem');
    writeFileSync(real, generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
    chmodSync(real, 0o600);
    const link = tmp('link.pem');
    symlinkSync(real, link);
    assert.throws(() => readSigningKey(link), /symlink/);
    const r = signerReady(link, TRAIN, { daemon: null });
    assert.equal(r.ok, false);
    assert.ok(!/PRIVATE|BEGIN/.test(JSON.stringify(r)), 'the reason never carries the key');
  });
});

describe('bot: /veto_N (přes kanál notify)', () => {
  // The fake channel returns what the adapter would return for an authorised sender: `items` of the allowed user only (the sender checks live in the adapter test).
  const item = (id, text, extra = {}) => ({ id, text, ...extra });
  function setup(items, { postFail = [] } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'dsign-tg-'));
    const controlFile = join(dir, 'control.json');
    const vetoLog = join(dir, 'veto.jsonl');
    const sent = [];
    const posts = [];
    const fails = [...postFail];
    const queue = [...items];
    const notify = { ok: true, send: async (text) => { sent.push(text); return { sent: true }; }, poll: async () => ({ ok: true, items: queue.splice(0), ignored: 0, nextOffset: 9 }), redact: (s) => s };
    const client = {
      repo: REPO,
      call: async (method, path, body) => {
        if (method === 'GET') return { head: { sha: SHA } };
        const f = fails.shift();
        if (f) throw Object.assign(new Error(`HTTP ${f}`), { status: f });
        posts.push({ path, ...body });
        return body;
      },
      raw: async () => ({ status: 404 }), paginate: async () => [],
    };
    const pass = (now = NOW) => pollStep({ notify, controlFile, now, stav: () => '', onVeto: (n) => botVeto({ client, n, now, state: { records: [] }, vetoLog }), onUnveto: (n) => botUnveto({ n, now, vetoLog }) });
    return { sent, posts, client, vetoLog, controlFile, pass, notify };
  }
  test('processUpdates: /veto_N jen od autorizovaného; cizí from.id → nic', async () => {
    const s = setup([item(1, '/veto_42'), item(2, '/veto_42'), item(3, '/veto 43')]);
    await s.pass();
    assert.deepEqual(s.posts.map((p) => p.path), [`/statuses/${SHA}`, `/statuses/${SHA}`]);
    assert.deepEqual([...vetoedPrs(readVetoLog(s.vetoLog))].sort(), [42, 43]);
  });
  test('cizí from.id → nic se nezapíše, žádná odpověď', async () => {
    const s = setup([]); // the adapter drops the foreign sender: the channel returns no item
    const r = await s.pass();
    assert.equal(r.replies, 0);
    assert.deepEqual(s.posts, []);
    assert.deepEqual(s.sent, []);
    assert.deepEqual(readVetoLog(s.vetoLog), []);
  });
  test('od vlastníka → b-reject na hlavě, ✅ odpověď, záznam ve vetoLog', async () => {
    const s = setup([item(1, '/veto_42')]);
    await s.pass();
    assert.deepEqual(s.posts.map((p) => [p.path, p.context, p.state]), [[`/statuses/${SHA}`, REJECT_CONTEXT, 'failure']]);
    assert.match(s.sent[0], /✅ Veto zapsáno: #42/);
    assert.equal(readVetoLog(s.vetoLog)[0].pr, 42);
    assert.equal(readControl(s.controlFile).offset, 9, 'the cursor moves after the veto is written');
  });
  test('403 → ⚠️ a další průchod zopakuje z vetoLog (do 24 h), pak už nic', async () => {
    const s = setup([item(1, '/veto_42')], { postFail: [403] });
    await s.pass();
    assert.match(s.sent[0], /⚠️ Veto #42 NEZAPSÁNO \(HTTP 403\)/);
    assert.deepEqual(readVetoLog(s.vetoLog).at(-1).unwritten, [SHA]);
    const retry = async (t) => { for (const text of await retryVetoes({ client: s.client, now: new Date(NOW.getTime() + t), vetoLog: s.vetoLog })) s.sent.push(text); };
    await retry(60_000);
    assert.deepEqual(s.posts.map((p) => p.context), [REJECT_CONTEXT]);
    assert.match(s.sent.at(-1), /✅ Veto zapsáno \(opakování\): #42/);
    await retry(120_000);
    assert.equal(s.posts.length, 1, 'zapsané se neopakuje');
    const late = setup([item(1, '/veto_43')], { postFail: [403] });
    await late.pass();
    await retryVetoes({ client: late.client, now: new Date(NOW.getTime() + 86_400_000 + 1000), vetoLog: late.vetoLog });
    assert.equal(late.posts.length, 0, 'po 24 h už se neopakuje');
  });
});

describe('#1068 ŘEZ 2: opravy veta v Dispečeru', () => {
  const okClient = (fail = null) => {
    const calls = [];
    return { calls, repo: REPO, raw: async () => ({ status: 404 }), paginate: async () => [], call: async (m, p, b) => {
      calls.push([m, p]);
      if (m === 'GET') return { state: 'open', head: { sha: SHA } };
      if (fail) throw Object.assign(new Error('x'), { status: fail });
      return b;
    } };
  };
  test('bod 3: selhání zápisu evidence po zapsaném b-reject → pravdivá zpráva; ořezaný / nečitelný řádek = žádné kódy', async () => {
    const msg = await botVeto({ client: okClient(), n: 42, now: NOW, state: { records: [] }, vetoLog: tmp('v.jsonl'), append: () => { throw new Error('ENOSPC'); } });
    assert.match(msg, /Veto zapsáno/);
    assert.match(msg, /Evidenci veta #42 nejde zapsat/);
    assert.match(await botVeto({ client: null, n: 43, now: NOW, state: { records: [] }, vetoLog: tmp('v.jsonl'), append: () => { throw new Error('x'); } }), /NEZAPSÁNO[\s\S]*nejde zapsat/);
    const f = tmp('veto.jsonl');
    writeFileSync(f, `${JSON.stringify({ ts: NOW.toISOString(), pr: 7, written: [], unwritten: [] })}\n{"ts":"2026-11-05T10:00:00Z","pr":42,"writ\n`);
    const v = vetoedPrs(readVetoLog(f));
    assert.deepEqual([v.has(7), v.has(42), v.has(5)], [true, true, false]);
    writeFileSync(f, '{"ts":"2026-11-05T10:0\n');
    assert.equal(vetoedPrs(readVetoLog(f)).has(5), true, 'řádek bez čísla PR = blok pro všechna PR');
    const b = codeBook({ file: tmp('r.json'), loaded: { ok: true, state: { records: [] } }, ready: true, now: NOW, train: VETO, ttlMin: 180, vetoed: vetoedPrs(readVetoLog(f)), daemon: null });
    assert.equal(b.allowed(5), false);
    assert.deepEqual(readVetoLog(f, { existsSync: () => true, readFileSync: () => { throw new Error('EACCES'); } }), [{ pr: null, corrupt: true }]);
  });
  test('DLUH-1B-UNVETO: poslední platný záznam PR rozhoduje (veto → unveto odblokuje, unveto → veto blokuje)', () => {
    const f = tmp('veto-order.jsonl');
    const veto = { ts: NOW.toISOString(), since: NOW.toISOString(), pr: 8, written: [], unwritten: [] };
    appendVetoLog(f, veto);
    appendVetoLog(f, { ts: NOW.toISOString(), pr: 8, unveto: true, by: 'owner-bot' });
    assert.equal(vetoedPrs(readVetoLog(f)).has(8), false);
    appendVetoLog(f, veto);
    assert.equal(vetoedPrs(readVetoLog(f)).has(8), true);
  });
  test('bod 4: retryVetoes zapisuje řádek jen při změně stavu', async () => {
    const f = tmp('veto.jsonl');
    appendVetoLog(f, { ts: NOW.toISOString(), since: NOW.toISOString(), pr: 42, written: [], unwritten: [SHA] });
    for (let i = 1; i <= 3; i += 1) await retryVetoes({ client: okClient(403), now: new Date(NOW.getTime() + i * 60_000), vetoLog: f });
    assert.equal(readVetoLog(f).length, 1, 'tentýž neúspěch nepřidává řádky');
    assert.deepEqual(await retryVetoes({ client: okClient(), now: new Date(NOW.getTime() + 300_000), vetoLog: f }), ['✅ Veto zapsáno (opakování): #42 — kapitán nesloučí']);
    assert.equal(readVetoLog(f).length, 2);
  });
  test('bod 5: tickSign — chybí klíč / stav nejde přečíst / chybí kanál notify v live → žádné volání GitHubu ani zápis stavu', async () => {
    const cases = [
      { ready: { ok: false, reason: 'klíč chybí' }, loaded: { ok: true, state: { records: [] } }, notify: NOTIFY_OK, re: /klíč chybí/ },
      { ready: { ok: true, keyInfo: {} }, loaded: { ok: false, state: { records: [] } }, notify: NOTIFY_OK, re: /stav kódů nejde přečíst/ },
      { ready: { ok: true, keyInfo: {} }, loaded: { ok: true, state: { records: [] } }, notify: { ok: false, reason: 'chybí token' }, re: /kanál notify nejde použít/ },
    ];
    for (const k of cases) {
      const c = okClient();
      const file = tmp('r.json');
      const r = await tickSign({ client: c, train: VETO, runtimeSa: {}, riskCfg: {}, now: NOW, live: true, ready: k.ready, loaded: k.loaded, notify: k.notify, file, daemon: null, send: async () => assert.fail('zpráva') });
      assert.match(r.lines[0], k.re);
      assert.deepEqual(c.calls, [], 'signPhase nevolán (žádné čtení ani zápis)');
      assert.equal(existsSync(file), false, 'stav se nezapisuje');
    }
  });
});

describe('PODPIS-ALARM (#1448): nezapsaný status → kanál notify', () => {
  const REC = { pr: 42, sha: SHA, state: 'signed', issuedAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString() };
  const ST = { sha: SHA, state: 'success', context: RECENZENT_CONTEXT, description: 'ok', target_url: 'https://github.com/x/pull/42' };
  const run = async ({ file, now = NOW, status = 403, send, live = true, notify = NOTIFY_OK }) => {
    const sent = [];
    const client = { repo: 'x/y', call: async () => { if (status) throw Object.assign(new Error('x'), { status }); return {}; } };
    const daemon = { tick: async () => ({ ok: true, statuses: [ST], lines: [], records: [REC] }) };
    const r = await tickSign({ client, train: VETO, runtimeSa: {}, riskCfg: {}, now, live, ready: { ok: true, daemon: true }, loaded: loadCodeState(file), notify, file, daemon, send: send === null ? undefined : (send ?? (async (t) => { sent.push(t); return true; })) });
    return { r, sent };
  };
  const at = (h) => new Date(NOW.getTime() + h * 3_600_000);
  test('(a)(b)(c) 403 → 1 zpráva s číslem PR, HTTP kódem a 7 znaky SHA; do 6 h žádná další, po 6 h znovu (stav přežije v souboru)', async () => {
    const file = tmp('alarm.json');
    const a = await run({ file });
    assert.equal(a.sent.length, 1);
    assert.match(a.sent[0], /#42 \(aaaaaaa\) nejde zapsat \(HTTP 403\)/);
    assert.ok(!a.sent[0].includes(SHA) && !a.sent[0].includes('github.com'), 'jen 7 znaků SHA, žádná URL z dat');
    assert.equal((await run({ file, now: at(5) })).sent.length, 0); assert.equal((await run({ file, now: at(5), status: 500 })).sent.length, 1, 'jiný kód = nový klíč');
    assert.equal((await run({ file, now: at(6.5) })).sent.length, 1);
    assert.equal(loadCodeState(file).state.records.length, 1, 'zrcadlo záznamů zůstává');
  });
  test('(d) úspěšný zápis → žádná zpráva; (f) live: false → nic se nepíše ani neposílá', async () => {
    assert.equal((await run({ file: tmp('ok.json'), status: 0 })).sent.length, 0);
    const f = tmp('nolive.json');
    assert.equal((await run({ file: f, live: false })).sent.length, 0); assert.equal(existsSync(f), false);
  });
  test('(e) kanál notify vyhodí → tick doběhne, řádek v lines; bez bota řádek, bez zprávy', async () => {
    const file = tmp('tgfail.json');
    const { r } = await run({ file, send: async () => { throw new Error('tg'); } });
    assert.ok(r.lines.some((l) => /alarm nejde poslat/.test(l)) && r.lines.some((l) => /status nejde zapsat \(HTTP 403\)/.test(l)));
    assert.equal(loadCodeState(file).state.alerts, undefined, 'neodeslaný alarm se do limitu nezapočítá');
    assert.ok((await run({ file: tmp('nobot.json'), notify: { ok: false }, send: null })).r.lines.some((l) => /kanál notify nejde použít/.test(l)));
  });
});
