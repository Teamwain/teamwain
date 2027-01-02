// Ported from <upstream> scripts/release/__tests__/b-veto.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); generic fixture data (core/fixtures/project), default branch `main`.
// VETO-B2-4 (#1009): kapitán zná veto B2 — vetoReady / vetoPlanState / headEventSeen, vetoOk ve verify (makeVetoOk), reviewPr s vetoOk,
// applyRiskGate s bVetoHint / vetoWait a zapojení v captain-plan / captain-review (sebetest na zdroji). node --test, bez sítě; klíče za běhu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, publicKeyOf, signVerdict, signedDescription } from '#core/approval/recenzent-sign.mjs';
import { HEAD_EVENTS, headEventSeen, makeVetoOk, planVetoFields, planVetoState, vetoPlanLine, vetoPlanState, vetoReady } from '#core/approval/b-veto.mjs';
import { endpointReasonTexts } from '#core/approval/veto-paths.mjs';
import { applyRiskGate } from '#core/risk/pr-risk.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { cfg as baseCfg, REVIEW_KEY as KEY, status as reviewStatus, reviewGh as fakeGh, repoWithPr, pullOf, runtimeSa, riskConfig } from './helpers.mjs';

const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const PUB = publicKeyOf(PEM);
const REPO = 'acme/demo';
const SHA = 'a'.repeat(40);
const PARENT = 'c'.repeat(40);
const N = 42;
const NOW = 1_800_000_000;
const T = NOW - 3600;
const NB = T + 50 * 60 + 120; // < NOW
const cfg = { ...baseCfg, riskB: { ...baseCfg.riskB, mode: 'veto', recenzent: { ...baseCfg.riskB.recenzent, publicKey: PUB } } };
const tapCfg = { ...cfg, riskB: { ...cfg.riskB, mode: 'tap' } };

const signed = ({ tag = 'veto', repo = REPO, n = N, sha = SHA, t = T, nb = NB, state = 'success' } = {}) => {
  const f = { tag, repo, n, sha, t, nb };
  return { context: RECENZENT_CONTEXT, state, description: signedDescription({ tag, t, nb, sig: signVerdict(PEM, f) }), creator: { login: 'acme-owner' } };
};
const reject = (state = 'failure') => ({ context: REJECT_CONTEXT, state, description: 'veto', creator: { login: 'acme-owner' } });
const iso = (s) => new Date(s * 1000).toISOString();
const ready = (o = {}) => vetoReady({ statuses: [signed()], events: [], repo: REPO, n: N, sha: SHA, cfg, now: NOW, ...o });

test('vetoReady: podpis na přesné hlavě po nb → ok; před nb → wait; režim tap → ne bez dotazu', () => {
  assert.deepEqual(ready(), { ok: true, t: T, nb: NB, reason: 'ok' });
  const w = ready({ now: NB - 1 });
  assert.equal(w.ok, false); assert.equal(w.wait, true);
  assert.equal(ready({ cfg: tapCfg }).ok, false);
  assert.equal(ready({ cfg: tapCfg, statuses: undefined }).reason, 'režim tap');
  // chybějící klíč v konfiguraci → ne
  assert.equal(ready({ cfg: { ...cfg, riskB: { ...cfg.riskB, recenzent: { ...cfg.riskB.recenzent, publicKey: '' } } } }).ok, false);
});

test('vetoReady: b-reject (failure, samotný success, failure→success, na 2. stránce) → block veto', () => {
  const filler = Array.from({ length: 150 }, (_, i) => ({ context: `ci/${i}`, state: 'success' }));
  for (const list of [[signed(), reject()], [signed(), reject('success')], [reject('failure'), reject('success'), signed()], [signed(), ...filler, reject()]]) {
    const r = ready({ statuses: list });
    assert.equal(r.ok, false); assert.equal(r.block, 'veto');
  }
});

