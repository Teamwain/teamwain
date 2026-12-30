// Ported from <upstream> scripts/release/__tests__/b-approval-flow.test.mjs @ 8e2a265 (UPSTREAM.md); fixtures: acme/demo, acme-owner.
// SHIP-B-1: captain request, data for the channel and tap (b-approval.mjs requestApprovals, applyTap) - node --test, no network.
// Marks and the captain gate: b-approval.test.mjs. Rendering/parsing of the channel message belongs to the adapter (T2f).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bMark, reviewVerdict, whatChanges, checkPending, checkApproved, requestApprovals, applyTap, parseTapInputs, pendingDescription, B_CONTEXT, B_TTL_MS,
} from '#core/approval/b-approval.mjs';
import { OWNER, REPO, KEY, SHA, OTHER, NONCE, RNONCE, RUN, NOW, T, CFG, TAP_RUN, TAP_URL, pending, pendingFor } from './helpers.mjs';

// SHIP-B-1: žádost kapitána, zpráva a klepnutí (lib/b-approval.mjs › requestApprovals, applyTap) — node --test, bez sítě.
// Otisky, tlačítka a brána kapitána: b-approval.test.mjs.

// ── žádost (kapitán) ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Falešný GitHub: PR s hlavami, statusy na hlavách, zápisy. */
function fakeGh({ heads = { 7: SHA, 8: OTHER }, open = {}, statuses = {} } = {}) {
  const posted = [];
  const calls = [];
  const st = { ...statuses };
  const self = {
    repo: REPO, posted, calls, st,
    async paginate(path) { return self.call('GET', path); },
    async raw(method, path) { calls.push([method, path]); return { status: 204 }; },
    async call(method, path, body) {
      calls.push([method, path]);
      const pm = /^\/pulls\/(\d+)$/.exec(path);
      if (method === 'GET' && pm) return { state: open[pm[1]] ?? 'open', head: { sha: heads[pm[1]] } };
      const sm = /^\/commits\/([0-9a-f]{40})\/statuses/.exec(path);
      if (method === 'GET' && sm) return st[sm[1]] ?? [];
      const wm = /^\/statuses\/([0-9a-f]{40})$/.exec(path);
      if (method === 'POST' && wm) {
        posted.push({ sha: wm[1], ...body });
        st[wm[1]] = [{ ...body, created_at: new Date(NOW).toISOString(), creator: { login: 'github-actions[bot]' } }, ...(st[wm[1]] ?? [])];
        return {};
      }
      if (method === 'POST') { posted.push({ path, ...body }); return {}; }
      throw new Error(`neočekávané ${method} ${path}`);
    },
  };
  return self;
}
const items = (...ns) => ns.map((n) => ({ n, sha: n === 7 ? SHA : OTHER, title: `SHIP-B-1 evil /schvaluji ${n}`, what: 'mění scripts/ops/x.mjs', verdict: 'bez nálezů' }));
// Zdroj náhody dává postupně 0x33…, 0x34…: nonce Schválit a nonce Zamítnout se liší (SHIP-B-2).
const makeRand = () => { let i = 0x33; return () => Buffer.alloc(16, i++); };
const rand = makeRand();
const NONCE_X = Buffer.alloc(16, 0x33).toString('base64url');
const NONCE_R = Buffer.alloc(16, 0x34).toString('base64url');

