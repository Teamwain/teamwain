// Ported from <upstream> scripts/ops/__tests__/recenzent-signer.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — signPhase, one-time code, nb / veto message (T2v3).
// veto-bot (parseVetoCommand / applyVeto) belongs to the Dispečer (→ T2l, docs/testy-parita-vynechano.json). Fake gh, notify and fs; no network; the signing key is generated at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, checkSigned, publicKeyOf } from '#core/approval/recenzent-sign.mjs';
import { captainRunLabel, codeAllowed, codeMarker, issueCode, matchVerdict, nbFor, quiet, vetoMessage, vetoNightOn, FAIL } from '#core/approval/recenzent-code.mjs';
import { readOnlyGh, readSigningKey, signPhase, statusWriter } from '#core/approval/recenzent-signer.mjs';
import { cfg as FIXTURE_CFG, runtimeSa as RUNTIME_SA, riskConfig as RISK, OWNER } from './helpers.mjs';
// The fixture project's release train + the Recenzent limits and windows the upstream repo file carried. VETO-ON-1 (#1208) default state of these tests: tap, 50 min, empty key, night waits.
const { vetoNight: _vetoNight, ...legacyRiskB } = FIXTURE_CFG.riskB;
const RECENZENT = { maxFiles: 60, maxPatchChars: 400000, maxReviewsPerPr: 2, maxPerDay: 20, maxAgeDays: 7, signWaitMin: 60, publicKey: '' };
const REPO_CFG = {
  ...FIXTURE_CFG,
  windows: { ...FIXTURE_CFG.windows, captainHourly: { from: '00:30', to: '23:30', everyMin: 60 } },
  morning: { captain: '06:30' },
  riskB: { ...FIXTURE_CFG.riskB, mode: 'veto', vetoMin: 15, vetoNight: true, recenzent: { ...RECENZENT, publicKey: 'MCowBQYDK2VwAyEA' + 'A'.repeat(43) + '=' } },
};
const CFG = { ...REPO_CFG, riskB: { ...legacyRiskB, mode: 'tap', vetoMin: 50, recenzent: RECENZENT } };
const VETO_CFG = { ...CFG, riskB: { ...CFG.riskB, mode: 'veto' } };
const PORT = { actors: [OWNER], defaultBranch: 'main', needsHumanLabel: 'needs-human' };
const REPO = 'acme/demo';
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'c'.repeat(40);
const BASE = 'b'.repeat(40);
const EP = 'api/x.ts';
const T0 = new Date('2026-11-06T10:00:00Z'); // 11:00 Praha
const NOW = new Date(T0.getTime() + 10 * 60_000);
const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const KEY = { pem: PEM, publicKey: publicKeyOf(PEM) };
const rand = () => Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
const iso = (min) => new Date(T0.getTime() + min * 60_000).toISOString();

function fakeGh(sc) {
  const events = [];
  const fail = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  async function call(method, path, body) {
    let m;
    if (method === 'POST' && (m = path.match(/^\/statuses\/([0-9a-f]{40})$/))) {
      if (sc.postFail) throw fail(sc.postFail);
      events.push({ post: m[1], ...body });
      (sc.statuses[m[1]] ??= []).push(body);
      return body;
    }
    if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)$/))) {
      const p = sc.pulls[m[1]];
      if (!p) throw fail(404);
      return structuredClone(typeof p === 'function' ? p() : p);
    }
    throw fail(418);
  }
  async function raw(method, path) {
    const m = path.match(/^\/contents\/(.+)\?ref=([0-9a-f]{40})$/);
    const v = m ? sc.contents[m[2]]?.[decodeURIComponent(m[1])] : undefined;
    return v === undefined ? { status: 404, ok: false, data: null } : { status: 200, ok: true, data: { encoding: 'base64', content: Buffer.from(v).toString('base64') } };
  }
  async function paginate(path) {
    let m;
    if ((m = path.match(/^\/pulls\/(\d+)\/files$/))) return structuredClone(sc.files[m[1]] ?? []);
    if ((m = path.match(/^\/issues\/(\d+)\/comments$/))) return structuredClone(sc.comments[m[1]] ?? []);
    if ((m = path.match(/^\/commits\/([0-9a-f]{40})\/statuses$/))) { if (sc.statusReadFail) throw fail(sc.statusReadFail); return structuredClone(sc.statuses?.[m[1]] ?? []); }
    throw fail(418);
  }
  return { repo: REPO, call, raw, paginate, events };
}