test('vetoReady: podpis jen na předkovi, tag stin, failure Recenzenta, jiné repo / PR → ne', () => {
  assert.equal(ready({ statuses: [signed({ sha: PARENT })] }).ok, false, 'podpis předka (update-branch) na hlavu neplatí');
  assert.equal(ready({ statuses: [signed({ tag: 'stin' })] }).ok, false);
  assert.equal(ready({ statuses: [signed(), { context: RECENZENT_CONTEXT, state: 'failure', description: 'Recenzent B ✗ vyprselo' }] }).ok, false);
  assert.equal(ready({ statuses: [signed({ repo: 'ACME/demo' })] }).ok, false, 'repo musí být přesně gh.repo');
  assert.equal(ready({ repo: 'acme/demo2' }).ok, false);
  assert.equal(ready({ statuses: [signed({ n: N + 1 })] }).ok, false);
  assert.equal(ready({ statuses: 'x' }).ok, false);
});

test('timeline: každá z 5 událostí od t − 300 → block head; starší nevadí; nečitelný čas → block', () => {
  assert.equal(HEAD_EVENTS.length, 5);
  for (const event of HEAD_EVENTS) {
    const r = ready({ events: [{ event, created_at: iso(T - 300) }] });
    assert.equal(r.block, 'head', event);
    assert.equal(ready({ events: [{ event, created_at: iso(T - 301) }] }).ok, true, `${event} starší`);
    assert.equal(ready({ events: [{ event, created_at: 'včera' }] }).block, 'head');
    assert.equal(ready({ events: [{ event }] }).block, 'head');
  }
  assert.equal(ready({ events: [{ event: 'commented', created_at: iso(NOW) }, { event: 'labeled', created_at: iso(NOW) }] }).ok, true);
  assert.equal(ready({ events: null }).ok, false);
  assert.equal(headEventSeen([], { t: 0 }), true);
});

const plan = (o = {}) => vetoPlanState({ statuses: [signed()], events: [], repo: REPO, n: N, sha: SHA, cfg, now: NOW, labeledAt: iso(NOW - 600), ...o });

test('vetoPlanState: všech 5 stavů; štítek starší signWaitMin → tap; cokoli nečitelné → tap', () => {
  assert.equal(cfg.riskB.recenzent.signWaitMin, 60);
  assert.equal(plan(), 'ready');
  assert.equal(plan({ now: NB - 1 }), 'wait-nb');
  assert.equal(plan({ statuses: [] }), 'wait-sign');
  assert.equal(plan({ statuses: [signed(), reject('success')] }), 'vetoed');
  assert.equal(plan({ statuses: [], labeledAt: iso(NOW - 3600) }), 'tap', 'čekání na podpis vypršelo');
  assert.equal(plan({ statuses: [{ context: RECENZENT_CONTEXT, state: 'failure', description: 'x' }] }), 'tap');
  assert.equal(plan({ statuses: [signed({ tag: 'stin' })] }), 'tap', 'stínový podpis = status v kontextu, ne čekání');
  assert.equal(plan({ statuses: [], labeledAt: undefined }), 'tap');
  assert.equal(plan({ statuses: [], cfg: { ...cfg, riskB: { ...cfg.riskB, recenzent: { ...cfg.riskB.recenzent, signWaitMin: undefined } } } }), 'tap');
  assert.equal(plan({ statuses: null }), 'tap', 'nečitelný výpis není veto, ale klepnutí');
  assert.equal(plan({ events: [{ event: 'head_ref_force_pushed', created_at: iso(T) }] }), 'tap');
  assert.equal(plan({ cfg: tapCfg }), 'tap');
  assert.deepEqual(planVetoFields('ready'), { vetoState: 'ready', bVetoHint: true });
  for (const s of ['wait-nb', 'wait-sign', 'vetoed']) assert.equal(typeof planVetoFields(s).vetoWait, 'string');
  assert.deepEqual(planVetoFields('tap'), { vetoState: 'tap' });
  // #1068 (ŘEZ 2 bod 6): důvod veta říká obě cesty — /veto (b-reject) i Zamítnout v kanálu (b-approval failure).
  assert.equal(planVetoFields('vetoed').vetoWait, 'vlastník dal veto (b-reject nebo Zamítnout)');
  assert.equal(vetoPlanLine([{ vetoState: 'ready' }, { vetoState: 'wait-sign' }, { vetoState: 'wait-sign' }, { vetoState: 'vetoed' }, {}]), 'veto: připraveno 1, čeká na podpis 2, na lhůtu 0, vetováno 1');
});