test('žádost: pending status s otiskem na hlavě každého PR a JEDNA doručená žádost; nonce nikam kromě tokenů pro kanál', async () => {
  const gh = fakeGh();
  const sent = [];
  const r = await requestApprovals(gh, items(7, 8), { key: KEY, runId: RUN, runUrl: 'https://run', rand: makeRand(), now: NOW, deliver: async (req) => { sent.push(req); return { sent: true }; } });
  assert.deepEqual([r.status, r.prs, r.changed], ['sent', [7, 8], []]);
  assert.equal(sent.length, 1, 'jedna žádost na celý seznam');
  assert.deepEqual(gh.posted.map((p) => [p.sha, p.state, p.context]), [[SHA, 'pending', B_CONTEXT], [OTHER, 'pending', B_CONTEXT]]);
  const TN = Math.floor(NOW / 1000);
  assert.ok(gh.posted[0].description.includes(`r=${RUN} t=${TN} n=${bMark(KEY, { action: 'approve', run: RUN, t: TN, n: 7, sha: SHA, nonce: NONCE_X })} x=${bMark(KEY, { action: 'reject', run: RUN, t: TN, n: 7, sha: SHA, nonce: NONCE_R })}`), 'čas vydání je v popisu i v otisku, každá akce má vlastní otisk');
  assert.ok(gh.posted[1].description.includes(`n=${bMark(KEY, { action: 'approve', run: RUN, t: TN, n: 8, sha: OTHER, nonce: NONCE_X })}`));
  assert.ok(!JSON.stringify(gh.posted).includes(NONCE_X) && !JSON.stringify(gh.posted).includes(NONCE_R), 'nonce samotný do statusu nesmí');
  assert.ok(gh.posted.every((p) => p.description.length <= 140), 'popis max. 140 znaků');
  // Contract: the channel gets rendering data and the button tokens; the HMAC key never leaves the core.
  assert.deepEqual(sent[0].tokens, { approve: NONCE_X, reject: NONCE_R });
  assert.deepEqual([sent[0].kind, sent[0].repo, sent[0].runUrl, sent[0].more], ['b', REPO, 'https://run', 0]);
  assert.deepEqual(sent[0].items.map((i) => [i.n, i.sha, i.what, i.verdict]), [[7, SHA, 'mění scripts/ops/x.mjs', 'bez nálezů'], [8, OTHER, 'mění scripts/ops/x.mjs', 'bez nálezů']]);
  assert.ok(!JSON.stringify(sent).includes(KEY), 'klíč se kanálu nepředává');
  assert.doesNotMatch(JSON.stringify(sent), /evil|schvaluji|SHIP-B-1/, 'titulek PR (text autora) se kanálu nepředává');
  // Hned po žádosti platí (stejný klíč, nonce příslušné akce); cizí nonce ne.
  assert.equal(checkPending(gh.st[SHA], { key: KEY, n: 7, sha: SHA, nonce: NONCE_X, action: 'approve' }, { now: NOW }).ok, true);
  assert.equal(checkPending(gh.st[SHA], { key: KEY, n: 7, sha: SHA, nonce: NONCE_R, action: 'reject' }, { now: NOW }).ok, true);
  assert.equal(checkPending(gh.st[SHA], { key: KEY, n: 7, sha: SHA, nonce: NONCE_R, action: 'approve' }, { now: NOW }).ok, false);
});

test('žádost: PR s novou hlavou se do seznamu nedostane; doručení selže → statusy uzavřené (error); bez klíče / bez běhu → nic', async () => {
  const moved = fakeGh({ heads: { 7: SHA, 8: 'c'.repeat(40) } });
  const sent = [];
  const r = await requestApprovals(moved, items(7, 8), { key: KEY, runId: RUN, rand: makeRand(), deliver: async (req) => { sent.push(req); return { sent: true }; } });
  assert.deepEqual([r.prs, r.changed], [[7], [8]]);
  assert.equal(moved.posted.length, 1);
  assert.deepEqual(sent[0].items.map((i) => i.n), [7], 'žádost jen pro PR, která zůstala');

  const failing = fakeGh();
  const u = await requestApprovals(failing, items(7), { key: KEY, runId: RUN, deliver: async () => ({ sent: false, error: 'HTTP 500' }) });
  assert.equal(u.status, 'unsent');
  assert.match(u.reason, /HTTP 500/);
  assert.deepEqual(failing.posted.map((p) => p.state), ['pending', 'error']);
  // Fail closed: a delivery that returns nothing at all counts as not delivered.
  const mute = fakeGh();
  assert.equal((await requestApprovals(mute, items(7), { key: KEY, runId: RUN, deliver: async () => undefined })).status, 'unsent');
  assert.deepEqual(mute.posted.map((p) => p.state), ['pending', 'error']);

  const deliver = async () => assert.fail('žádost se nesmí doručit');
  assert.equal((await requestApprovals(fakeGh(), items(7), { key: '', runId: RUN, deliver })).status, 'nokey');
  assert.equal((await requestApprovals(fakeGh(), items(7), { key: KEY, runId: 'abc', deliver })).status, 'empty');
  assert.equal((await requestApprovals(fakeGh({ open: { 7: 'closed' } }), items(7), { key: KEY, runId: RUN, deliver })).status, 'empty');
  assert.equal((await requestApprovals(fakeGh(), [], { key: KEY, runId: RUN, deliver })).status, 'empty', 'prázdný seznam = žádná žádost');
});