const verdict = (code, over = {}) => ({ user: { login: 'acme-owner' }, created_at: iso(5), updated_at: iso(5), body: `## RECENZE — schváleno (B)\n<!-- recenzent:${SHA} -->\n${codeMarker(SHA, code)}`, ...over });

function scenario(over = {}) {
  const { code, record } = issueCode({ pr: 42, sha: SHA, now: T0, ttlMin: 120, rand });
  const sc = {
    pulls: { 42: { number: 42, state: 'open', title: 'TAJNY-TITULEK', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: BASE, ref: 'main', repo: { full_name: REPO } } } },
    files: { 42: [{ filename: EP, status: 'modified', patch: '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;' }] },
    comments: { 42: [verdict(code)] },
    contents: { [SHA]: { [EP]: 'export const f = onCall(() => 1);' }, [BASE]: { [EP]: 'export const f = onCall(() => 0);' } },
    statuses: {},
    ...over,
  };
  if (typeof over.comments === 'function') sc.comments = over.comments(code);
  return { code, record, sc };
}

async function run({ sc, record, state, cfg = VETO_CFG, now = NOW, send = async () => true, live = true, keyInfo = KEY }) {
  const gh = fakeGh(sc);
  const saved = [];
  const sent = [];
  const out = await signPhase({
    gh: readOnlyGh(gh), writer: statusWriter(gh), state: state ?? { records: [record] }, cfg, runtimeSa: RUNTIME_SA, riskCfg: RISK, keyInfo, now, live, ...PORT,
    send: async (t) => { gh.events.push({ send: t }); sent.push(t); return send(t); },
    saveState: (s) => { saved.push(structuredClone(s)); },
  });
  return { ...out, gh, saved, sent };
}

const leaks = (r, code) => {
  const all = [...r.lines, ...r.sent, JSON.stringify(r.state), JSON.stringify(r.saved), JSON.stringify(r.gh.events)].join('\n');
  assert.ok(!all.includes(code), 'kód unikl');
  assert.ok(!all.includes('PRIVATE KEY') && !all.includes(PEM.split('\n')[1]), 'soukromý klíč unikl');
  assert.ok(!r.sent.join('').includes('TAJNY-TITULEK'), 'titulek PR ve zprávě');
};
const failureOf = (r) => r.gh.events.filter((e) => e.post && e.state === 'failure').map((e) => e.description);
const noSuccess = (r) => assert.equal(r.gh.events.filter((e) => e.post && e.state === 'success').length, 0);