test('planVetoState: nezpůsobilé (tapPaths) / režim tap → tap bez dotazu; výjimka → tap', async () => {
  const calls = [];
  const gh = vetoGh();
  const statusesOf = async (sha) => { calls.push(sha); return [signed()]; };
  const base = { n: N, sha: SHA, title: 'Fix x', riskReasons: [endpointReasonTexts(EP)[0]], labeledAt: iso(NOW - 600), cfg, runtimeSa, riskConfig, defaultBranch: 'main', statusesOf, now: NOW };
  assert.equal(await planVetoState(gh, { ...base, files: [EP] }), 'ready');
  calls.length = 0;
  gh.log.length = 0;
  assert.equal(await planVetoState(gh, { ...base, files: ['src/index.ts'], riskReasons: [endpointReasonTexts('src/index.ts')[0]] }), 'tap');
  assert.equal(await planVetoState(gh, { ...base, files: [EP], cfg: tapCfg }), 'tap');
  assert.deepEqual([calls, gh.log], [[], []], 'bez dotazu');
  assert.equal(await planVetoState({ repo: REPO, paginate: async () => { throw new Error('403'); } }, { ...base, files: [EP] }), 'tap');
});

test('applyRiskGate: bVetoHint → slot; vetoWait → veto-wait mimo riskb; bez polí beze změny (režim tap)', () => {
  const c = { riskB: { requireTap: true } };
  const g = applyRiskGate([{ number: 1, risk: 'B', bVetoHint: true }, { number: 2, risk: 'B', vetoWait: 'lhůta na veto běží' }, { number: 3, risk: 'B' }, { number: 4, risk: 'A' }], c);
  assert.deepEqual(g.kept.map((p) => p.number), [1, 4]);
  assert.deepEqual(g.deferred.map((p) => [p.number, p.kind]), [[2, 'veto-wait'], [3, 'risk-b']]);
  assert.match(g.deferred[0].reason, /lhůta na veto běží/);
  assert.equal(g.deferred.filter((p) => p.kind === 'risk-b').length, 1, 'do riskb jen PR bez veta');
  assert.deepEqual(applyRiskGate([{ number: 2, risk: 'B', vetoWait: 'x' }], { riskB: { requireTap: false } }).kept.length, 1);
});

// ── verify: makeVetoOk nad falešným GitHubem ─────────────────────────────────────────────────────────────────────────────────
const EP = 'api/x.ts';
const PATCH = '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;';
const RISK = { level: 'B', reasons: [endpointReasonTexts(EP)[0]] };
const b64 = (t) => ({ status: 200, data: { encoding: 'base64', content: Buffer.from(t).toString('base64') } });
function vetoGh({ statuses = [signed()], events = [], files = [{ filename: EP, status: 'modified', patch: PATCH }], heads = [SHA, SHA], title = 'Fix x' } = {}) {
  const log = [];
  let pulls = 0;
  return {
    repo: REPO, log,
    async paginate(p, o) {
      log.push(['P', p, o?.strict]);
      if (p === `/commits/${SHA}/statuses`) return statuses;
      if (p === `/issues/${N}/timeline`) return events;
      if (p === `/pulls/${N}/files`) return files;
      throw new Error(`neznámý výpis ${p}`);
    },
    async call(m, p) {
      log.push([m, p]);
      if (p === `/pulls/${N}`) return { state: 'open', title, head: { sha: heads[Math.min(pulls++, heads.length - 1)] } };
      if (p.startsWith('/compare/')) return { merge_base_commit: { sha: PARENT } };
      throw new Error(`neznámé volání ${p}`);
    },
    async raw(m, p) { log.push([m, p]); return b64('export const a = 1;\n'); },
  };
}
const vok = (gh, o = {}) => makeVetoOk({ gh, cfg, runtimeSa, riskConfig, defaultBranch: 'main', now: () => NOW, ...o });
const pull = { number: N, title: 'Fix x', head: { sha: SHA } };