test('zpráva: verdikt Recenzenta jen z pevných vět, jen od trust.actors a jen pro přesnou hlavu; co mění z důvodů klasifikátoru', () => {
  const c = (login, head, sha = SHA) => ({ user: { login }, body: `${head}\n\ntabulka\n<!-- recenzent:${sha} -->`, created_at: '2026-12-29T10:00:00Z', updated_at: '2026-12-29T10:00:00Z' });
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — schváleno (riziko A)')], SHA, CFG.trust), 'bez nálezů');
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — oprav')], SHA, CFG.trust), 'k opravě');
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — riziko B, review dělá Chat')], SHA, CFG.trust), 'B, reviduje Chat');
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — potřebuje Chat')], SHA, CFG.trust), 'potřebuje Chat');
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — schváleno'), c(OWNER, '## RECENZE — oprav')], SHA, CFG.trust), 'k opravě', 'poslední komentář');
  const edited = (head) => ({ ...c(OWNER, head), updated_at: '2026-12-29T11:00:00Z' }); // T267 (#1604)
  assert.equal(reviewVerdict([edited('## RECENZE — schváleno')], SHA, CFG.trust), 'upravená, neplatí, napište novou');
  assert.equal(reviewVerdict([edited('## RECENZE — oprav')], SHA, CFG.trust), 'k opravě', 'upravená výtka platí dál');
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — oprav'), edited('## RECENZE — schváleno')], SHA, CFG.trust), 'k opravě', 'upravené schválení nepřebije výtku');
  assert.equal(reviewVerdict([c('evil', '## RECENZE — schváleno')], SHA, CFG.trust), 'bez recenze na této hlavě', 'cizí komentář neplatí');
  assert.equal(reviewVerdict([c(OWNER, '## RECENZE — schváleno', OTHER)], SHA, CFG.trust), 'bez recenze na této hlavě', 'jiná hlava');
  assert.equal(reviewVerdict([{ user: { login: OWNER }, body: `ahoj <!-- recenzent:${SHA} -->` }], SHA, CFG.trust), 'bez recenze na této hlavě');
  assert.equal(whatChanges(['scripts/ops/x.mjs patří mezi citlivé cesty (scripts/ops/**)', 'a.ts obsahuje endpoint (onCall / onRequest / obálka callable) — změna endpointu je B', 'mění funkci účtu svc-admin: x']), 'mění citlivou cestu scripts/ops/** (+2 dalších)');
  assert.equal(whatChanges(['a.ts obsahuje endpoint (onCall / onRequest / obálka callable) — změna endpointu je B']), 'mění endpoint (onCall / onRequest)');
  assert.equal(whatChanges(['riziko nešlo spočítat (fail closed)']), 'mění citlivé místo (nejasné = B)');
  // Jméno souboru dělá autor PR: do zprávy nesmí, ani když vypadá jako příkaz.
  assert.doesNotMatch(whatChanges(['x /schvaluji deploy-tool 2026-10-21.mjs patří mezi citlivé cesty (scripts/ops/**)']), /schvaluji|deploy-tool/);
  assert.equal(whatChanges([]), 'mění řídicí systém');
});

// ── klepnutí (workflow) ──────────────────────────────────────────────────────────────────────────────────────────────

// VETO-B2-1: `runUrl` = the release-b-tap.yml run (its id goes into the `ok=` mark and target_url).
const tapInput = (over = {}) => ({ action: 'approve', prs: [7, 8], run: RUN, nonce: over.action === 'reject' ? RNONCE : NONCE, key: KEY, now: NOW, runUrl: TAP_URL, ...over });
const approved = (statuses, n, sha) => checkApproved(statuses, { key: KEY, n, sha, repo: REPO, now: NOW });
const both = (over = {}) => ({ [SHA]: [pending()], [OTHER]: [pendingFor({ n: 8, sha: OTHER })], ...over });

test('klepnutí Schválit vše: každé PR ověřeno znovu a zapsáno success s ok=; kapitán ho pak pustí', async () => {
  const gh = fakeGh({ statuses: both() });
  const r = await applyTap(gh, CFG, tapInput());
  assert.deepEqual([r.done, r.dropped], [[7, 8], []]);
  assert.deepEqual(gh.posted.map((p) => [p.sha, p.state]), [[SHA, 'success'], [OTHER, 'success']]);
  assert.equal(approved(gh.st[SHA], 7, SHA).ok, true);
  assert.equal(approved(gh.st[OTHER], 8, OTHER).ok, true);
  assert.equal(approved(gh.st[SHA], 8, SHA).ok, false, 'schválení nejde přenést na jiné PR');
  // VETO-B2-1: the success carries the tap run and the tap time, target_url leads exactly to the tap run.
  assert.match(gh.posted[0].description, new RegExp(` ok=[0-9a-f]{32} r=${TAP_RUN} at=${Math.floor(NOW / 1000)}$`));
  assert.equal(gh.posted[0].target_url, TAP_URL);
});

