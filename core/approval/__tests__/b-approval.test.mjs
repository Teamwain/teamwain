// Ported from <upstream> scripts/release/__tests__/b-approval.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); fixtures: acme/demo, acme-owner, default branch main.
// SHIP-B-1: marks, request state, captain gate, risk gate - node --test, no network. Request/tap flow: b-approval-flow.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bMark, bOkMark, newNonce, checkPending, checkApproved, approvedHint, bApprovalOk,
  approvedChain, approvedHintChain, pendingDescription, approvedDescription, B_TTL_MS, B_MAX_PRS,
} from '#core/approval/b-approval.mjs';
import { applyRiskGate, riskGate } from '#core/risk/pr-risk.mjs';
import { baseRef } from '#core/approval/review-record.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { cfg, BASE, REVIEW_KEY, status, reviewGh, repoWithPr, pullOf, OWNER, KEY, SHA, OTHER, NONCE, RNONCE, RUN, NOW, T, MARK, RMARK, OK_MARK, CFG, REPO, TAP_RUN, AT, pending, pendingFor, success } from './helpers.mjs';

test('otisky: HMAC přes běh, PR, sha, nonce a čas vydání (pending) a přes PR, sha, běh tapu a čas klepnutí (success); bez klíče nejdou', () => {
  const base = { action: 'approve', run: RUN, t: T, n: 7, sha: SHA, nonce: NONCE };
  assert.equal(bMark(KEY, base), MARK);
  assert.equal(bMark(KEY, { ...base, action: 'reject', nonce: RNONCE }), RMARK);
  assert.notEqual(bMark(KEY, { ...base, action: 'reject' }), MARK, 'otisk je vázaný i na akci (SHIP-B-2)');
  assert.throws(() => bMark(KEY, { ...base, action: 'merge' }), /neznámá akce/);
  const ok = { n: 7, sha: SHA, run: TAP_RUN, at: AT };
  assert.equal(bOkMark(KEY, ok), OK_MARK);
  for (const other of [{ action: 'reject' }, { run: '1' }, { t: T + 1 }, { n: 8 }, { sha: OTHER }, { nonce: 'M'.repeat(22) }]) {
    assert.notEqual(bMark(KEY, { ...base, ...other }), MARK, JSON.stringify(other));
  }
  for (const other of [{ n: 8 }, { sha: OTHER }, { run: '5152' }, { at: AT + 1 }]) assert.notEqual(bOkMark(KEY, { ...ok, ...other }), OK_MARK, JSON.stringify(other));
  assert.throws(() => bOkMark(KEY, { n: 7, sha: SHA }), /id běhu tapu/, 'starý tvar bez r/at se nespočítá');
  assert.throws(() => bMark('', base), /RELEASE_APPROVAL_HMAC_KEY/);
  assert.throws(() => bOkMark('krátký', ok), /kratší než 32/);
  assert.ok(pendingDescription({ run: '9'.repeat(15), t: T, mark: MARK, rejectMark: RMARK }).length <= 140, 'popis statusu max. 140 znaků');
  assert.ok(approvedDescription({ mark: OK_MARK, run: '9'.repeat(15), at: AT }).length <= 140);
});