test('makeVetoOk: režim tap → undefined (žádný dotaz navíc); platný podpis + způsobilé soubory → { t, nb }; čte strict', async () => {
  assert.equal(makeVetoOk({ gh: vetoGh(), cfg: tapCfg }), undefined);
  const gh = vetoGh();
  assert.deepEqual(await vok(gh)(N, SHA, RISK, pull), { t: T, nb: NB });
  assert.ok(gh.log.filter((l) => l[0] === 'P').every((l) => l[2] === true), 'všechny výpisy strict');
});

test('makeVetoOk: soubor v tapPaths, peníze v patchi, status added u endpointu, změna hlavy během čtení, b-reject, před nb → null', async () => {
  const idx = 'src/index.ts';
  const cases = {
    tapPaths: vetoGh({ files: [{ filename: idx, status: 'modified', patch: PATCH }] }),
    money: vetoGh({ files: [{ filename: EP, status: 'modified', patch: `${PATCH}\n+const price = 1;` }] }),
    added: vetoGh({ files: [{ filename: EP, status: 'added', patch: PATCH }] }),
    headBefore: vetoGh({ heads: ['d'.repeat(40)] }),
    headAfter: vetoGh({ heads: [SHA, 'd'.repeat(40)] }),
    reject: vetoGh({ statuses: [signed(), reject('success')] }),
    stin: vetoGh({ statuses: [signed({ tag: 'stin' })] }),
    event: vetoGh({ events: [{ event: 'head_ref_restored', created_at: iso(T) }] }),
    noPatch: vetoGh({ files: [{ filename: EP, status: 'modified' }] }),
  };
  for (const [name, gh] of Object.entries(cases)) {
    const risk = name === 'tapPaths' ? { level: 'B', reasons: [endpointReasonTexts(idx)[0]] } : RISK;
    assert.equal(await vok(gh)(N, SHA, risk, pull), null, name);
  }
  assert.equal(await vok(vetoGh(), { now: () => NB - 1 })(N, SHA, RISK, pull), null, 'před nb');
  assert.equal(await vok(vetoGh())(N, SHA, { level: 'B', reasons: ['scripts/ops/x.mjs patří mezi citlivé cesty'] }, pull), null, 'jiný důvod rizika');
  assert.equal(await vok(vetoGh())(N, SHA, RISK, { head: { sha: PARENT } }), null, 'vetoOk jen pro hlavu PR');
  const boom = vetoGh(); boom.paginate = async () => { throw new Error('502'); };
  assert.equal(await vok(boom)(N, SHA, RISK, pull), null, 'výjimka = ne');
});

// ── reviewPr s vetoOk ──────────────────────────────────────────────────────────────────────────────────────────────────────
const BAD = { level: 'B', reasons: ['src/x.ts obsahuje endpoint'] };
function ctx(r, extra = {}) {
  const gh = fakeGh({ commits: [r.x], statuses: { [r.x]: [reviewStatus(r.x)] }, pull: pullOf(r.x) });
  return { gh, git: r.git, defaultBranch: 'main', cfg: { ...cfg, riskB: { ...cfg.riskB, requireTap: true } }, key: KEY, planRisk: { 7: 'B' }, riskConfig: {}, computeRisk: async () => BAD, ...extra };
}