test('klepnutí: otisk jiného nonce → odmítnuto; změněná hlava → vypadne; po 24 h neplatí; jiný běh → vypadne', async () => {
  const wrong = await applyTap(fakeGh({ statuses: both() }), CFG, tapInput({ nonce: 'M'.repeat(22) }));
  assert.deepEqual(wrong.done, []);
  assert.match(wrong.dropped[0].reason, /neodpovídá/);

  // PR 8 dostalo po žádosti nový commit: na nové hlavě žádná žádost není, starý pending zůstal na staré.
  const gh = fakeGh({ heads: { 7: SHA, 8: 'c'.repeat(40) }, statuses: both() });
  const moved = await applyTap(gh, CFG, tapInput());
  assert.deepEqual([moved.done, moved.dropped.map((d) => d.n)], [[7], [8]]);
  assert.match(moved.dropped[0].reason, /změnila/);
  assert.equal(gh.posted.length, 1, 'na novou hlavu se nezapíše nic');

  const late = await applyTap(fakeGh({ statuses: both() }), CFG, tapInput({ now: NOW + B_TTL_MS }));
  assert.deepEqual(late.done, []);
  assert.match(late.dropped[0].reason, /vypršela/);

  const run = await applyTap(fakeGh({ statuses: both() }), CFG, tapInput({ run: '1' }));
  assert.match(run.dropped[0].reason, /jiného běhu/);
  assert.deepEqual((await applyTap(fakeGh({ open: { 7: 'closed', 8: 'closed' }, statuses: both() }), CFG, tapInput())).dropped.map((d) => d.reason), ['PR už není otevřené', 'PR už není otevřené']);
});

test('klepnutí na žádost, pro kterou už běžel release-b-tap.yml, nezapíše nic ani při znovu zapsaném pending statusu (review #640, bod 3)', async () => {
  // Starý pending je znovu „nejnovější“ (workflow v PR zapsalo stejný popis) a čas vydání je v platnosti, ale běh pro `r=<běh>` už existuje.
  const gh = fakeGh({ statuses: both() });
  const asked = [];
  const r = await applyTap(gh, CFG, tapInput({ usedBefore: async (run) => { asked.push(run); return true; } }));
  assert.deepEqual([r.done, asked], [[], [RUN]]);
  assert.deepEqual(r.dropped.map((d) => d.n), [7, 8]);
  assert.ok(r.dropped.every((d) => /^už vyřízeno/.test(d.reason)), 'důvod „už vyřízeno“ → schvalovatele neruší');
  assert.equal(gh.posted.length, 0, 'nezapíše se status, štítek ani komentář');
  // Bez dřívějšího běhu (výchozí) se zapíše normálně.
  assert.deepEqual((await applyTap(fakeGh({ statuses: both() }), CFG, tapInput())).done, [7, 8]);
});

test('druhé klepnutí → nic (status je uzavřený, nezapíše se ani komentář)', async () => {
  const gh = fakeGh({ statuses: both() });
  assert.deepEqual((await applyTap(gh, CFG, tapInput())).done, [7, 8]);
  const before = gh.posted.length;
  const again = await applyTap(gh, CFG, tapInput());
  assert.deepEqual(again.done, []);
  assert.match(again.dropped[0].reason, /už vyřízeno \(success\)/);
  assert.equal(gh.posted.length, before);
  // Po zamítnutí to platí stejně.
  const rej = fakeGh({ statuses: both() });
  await applyTap(rej, CFG, tapInput({ action: 'reject' }));
  const n = rej.posted.length;
  assert.match((await applyTap(rej, CFG, tapInput({ action: 'reject' }))).dropped[0].reason, /už vyřízeno \(failure\)/);
  assert.equal(rej.posted.length, n);
});