test('platný tok: spotřeba → zpráva PŘED statusem → podpis ověřitelný checkSigned', async () => {
  const s = scenario();
  const r = await run(s);
  const idx = (k) => r.gh.events.findIndex((e) => e[k]);
  assert.ok(idx('send') >= 0 && idx('post') > idx('send'), 'zpráva musí jít před statusem');
  assert.equal(r.saved[0].records[0].state, 'consumed', 'spotřeba uložena jako první');
  assert.equal(r.state.records[0].state, 'signed');
  assert.match(r.sent[0], /^🟡 Sloučím #42 \(aaaaaaa\) v běhu kapitána ≥ 12:30 → 🚫 \/veto_42 · https:\/\/github\.com\/.+\/pull\/42$/);
  const later = Math.floor(NOW.getTime() / 1000) + 3600;
  const c = checkSigned(s.sc.statuses[SHA], { repo: REPO, n: 42, sha: SHA, publicKey: KEY.publicKey, now: later, maxAgeDays: 7, vetoMin: 50 });
  assert.equal(c.ok, true, c.reason);
  assert.equal(s.sc.statuses[SHA][0].context, RECENZENT_CONTEXT);
  leaks(r, s.code);
  // POUCENI(#1007): spotřebovaný kód podruhé → nic (žádná zpráva, žádný status)
  const again = await run({ sc: s.sc, record: null, state: r.state });
  assert.equal(again.sent.length, 0);
  assert.equal(again.gh.events.length, 0);
});

test('verdikt: dva komentáře s kódem / editovaný / před vydáním / jiná SHA → failure bez podpisu', async () => {
  const cases = [
    ['kod-vice-komentaru', (code) => ({ 42: [verdict(code), verdict(code, { created_at: iso(6), updated_at: iso(6) })] })],
    ['editovano', (code) => ({ 42: [verdict(code, { updated_at: iso(7) })] })],
    ['cas-komentare', (code) => ({ 42: [verdict(code, { created_at: iso(-1), updated_at: iso(-1) })] })],
    ['autor', (code) => ({ 42: [verdict(code, { user: { login: 'cizi' } })] })],
    ['tvar-verdiktu', (code) => ({ 42: [verdict(code, { body: `## RECENZE — zamítnuto\n${codeMarker(SHA, code)}` })] })],
    ['sha-verdiktu', (code) => ({ 42: [verdict(code, { body: `## RECENZE — schváleno (B)\n<!-- recenzent:${SHA} -->\n${codeMarker(OTHER_SHA, code)}` })] })],
  ];
  for (const [id, comments] of cases) {
    const s = scenario({ comments });
    const r = await run(s);
    noSuccess(r);
    assert.equal(r.sent.length, 0, id);
    assert.deepEqual(failureOf(r), [`Recenzent B ✗ ${id}`], id);
    assert.equal(r.state.records[0].reason, id);
    leaks(r, s.code);
  }
});

test('matchVerdict: žádný kód = čeká; komentář po vypršení = selhání', () => {
  const { code, record } = issueCode({ pr: 1, sha: SHA, now: T0, ttlMin: 60, rand });
  assert.equal(record.codeHash.length, 64);
  assert.ok(!JSON.stringify(record).includes(code), 'kód se neukládá');
  assert.deepEqual(matchVerdict([{ body: 'nic' }], record, { owner: 'acme-owner', now: NOW }), { ok: false, wait: true, reason: 'ceka' });
  const late = verdict(code, { created_at: iso(61), updated_at: iso(61) });
  assert.equal(matchVerdict([late], record, { owner: 'acme-owner', now: new Date(T0.getTime() + 62 * 60_000) }).reason, 'cas-komentare');
  assert.equal(matchVerdict([verdict(code)], record, { owner: 'acme-owner', now: NOW }).ok, true);
});

test('změněná hlava, ship-blocked, tapPaths, peníze, nový endpoint, > maxFiles → failure bez podpisu', async () => {
  let n = 0;
  const pull = scenario().sc.pulls[42];
  const moving = () => ({ ...pull, head: { ...pull.head, sha: (n++ === 0 ? SHA : OTHER_SHA) } });
  const big = Array.from({ length: 61 }, (_, i) => ({ filename: `docs/f${i}.md`, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }));
  const cases = [
    ['hlava', { pulls: { 42: moving } }],
    ['stitek', { pulls: { 42: { ...pull, labels: [{ name: 'ship-blocked' }] } } }],
    ['veto-paths', { files: { 42: [{ filename: 'api/auth/login.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }] } }],
    ['veto-paths', { files: { 42: [{ filename: EP, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+const price = 1;' }] } }],
    ['veto-paths', { files: { 42: [{ filename: EP, status: 'added', patch: '@@ -0,0 +1 @@\n+b' }] } }],
    ['velikost', { files: { 42: big } }],
  ];
  for (const [id, over] of cases) {
    n = 0;
    const s = scenario(over);
    const r = await run(s);
    noSuccess(r);
    assert.equal(r.sent.length, 0, id);
    assert.deepEqual(failureOf(r), [`Recenzent B ✗ ${id}`], id);
  }
});

test('POUCENI(#1007): neodeslaná zpráva → žádný podpis, příště znovu; po vypršení failure', async () => {
  const s = scenario();
  const r = await run({ ...s, send: async () => false });
  noSuccess(r);
  assert.equal(r.state.records[0].state, 'consumed-unsent');
  const thrown = await run({ ...s, state: r.state, send: async () => { throw new Error('síť'); } });
  noSuccess(thrown);
  const ok = await run({ ...s, state: r.state });
  assert.equal(ok.state.records[0].state, 'signed');
  const expired = await run({ ...s, state: r.state, now: new Date(T0.getTime() + 121 * 60_000) });
  assert.deepEqual(failureOf(expired), ['Recenzent B ✗ neodeslano']);
});

test('nesedící publicKey / chybějící klíč → nic nepodepsáno ani nespotřebováno', async () => {
  const s = scenario();
  const other = publicKeyOf(generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const cfg = { ...VETO_CFG, riskB: { ...VETO_CFG.riskB, recenzent: { ...VETO_CFG.riskB.recenzent, publicKey: other } } };
  for (const r of [await run({ ...s, cfg }), await run({ ...s, keyInfo: null })]) {
    assert.equal(r.gh.events.length, 0);
    assert.equal(r.saved.length, 0);
    assert.equal(r.state.records[0].state, 'issued');
    assert.match(r.lines[0], /^🔴/);
  }
  const same = { ...VETO_CFG, riskB: { ...VETO_CFG.riskB, recenzent: { ...VETO_CFG.riskB.recenzent, publicKey: KEY.publicKey } } };
  assert.equal((await run({ ...scenario(), cfg: same })).state.records[0].state, 'signed');
});

test('režim tap → tag stin, zpráva ℹ️, kapitán podpis nepřijme; live:false nic nezapíše', async () => {
  const s = scenario();
  const r = await run({ ...s, cfg: CFG });
  assert.match(r.sent[0], /^ℹ️ \(stín, režim tap\) Sloučil bych #42/);
  assert.match(s.sc.statuses[SHA][0].description, /^Recenzent B stín · /);
  assert.equal(checkSigned(s.sc.statuses[SHA], { repo: REPO, n: 42, sha: SHA, publicKey: KEY.publicKey, now: NOW, maxAgeDays: 7, vetoMin: 50 }).ok, false);
  const s2 = scenario();
  const state = { records: [s2.record] };
  const dry = await run({ ...s2, state, live: false });
  assert.equal(dry.state, state);
  assert.equal(dry.saved.length + dry.sent.length + dry.gh.events.length, 0);
  assert.equal(state.records[0].state, 'issued');
});

test('kód spotřebovaný v ticku, který spadl → failure chyba; vypršelý bez verdiktu → vyprselo', async () => {
  const s = scenario();
  const r = await run({ ...s, state: { records: [{ ...s.record, state: 'consumed' }] } });
  assert.deepEqual(failureOf(r), ['Recenzent B ✗ chyba']);
  const e = await run({ ...scenario({ comments: { 42: [] } }), now: new Date(T0.getTime() + 121 * 60_000) });
  assert.deepEqual(failureOf(e), ['Recenzent B ✗ vyprselo']);
  const w = await run(scenario({ comments: { 42: [] } }));
  assert.equal(w.gh.events.length, 0);
  assert.equal(w.state.records[0].state, 'issued');
  for (const id of Object.keys(FAIL)) assert.ok(`Recenzent B ✗ ${id}`.length <= 140);
});

test('readOnlyGh odmítne POST; statusWriter jen dva kontexty, stav, SHA, popis ≤ 140', async () => {
  const gh = fakeGh(scenario().sc);
  const ro = readOnlyGh(gh);
  assert.throws(() => ro.call('POST', `/statuses/${SHA}`, {}), /zakázán/);
  assert.throws(() => ro.raw('PATCH', '/pulls/1', {}), /zakázán/);
  assert.equal(ro.graphql, undefined);
  const w = statusWriter(gh);
  const okBody = { state: 'failure', context: REJECT_CONTEXT, description: 'x' };
  await w.post(SHA, okBody);
  await assert.rejects(w.post(SHA, { ...okBody, context: 'release-train/b-approval' }), /kontext/);
  await assert.rejects(w.post(SHA, { ...okBody, state: 'error' }), /stav/);
  await assert.rejects(w.post('abc', okBody), /SHA/);
  await assert.rejects(w.post(SHA, { ...okBody, description: 'x'.repeat(141) }), /140/);
  await assert.rejects(w.post(SHA, { ...okBody, target_url: 'https://evil.example/' }), /target_url/);
});

test('readSigningKey: 600 + vlastník → klíč; 644 / cizí vlastník / ne-Ed25519 → výjimka bez obsahu', () => {
  const fs = (mode, uid, text = PEM) => ({ lstatSync: () => ({ isSymbolicLink: () => false }), statSync: () => ({ mode, uid }), readFileSync: () => text });
  assert.equal(readSigningKey('/k', { uid: 7, fs: fs(0o100600, 7) }).publicKey, KEY.publicKey);
  const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ format: 'pem', type: 'pkcs8' });
  for (const f of [fs(0o100644, 7), fs(0o100600, 8), fs(0o100600, 7, rsa), fs(0o100600, 7, 'nesmysl')]) {
    let msg = '';
    try { readSigningKey('/k', { uid: 7, fs: f }); } catch (err) { msg = err.message; }
    assert.ok(msg !== '' && !msg.includes('PRIVATE') && !msg.includes('nesmysl'), msg);
  }
});

test('nbFor / tiché hodiny / běh kapitána / vetoMessage', () => {
  const t = Math.floor(T0.getTime() / 1000);
  assert.equal(nbFor(t, { vetoMin: 50 }), t + 3120);
  assert.equal(quiet(T0), false);
  const night = Math.floor(Date.parse('2026-11-06T22:30:00Z') / 1000); // 23:30 Praha
  assert.equal(quiet(new Date(night * 1000)), true);
  assert.equal(nbFor(night, { vetoMin: 50 }), Math.floor(Date.parse('2026-11-07T06:00:00Z') / 1000) + 3120); // 07:00 Praha + 52 min
  const dst = Math.floor(Date.parse('2027-03-27T22:00:00Z') / 1000); // 23:00 před jarním posunem
  assert.equal(nbFor(dst, { vetoMin: 50 }), Math.floor(Date.parse('2027-03-28T05:00:00Z') / 1000) + 3120); // 07:00 CEST
  assert.equal(captainRunLabel(nbFor(night, { vetoMin: 50 }), { cfg: CFG, now: new Date(night * 1000) }), 'zítra 08:30');
  const late = Math.floor(Date.parse('2026-11-06T20:00:00Z') / 1000); // 21:00 Praha
  assert.equal(captainRunLabel(late + 3120, { cfg: CFG, now: new Date(late * 1000) }), 'zítra 06:30');
  // POUCENI(#1151): noční hodinové sloty (VLAK-NOC-1) štítek veta neslibuje — 23:10 + 52 min → ranní 06:30, ne 00:30
  const lateNight = Math.floor(Date.parse('2026-11-06T22:10:00Z') / 1000); // 23:10 Praha
  assert.equal(captainRunLabel(lateNight + 3120, { cfg: CFG, now: new Date(lateNight * 1000) }), 'zítra 06:30');
  assert.equal(captainRunLabel(nbFor(lateNight, { vetoMin: 50 }), { cfg: CFG, now: new Date(lateNight * 1000) }), 'zítra 08:30');
  // POUCENI(#1007): nb 12:30:30 → slot 12:30 je dřív než nb → 13:30
  assert.equal(captainRunLabel(Math.floor(Date.parse('2026-11-06T11:30:30Z') / 1000), { cfg: CFG, now: T0 }), '13:30');
  assert.equal(captainRunLabel(Math.floor(Date.parse('2026-11-06T11:30:00Z') / 1000), { cfg: CFG, now: T0 }), '12:30');
  const msg = vetoMessage([{ n: 7, sha: SHA, nb: t + 3120 }, { n: 8, sha: OTHER_SHA, nb: t + 3120 }], { repo: REPO, cfg: CFG, now: T0 });
  assert.equal(msg.split('\n').length, 2);
  assert.throws(() => vetoMessage([], { repo: REPO, cfg: CFG, now: T0 }));
});

test('codeAllowed: maxReviewsPerPr na PR a maxPerDay za 24 h', () => {
  const rec = (pr, min) => ({ pr, issuedAt: iso(min) });
  assert.equal(codeAllowed({ records: [rec(1, 0)] }, { pr: 1, now: NOW, cfg: CFG }).ok, true);
  assert.equal(codeAllowed({ records: [rec(1, -5000), rec(1, 0)] }, { pr: 1, now: NOW, cfg: CFG }).ok, false);
  const day = Array.from({ length: 20 }, (_, i) => rec(100 + i, -i));
  assert.equal(codeAllowed({ records: day }, { pr: 1, now: NOW, cfg: CFG }).ok, false);
  assert.equal(codeAllowed({ records: day.map((r) => ({ ...r, issuedAt: iso(-1500) })) }, { pr: 1, now: NOW, cfg: CFG }).ok, true);
  assert.equal(codeAllowed({ records: [] }, { pr: 1, now: NOW, cfg: {} }).ok, false);
});

// POUCENI(#1208): veto i v noci jen s riskB.vetoNight === true; jiná hodnota = noc čeká na 07:00 (fail closed).
test('vetoNight: noční t → t + lead jen s přesným true; jinak 07:00 + lead; štítek slibuje noční slot', () => {
  const night = Math.floor(Date.parse('2026-11-06T22:30:00Z') / 1000); // 23:30 Praha
  const lead = 15 * 60 + 120;
  const seven = Math.floor(Date.parse('2026-11-07T06:00:00Z') / 1000);
  assert.equal(nbFor(night, { vetoMin: 15, vetoNight: true }), night + lead);
  for (const v of [undefined, false, 'true', 1, null]) assert.equal(nbFor(night, { vetoMin: 15, vetoNight: v }), seven + lead, String(v));
  const day = Math.floor(T0.getTime() / 1000);
  assert.equal(nbFor(day, { vetoMin: 15, vetoNight: true }), day + lead, 've dne beze změny');
  const nightCfg = { ...CFG, riskB: { ...CFG.riskB, vetoNight: true } };
  assert.equal(vetoNightOn(nightCfg), true);
  for (const v of [undefined, 'true', 1]) assert.equal(vetoNightOn({ riskB: { vetoNight: v } }), false);
  // 23:30 + 17 min = 23:47 → nejbližší hodinový slot kapitána 00:30 (zítra); bez vetoNight noční sloty přeskočí → 06:30
  assert.equal(captainRunLabel(night + lead, { cfg: nightCfg, now: new Date(night * 1000) }), 'zítra 00:30');
  assert.equal(captainRunLabel(night + lead, { cfg: CFG, now: new Date(night * 1000) }), 'zítra 06:30');
});

test('VETO-ON-1 (#1208): repo — veto, vetoMin 15, vetoNight; signPhase předá vetoNight do nb; cizí klíč serveru = nic nepodepsáno', async () => {
  assert.equal(REPO_CFG.riskB.mode, 'veto');
  assert.equal(REPO_CFG.riskB.vetoMin, 15);
  assert.equal(REPO_CFG.riskB.vetoNight, true);
  assert.match(REPO_CFG.riskB.recenzent.publicKey, /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/);
  // klíč v repu ≠ testovací klíč → signer nic nespotřebuje ani nepodepíše
  const foreign = await run({ ...scenario(), cfg: REPO_CFG });
  assert.equal(foreign.gh.events.length, 0);
  assert.equal(foreign.state.records[0].state, 'issued');
  // noční podpis s vetoNight: nb = t + vetoMin·60 + 120 (ne 07:00)
  const nightNow = new Date('2026-11-06T22:40:00Z'); // 23:40 Praha
  const own = { ...REPO_CFG, riskB: { ...REPO_CFG.riskB, recenzent: { ...REPO_CFG.riskB.recenzent, publicKey: KEY.publicKey } } };
  const s = scenario({ comments: (code) => ({ 42: [verdict(code, { created_at: '2026-11-06T22:35:00Z', updated_at: '2026-11-06T22:35:00Z' })] }) });
  s.record.expiresAt = new Date(nightNow.getTime() + 3_600_000).toISOString();
  const r = await run({ ...s, cfg: own, now: nightNow });
  assert.equal(r.state.records[0].state, 'signed', r.lines.join('\n'));
  assert.equal(r.state.records[0].nb, Math.floor(nightNow.getTime() / 1000) + 15 * 60 + 120);
});

test('POUCENI(#1271) aplikace: s volbou app jen verdikt z aplikace (PAT bez performed_via_github_app → aplikace); bez volby beze změny', async () => {
  const { code, record } = issueCode({ pr: 42, sha: SHA, now: T0, ttlMin: 120, rand }), app = (slug) => verdict(code, { performed_via_github_app: slug === undefined ? undefined : { slug } });
  const reason = (c, a) => matchVerdict([c], record, { owner: 'acme-owner', now: NOW, ...(a === undefined ? {} : { app: a }) }).reason;
  assert.deepEqual([reason(app('claude'), 'claude'), reason(app(undefined), 'claude'), reason(app('jina'), 'claude'), reason(app('claude'), ''), reason(verdict(code))], ['ok', 'aplikace', 'aplikace', 'aplikace', 'ok']);
  const s = scenario(), gh = fakeGh(s.sc), r = await signPhase({ gh: readOnlyGh(gh), writer: statusWriter(gh), state: { records: [s.record] }, cfg: VETO_CFG, runtimeSa: RUNTIME_SA, riskCfg: RISK, keyInfo: KEY, now: NOW, live: true, send: async () => assert.fail('zpráva'), saveState: () => {}, app: 'claude', ...PORT });
  assert.equal(r.state.records[0].reason, 'aplikace', 'verdikt přes PAT → failure bez zprávy');
});