test('reviewPr: přijetí vetem (vetoed), klepnutí má přednost, vetoOk jen pro v.sha, bez vetoOk beze změny, null → defer', async () => {
  const r = repoWithPr();
  try {
    const seen = [];
    const vetoOk = async (n, sha, risk, p) => { seen.push([n, sha, risk.level, p.head.sha]); return { t: T, nb: NB }; };
    const a = await reviewPr(ctx(r, { vetoOk }), 7);
    assert.deepEqual([a.kind, a.tapped, a.vetoed], ['accept', false, { t: T, nb: NB }]);
    assert.deepEqual(seen, [[7, r.x, 'B', r.x]]);
    seen.length = 0;
    const tapped = await reviewPr(ctx(r, { vetoOk, tapOk: async () => true }), 7);
    assert.deepEqual([tapped.kind, tapped.tapped, tapped.vetoed], ['accept', true, undefined]);
    assert.deepEqual(seen, [], 'klepnutí má přednost, vetoOk se nevolá');
    const plain = await reviewPr(ctx(r), 7);
    assert.equal(plain.kind, 'defer'); assert.match(plain.reason, /čeká na schválení B/);
    assert.equal((await reviewPr(ctx(r, { vetoOk: async () => null }), 7)).kind, 'defer');
    assert.equal((await reviewPr(ctx(r, { vetoOk: async () => ({ t: 'x' }) }), 7)).kind, 'defer', 'neplatný výsledek = ne');
    assert.equal((await reviewPr(ctx(r, { vetoOk, computeRisk: async () => ({ level: 'A', reasons: [] }), planRisk: { 7: 'A' } }), 7)).vetoed, undefined);
    assert.deepEqual(seen, [], 'riziko A vetoOk nevolá');
  } finally { r.cleanup(); }
});

// ── zapojení (sebetest na zdroji, záludnost 24: syntetický vstup musí regex chytit) ─────────────────────────────────────────────

// ── recenze #1048 bod 1: veto vlastníka (Zamítnout / b-reject na hlavě i na předkovi z approvedChain) přebije pozdní podpis Recenzenta ─────────────
const zamitnuto = () => ({ context: 'release-train/b-approval', state: 'failure', description: 'Zamítnuto klepnutím', creator: { login: 'github-actions[bot]' } });

test('vetoReady / vetoPlanState: Zamítnout (failure v b-approval) na hlavě + platný podpis → block veto / vetoed', () => {
  const r = ready({ statuses: [signed(), zamitnuto()] });
  assert.equal(r.ok, false); assert.equal(r.block, 'veto');
  assert.equal(plan({ statuses: [signed(), zamitnuto()] }), 'vetoed');
  assert.equal(plan({ statuses: [zamitnuto()] }), 'vetoed', 'bez podpisu taky veto, ne čekání');
});

test('reviewPr: b-reject na předkovi / Zamítnout na hlavě (approvedChain) + platný podpis na hlavě → defer, vetoOk se nevolá', async () => {
  const r = repoWithPr();
  try {
    r.git(['checkout', '-q', 'main']);
    r.commit({ 'other.md': 'm\n' }, 'main 1');
    r.git(['checkout', '-q', 'feat']);
    r.git(['merge', '-q', '--no-edit', 'main']);
    const head = r.git(['rev-parse', 'HEAD']).stdout.trim();
    r.git(['update-ref', 'refs/remotes/origin/main', 'main']);
    const seen = [];
    const vetoOk = async (n, sha) => { seen.push(sha); return { t: T, nb: NB }; };
    const run = (statuses) => reviewPr({ gh: fakeGh({ commits: [r.x, head], statuses, pull: pullOf(head) }), git: r.git, defaultBranch: 'main', cfg: { ...cfg, riskB: { ...cfg.riskB, requireTap: true } },
      key: KEY, planRisk: { 7: 'B' }, riskConfig: {}, computeRisk: async () => BAD, vetoOk }, 7);
    const ok = await run({ [r.x]: [reviewStatus(r.x)] });
    assert.deepEqual([ok.kind, ok.vetoed], ['accept', { t: T, nb: NB }], 'bez veta v řetězu projde vetem');
    assert.deepEqual(seen, [head]);
    seen.length = 0;
    for (const [name, statuses] of [['b-reject na předkovi', { [r.x]: [reviewStatus(r.x), reject()] }], ['Zamítnout na hlavě', { [r.x]: [reviewStatus(r.x)], [head]: [zamitnuto()] }]]) {
      const d = await run(statuses);
      assert.equal(d.kind, 'defer', name);
      assert.match(d.reason, /čeká na schválení B/, name);
    }
    assert.deepEqual(seen, [], 'při vetu v řetězu se podpis vůbec nečte');
  } finally { r.cleanup(); }
});