test('Zamítnout → failure + ship-blocked + needs-human + sundaný ready-to-ship + komentář s podpisem; schválení se nezapíše', async () => {
  const gh = fakeGh({ statuses: both() });
  const r = await applyTap(gh, CFG, tapInput({ action: 'reject', prs: [7] }));
  assert.deepEqual(r.done, [7]);
  assert.equal(gh.posted[0].state, 'failure');
  assert.equal(approved(gh.st[SHA], 7, SHA).ok, false, 'zamítnuto ≠ schváleno');
  const labels = gh.posted.find((p) => p.path === '/issues/7/labels');
  assert.deepEqual(labels.labels, ['ship-blocked', 'needs-human']);
  assert.ok(gh.calls.some(([m, p]) => m === 'DELETE' && p === '/issues/7/labels/ready-to-ship'));
  const comment = gh.posted.find((p) => p.path === '/issues/7/comments');
  assert.match(comment.body, /zamítnuta klepnutím/);
  assert.match(comment.body, /_Generated by \[Claude Code\]\(https:\/\/claude\.ai\/code\)_$/);
});

test('VETO-B2-1: Schválit bez čitelného odkazu na běh tapu (nebo z jiného repa) success nezapíše → dropped s důvodem; Zamítnout odkaz nepotřebuje', async () => {
  for (const runUrl of ['', 'https://run', `https://github.com/${REPO}/actions/runs/abc`, `https://github.com/evil/r/actions/runs/${TAP_RUN}`, `${TAP_URL}/attempts/2`]) {
    const gh = fakeGh({ statuses: both() });
    const r = await applyTap(gh, CFG, tapInput({ runUrl }));
    assert.deepEqual([r.done, r.dropped.map((d) => d.n)], [[], [7, 8]], runUrl);
    assert.match(r.dropped[0].reason, /chybí odkaz na běh klepnutí/);
    assert.equal(gh.posted.length, 0, `nic se nezapíše (${runUrl})`);
  }
  assert.deepEqual((await applyTap(fakeGh({ statuses: both() }), CFG, tapInput({ action: 'reject', runUrl: '' }))).done, [7, 8]);
});

test('vstupy workflow_dispatch jsou cizí text → striktní tvary', () => {
  assert.deepEqual(parseTapInputs({ action: 'approve', prs: '7,8', run: RUN, nonce: NONCE }), { action: 'approve', prs: [7, 8], run: RUN, nonce: NONCE });
  for (const bad of [{ action: 'merge' }, { prs: '7;8' }, { prs: '7,7' }, { prs: '' }, { prs: '1,2,3,4,5,6,7' }, { run: '0' }, { run: 'abc' }, { nonce: 'krátký' }, { nonce: `${NONCE}x` }]) {
    assert.equal(parseTapInputs({ action: 'approve', prs: '7', run: RUN, nonce: NONCE, ...bad }), null, JSON.stringify(bad));
  }
});

// ── SHIP-B-2: jednorázovost ───────────────────────────────────────────────────────────────────────────────────


// ── SHIP-B-2: jednorázovost ze statusů, které nejdou smazat ───────────────────────────────────────────────────────────────

const iso = (ms) => new Date(ms).toISOString();
const failure = (createdMs) => ({ context: B_CONTEXT, state: 'failure', description: 'Zamítnuto klepnutím ', created_at: iso(createdMs), creator: { login: 'github-actions[bot]' } });
// Workflow v PR zapíše starý popis (`r= t= n=`) znovu: nový created_at, stejné `t` i otisk.
const replayed = (createdMs, over = {}) => pending({ created_at: iso(createdMs), ...over });

test('SHIP-B-2: smazaný běh + znovu zapsaný pending po zamítnutí → klepnutí odmítnuto, nic se nezapíše', async () => {
  // Pořadí od nejnovějšího: replay, zamítnutí, původní pending. usedBefore = false (běh smazán / seznam zahlcen).
  const rejectedAt = (T + 600) * 1000;
  const gh = fakeGh({ statuses: { [SHA]: [replayed(NOW - 60_000), failure(rejectedAt), pending()], [OTHER]: [pendingFor({ n: 8, sha: OTHER })] } });
  const r = await applyTap(gh, CFG, tapInput({ prs: [7], usedBefore: async () => false }));
  assert.deepEqual(r.done, []);
  assert.match(r.dropped[0].reason, /^už vyřízeno/, 'tiché — schvalovatele neruší');
  assert.equal(gh.posted.length, 0, 'ani status, ani štítek, ani komentář');
  // Totéž po schválení (success) a po chybě (error): obnovit nejde nic terminálního.
  for (const state of ['success', 'error']) {
    const g = fakeGh({ statuses: { [SHA]: [replayed(NOW - 60_000), { ...failure(rejectedAt), state }, pending()] } });
    const x = await applyTap(g, CFG, tapInput({ prs: [7] }));
    assert.deepEqual([x.done, g.posted.length], [[], 0], state);
  }
});