test('žádost čeká: platná / prošlá / uzavřená / cizí autor / jiný nonce, PR, sha, běh, čas / novější žádost / z budoucnosti', () => {
  const ok = (statuses, input = {}, now = NOW) => checkPending(statuses, { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve', ...input }, { now });
  assert.deepEqual(ok([pending()]), { ok: true, run: RUN, issuedAt: T * 1000 });
  assert.match(ok([pending()], {}, T * 1000 + B_TTL_MS + 1000).reason, /vypršela/, 'po 24 h od vydání neplatí');
  assert.equal(ok([pending()], {}, T * 1000 + B_TTL_MS - 1000).ok, true, 'těsně před 24 h ještě platí');
  assert.match(ok([pending({ state: 'success' })]).reason, /už vyřízeno \(success\)/);
  assert.match(ok([pending({ state: 'failure' })]).reason, /už vyřízeno \(failure\)/);
  assert.match(ok([pending({ creator: { login: OWNER } })]).reason, /nezaložil kapitán/);
  assert.match(ok([pending()], { nonce: 'M'.repeat(22) }).reason, /neodpovídá/, 'otisk jiného nonce → odmítnuto');
  assert.match(ok([pending()], { n: 8 }).reason, /neodpovídá/);
  assert.match(ok([pending()], { sha: OTHER }).reason, /neodpovídá/);
  assert.match(ok([pending({ description: pendingDescription({ run: '1', t: T, mark: MARK, rejectMark: RMARK }) })]).reason, /neodpovídá/, 'běh v popisu je součástí otisku');
  assert.match(ok([pending({ description: pendingDescription({ run: RUN, t: T + 60, mark: MARK, rejectMark: RMARK }) })]).reason, /neodpovídá/, 'čas vydání v popisu je součástí otisku');
  assert.match(ok([pendingFor({}, { description: pendingDescription({ run: RUN, t: T, mark: 'f'.repeat(32), rejectMark: 'e'.repeat(32) }) }), pending()]).reason, /neodpovídá/, 'novější žádost má jiný nonce');
  assert.match(ok([]).reason, /změnila/, 'nová hlava nemá žádnou žádost');
  assert.match(ok([pendingFor({ t: Math.floor(NOW / 1000) + 3600 })]).reason, /budoucnosti/);
  assert.match(ok([pending({ description: 'Čeká na klepnutí · r=4242 n=' + MARK })]).reason, /neodpovídá/, 'starý tvar popisu bez t se nepřijme');
});

test('platnost 24 h nejde prodloužit: znovu zapsaný starý popis má čerstvé created_at, ale vydání se nemění (review #640, bod 3)', () => {
  const ok = (statuses, now) => checkPending(statuses, { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now });
  const later = T * 1000 + B_TTL_MS + 3600 * 1000;
  // Workflow v PR s github.token zapíše TENTÝŽ popis znovu, teď: created_at je čerstvé, `t` a otisk jsou staré.
  const replayed = pending({ created_at: new Date(later - 60 * 1000).toISOString() });
  assert.match(ok([replayed], later).reason, /vypršela/);
  assert.equal(ok([replayed], T * 1000 + 3600 * 1000).ok, true, 'v době platnosti je žádost platná stejně jako původní');
  // Podvrh nového `t` bez klíče: otisk nesedí.
  const forged = pending({ description: pendingDescription({ run: RUN, t: Math.floor(later / 1000), mark: MARK, rejectMark: RMARK }) });
  assert.match(ok([forged], later).reason, /neodpovídá/);
});

test('brána kapitána: success s platným ok= na přesné hlavě; jiná hlava, PR, autor, pending nebo podvržený otisk ne', async () => {
  const ok = (statuses, input = {}) => checkApproved(statuses, { key: KEY, n: 7, sha: SHA, repo: REPO, now: NOW, ...input });
  assert.deepEqual(ok([success()]), { ok: true });
  assert.match(ok([]).reason, /bez klepnutí/);
  assert.match(ok([pending()]).reason, /stav pending/);
  assert.match(ok([success({ state: 'failure' })]).reason, /zamítnuto \(failure/, 'zamítnuto není schváleno (veto, #1013)');
  assert.match(ok([success({ creator: { login: OWNER } })]).reason, /nezaložil kapitán/);
  assert.match(ok([success()], { sha: OTHER }).reason, /neplatný otisk/, 'success z jiné hlavy');
  assert.match(ok([success()], { n: 8 }).reason, /neplatný otisk/, 'success z jiného PR');
  assert.match(ok([success({ description: approvedDescription({ mark: '0'.repeat(32), run: TAP_RUN, at: AT }) })]).reason, /neplatný otisk/, 'podvržený success (workflow v PR bez klíče)');
  assert.match(ok([success({ description: 'Schváleno' })]).reason, /neplatný otisk/);
  assert.match(ok([pending({ state: 'pending' }), success()]).reason, /stav pending/, 'rozhoduje nejnovější status');
  assert.equal(approvedHint([success()], { now: NOW }), true, 'plán (bez klíče) vidí tvar');
  assert.equal(approvedHint([pending()], { now: NOW }), false);
  assert.equal(approvedHint([success({ creator: { login: 'evil' } })], { now: NOW }), false);
  const gh = { repo: REPO, paginate: async (path, opts) => { assert.equal(path, `/commits/${SHA}/statuses`); assert.equal(opts?.strict, true); return [success()]; } };
  assert.equal(await bApprovalOk(gh, { key: KEY, n: 7, sha: SHA, now: NOW }), true);
  assert.equal(await bApprovalOk(gh, { key: '', n: 7, sha: SHA, now: NOW }), false);
});

// ── plán a brána v jobu verify ───────────────────────────────────────────────────────────────────────────────────────

test('B bez success → odloženo; B se success → pustí se; A vždy; bez requireTap nic nefiltruje', () => {
  const prs = [{ number: 1, risk: 'A' }, { number: 2, risk: 'B', riskReasons: ['scripts/ops/x.mjs patří mezi citlivé cesty (scripts/ops/**)'] }, { number: 3, risk: 'B', bApproved: true }, { number: 4 }];
  const g = applyRiskGate(prs, CFG);
  assert.deepEqual(g.kept.map((p) => p.number), [1, 3]);
  assert.deepEqual(g.deferred.map((p) => [p.number, p.kind]), [[2, 'risk-b'], [4, 'risk-b']], 'PR bez spočítaného rizika = B');
  assert.match(g.deferred[0].reason, /čeká na schválení B/);
  assert.equal(applyRiskGate(prs, { riskB: { requireTap: false } }).kept.length, 4);

  const risk = { level: 'B', reasons: ['x'] };
  assert.equal(riskGate({ risk, planRisk: 'B', requireTap: true }).ok, false);
  assert.equal(riskGate({ risk, planRisk: 'B', requireTap: true, tapApproved: false }).ok, false);
  assert.equal(riskGate({ risk, planRisk: 'B', requireTap: true, tapApproved: true }).ok, true);
  assert.equal(riskGate({ risk, planRisk: 'B', requireTap: true, tapApproved: 'yes' }).ok, false, 'jen přesné true');
  assert.match(riskGate({ risk: { level: 'A' }, planRisk: 'B', requireTap: true, tapApproved: true }).reason, /riziko se po plánu změnilo/, 'schválení nepřebije změnu rizika');
});

test('verify: reviewPr pustí B s requireTap jen s klepnutím na ověřené hlavě (tapOk); bez něj, se zamítnutím i bez funkce čeká; výjimka sítě probublá', async () => {
  const r = repoWithPr();
  try {
    const BAD = { level: 'B', reasons: ['scripts/ops/x.mjs patří mezi citlivé cesty'] };
    const tapCfg = { ...cfg, riskB: { requireTap: true } };
    const make = (over = {}) => ({ gh: reviewGh({ commits: [r.x], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(r.x) }), git: r.git, cfg: tapCfg, defaultBranch: BASE, key: REVIEW_KEY, planRisk: { 7: 'B' }, riskConfig: {}, computeRisk: async () => BAD, ...over });
    const seen = [];
    const ok = await reviewPr(make({ tapOk: async (n, chain) => { seen.push([n, chain]); return true; } }), 7);
    assert.deepEqual([ok.kind, ok.tapped, ok.risk.level], ['accept', true, 'B']);
    assert.deepEqual(seen, [[7, [r.x]]], 'klepnutí se hledá na ověřené hlavě (celý řetěz najednou, #1013)');
    for (const tapOk of [async () => false, async () => 'yes', undefined]) {
      const d = await reviewPr(make({ tapOk }), 7);
      assert.equal(d.kind, 'defer');
      assert.match(d.reason, /čeká na schválení B/);
    }
    await assert.rejects(() => reviewPr(make({ tapOk: async () => { throw new Error('HTTP 502'); } }), 7), /HTTP 502/);
    // Riziko A klepnutí nehledá; bez requireTap taky ne.
    let asked = 0;
    const a = await reviewPr(make({ computeRisk: async () => ({ level: 'A', reasons: ['ok'] }), planRisk: { 7: 'A' }, tapOk: async () => { asked += 1; return true; } }), 7);
    assert.deepEqual([a.kind, a.tapped, asked], ['accept', false, 0]);
    const off = await reviewPr(make({ cfg: { ...cfg, riskB: { requireTap: false } }, tapOk: async () => { asked += 1; return true; } }), 7);
    assert.deepEqual([off.kind, off.tapped, asked], ['accept', false, 0]);
  } finally { r.cleanup(); }
});

test('klepnutí platí i pro hlavu odvozenou od odklepnuté čistým merge masteru (po update-branch, který se nedokončil); ruční commit ne', async () => {
  const r = repoWithPr();
  try {
    const run = (cmd) => r.git(cmd);
    run(['checkout', '-q', BASE]);
    r.commit({ 'other.md': 'm\n' }, 'master 1');
    run(['checkout', '-q', 'feat']);
    run(['merge', '-q', '--no-edit', BASE]);
    const derived = run(['rev-parse', 'HEAD']).stdout.trim();
    run(['update-ref', 'refs/remotes/origin/' + BASE, BASE]); // ref, který v klonu kapitána používá verifyReview i approvedChain
    const manual = r.commit({ 'src/feature.ts': 'export const f = 2;\n' }, 'po klepnutí');
    assert.deepEqual(approvedChain(r.git, derived, { base: baseRef(BASE) }), [derived, r.x]);
    assert.deepEqual(approvedChain(r.git, manual, { base: baseRef(BASE) }), [manual], 'obyčejný commit po klepnutí řetěz přeruší');
    // reviewPr: klepnutí je na předkovi `r.x`, hlava `derived` je od něj odvozená → projde bez druhého klepnutí.
    const asked = [];
    const tapOk = async (n, chain) => { asked.push(...chain); return chain.includes(r.x); };
    const BAD = { level: 'B', reasons: ['scripts/ops/x.mjs patří mezi citlivé cesty (scripts/ops/**)'] };
    const ctx = (head, over = {}) => ({ gh: reviewGh({ commits: [r.x, head], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(head) }), git: r.git, cfg: { ...cfg, riskB: { requireTap: true } }, defaultBranch: BASE, key: REVIEW_KEY, planRisk: { 7: 'B' }, riskConfig: {}, computeRisk: async () => BAD, ...over });
    const ok = await reviewPr(ctx(derived, { tapOk }), 7);
    assert.deepEqual([ok.kind, ok.tapped, asked], ['accept', true, [derived, r.x]]);
    // Ruční commit po klepnutí: hlava není odvozená → PR je „změněno po review“ dřív, než by klepnutí hrálo roli.
    const changed = await reviewPr(ctx(manual, { tapOk: async () => true }), 7);
    assert.equal(changed.kind, 'reject');
  } finally { r.cleanup(); }
});

test('plán: odklepnutí se hledá i na předku hlavy přes API (první rodič dvourodičového commitu); jinak PR čeká na nové klepnutí', async () => {
  const P = 'c'.repeat(40);
  const gh = (approved) => ({ call: async (m, path) => {
    if (path === `/commits/${SHA}/statuses?per_page=100`) return [];
    if (path === `/commits/${SHA}`) return { parents: [{ sha: P }, { sha: OTHER }] };
    if (path === `/commits/${P}/statuses?per_page=100`) return approved ? [success()] : [];
    if (path === `/commits/${P}`) return { parents: [{ sha: 'd'.repeat(40) }] };
    throw new Error(path);
  } });
  assert.equal(await approvedHintChain(gh(true), SHA, { now: NOW }), true);
  assert.equal(await approvedHintChain(gh(false), SHA, { now: NOW }), false);
  assert.equal(await approvedHintChain(gh(true), SHA), false, 'VETO-B2-1: odvozené odklepnutí starší 24 h plán nevidí');
});

test('SHIP-B-2: Schválit a Zamítnout mají vlastní nonce — nonce zamítnutí s akcí approve neprojde (a naopak)', () => {
  const ok = (action, nonce) => checkPending([pendingFor()], { key: KEY, n: 7, sha: SHA, nonce, action }, { now: NOW });
  assert.equal(ok('approve', NONCE).ok, true);
  assert.equal(ok('reject', RNONCE).ok, true);
  assert.match(ok('approve', RNONCE).reason, /neodpovídá/, 'nonce zamítnutí (třeba z logu) neschválí');
  assert.match(ok('reject', NONCE).reason, /neodpovídá/, 'nonce schválení nezamítne');
  assert.match(ok('merge', NONCE).reason, /neznámá akce/);
  assert.match(ok(undefined, NONCE).reason, /neznámá akce/);
  // Popis bez `x=` (starý tvar s jedním otiskem) se nepřijme.
  assert.match(checkPending([pending({ description: `Čeká · r=${RUN} t=${T} n=${MARK}` })], { key: KEY, n: 7, sha: SHA, nonce: NONCE, action: 'approve' }, { now: NOW }).reason, /neodpovídá/);
});

// ── B-TAP-FIX-2 (#739): odvozené odklepnutí a viditelnost ──────────────────────────────────────────────────────────────────

test('approvedHintStep: 0 = status přímo na hlavě, 1 = na předku přes merge masteru, -1 = nikde', async () => {
  const { approvedHintStep } = await import('#core/approval/b-approval.mjs');
  const P = 'c'.repeat(40);
  const gh = (onHead, onParent) => ({ call: async (m, path) => {
    if (path === `/commits/${SHA}/statuses?per_page=100`) return onHead ? [success()] : [];
    if (path === `/commits/${SHA}`) return { parents: [{ sha: P }, { sha: OTHER }] };
    if (path === `/commits/${P}/statuses?per_page=100`) return onParent ? [success()] : [];
    if (path === `/commits/${P}`) return { parents: [{ sha: 'd'.repeat(40) }] };
    throw new Error(path);
  } });
  assert.equal(await approvedHintStep(gh(true, false), SHA, { now: NOW }), 0);
  assert.equal(await approvedHintStep(gh(false, true), SHA, { now: NOW }), 1);
  assert.equal(await approvedHintStep(gh(false, false), SHA, { now: NOW }), -1);
});

test('skippedMessage: jedna tichá zpráva jen při ručním běhu; timer nic neposílá', async () => {
  const { skippedMessage } = await import('#core/approval/b-approval-pending.mjs');
  const skipped = [{ n: 721, reason: 'riziko je A' }, { n: 723, reason: 'hlava se mezitím změnila' }];
  assert.equal(skippedMessage(skipped, { manual: false }), '');
  assert.equal(skippedMessage([], { manual: true }), '');
  const msg = skippedMessage(skipped, { manual: true });
  assert.equal(msg.split('\n').length, 2);
  assert.match(msg, /^✅ #721 nelze nabídnout k klepnutí: riziko je A/);
});