test('SHIP-B-2: kanál i applyTap sdílejí pravidlo — kontrola samotného checkPending nad celým výpisem', () => {
  const rejectedAt = (T + 600) * 1000;
  const stack = [replayed(NOW - 60_000), failure(rejectedAt), pending()];
  const r = checkPending(stack, { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: NOW });
  assert.equal(r.ok, false);
  assert.match(r.reason, /^už vyřízeno/);
  // Bez zamítnutí (jen replay nad původním pending) žádost pořád platí — jednorázovost drží až první klepnutí.
  assert.equal(checkPending([replayed(NOW - 60_000), pending()], { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: NOW }).ok, true);
  // Terminální status bez čitelného času se bere jako vyřízený (fail-closed).
  assert.equal(checkPending([pending(), { ...failure(0), created_at: 'nesmysl' }], { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: NOW }).ok, false);
});

test('SHIP-B-2: nová žádost po zamítnutí (nový běh 11:30 / 19:30, nové t) platí; starší zamítnutí nevadí', async () => {
  const rejectedAt = (T + 600) * 1000;
  const T2 = T + 10 * 3600; // další okno
  const RUN2 = '5555';
  const NONCE2 = 'M'.repeat(22);
  const fresh = pendingFor({ n: 7, sha: SHA, t: T2, run: RUN2, nonce: NONCE2, rnonce: 'Q'.repeat(22) }, { created_at: iso(T2 * 1000) });
  const gh = fakeGh({ statuses: { [SHA]: [fresh, failure(rejectedAt), pending()] } });
  const r = await applyTap(gh, CFG, tapInput({ prs: [7], run: RUN2, nonce: NONCE2, now: (T2 + 3600) * 1000 }));
  assert.deepEqual([r.done, r.dropped], [[7], []]);
  assert.equal(gh.posted[0].state, 'success');
  // Staré tlačítko (původní run a nonce) na téže hlavě už neplatí.
  const old = await applyTap(fakeGh({ statuses: { [SHA]: [fresh, failure(rejectedAt), pending()] } }), CFG, tapInput({ prs: [7], now: (T2 + 3600) * 1000 }));
  assert.deepEqual(old.done, []);
});

test('SHIP-B-2: applyTap čte statusy po všech stránkách (paginate), ne jen prvních 100', async () => {
  const gh = fakeGh({ statuses: both() });
  const seen = [];
  const inner = gh.paginate;
  gh.paginate = async (path) => { seen.push(path); return inner(path); };
  await applyTap(gh, CFG, tapInput({ prs: [7] }));
  assert.deepEqual(seen, [`/commits/${SHA}/statuses`]);
});

test('SHIP-B-2: nonce zamítnutí s action=approve se odmítne (a naopak), nic se nezapíše', async () => {
  // Scénář: nonce Zamítnout unikl z logu zrušeného a znovu spuštěného běhu; útočník ho pošle jako schválení.
  const gh = fakeGh({ statuses: both() });
  const r = await applyTap(gh, CFG, tapInput({ action: 'approve', nonce: RNONCE }));
  assert.deepEqual(r.done, []);
  assert.ok(r.dropped.every((d) => /neodpovídá/.test(d.reason)));
  const back = await applyTap(gh, CFG, tapInput({ action: 'reject', nonce: NONCE }));
  assert.deepEqual(back.done, []);
  assert.equal(gh.posted.length, 0, 'ani status, ani štítek, ani komentář');
  // Správné nonce pro příslušnou akci projdou.
  assert.deepEqual((await applyTap(fakeGh({ statuses: both() }), CFG, tapInput({ action: 'reject' }))).done, [7, 8]);
});

test('SHIP-B-2: výpis statusů delší než 30 stránek (strict paginate vyhodí výjimku) → PR vypadne, nic se nezapíše', async () => {
  const gh = fakeGh({ statuses: both() });
  const modes = [];
  gh.paginate = async (path, opts) => { modes.push(opts); throw new Error(`výpis ${path} má víc než 30 stránek`); };
  const r = await applyTap(gh, CFG, tapInput());
  assert.deepEqual(r.done, []);
  assert.deepEqual(r.dropped.map((d) => d.n), [7, 8]);
  assert.match(r.dropped[0].reason, /statusy nejdou načíst celé/);
  assert.ok(modes.every((m) => m?.strict === true), 'tap čte statusy ve strict režimu');
  assert.equal(gh.posted.length, 0);
});
