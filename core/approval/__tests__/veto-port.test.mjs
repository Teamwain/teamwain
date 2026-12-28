// T2v1 (new, no upstream counterpart): the port-level guarantees of the veto path — mode/key fail closed, signature binding, wiring of `reviewPr` via
// `runtimeSa`, `b-reject` between verify and merge, no hidden project-root reads. Keys are generated at run time (no key material in the repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, PUBLIC_KEY_RE, publicKeyOf, signVerdict, signedDescription, checkSigned } from '#core/approval/recenzent-sign.mjs';
import { vetoMode, endpointReasonTexts } from '#core/approval/veto-paths.mjs';
import { vetoActive, vetoReady, vetoPlanState, makeVetoOk, finalVetoEligibility } from '#core/approval/b-veto.mjs';
import { vetoStillOpen } from '#core/approval/b-veto-merge.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { cfg as fixtureCfg, runtimeSa, riskConfig, BASE, REPO, REVIEW_KEY, status, reviewGh, repoWithPr, pullOf } from './helpers.mjs';

const pem = () => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const PEM = pem();
const PUB = publicKeyOf(PEM);
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const N = 7;
const NOW = 1_800_000_000;
const T = NOW - 3600;
const NB = T + 15 * 60 + 120;
const EP = 'api/x.ts';
const PATCH = '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;';
const vetoCfg = (over = {}) => ({ ...fixtureCfg, riskB: { ...fixtureCfg.riskB, requireTap: true, mode: 'veto', recenzent: { ...fixtureCfg.riskB.recenzent, publicKey: PUB }, ...over } });
const signedStatus = ({ pem: p = PEM, tag = 'veto', repo = REPO, n = N, sha = SHA, t = T, nb = NB, context = RECENZENT_CONTEXT, state = 'success' } = {}) => ({
  context, state, description: signedDescription({ tag, t, nb, sig: signVerdict(p, { tag, repo, n, sha, t, nb }) }),
});
const params = (over = {}) => ({ repo: REPO, n: N, sha: SHA, publicKey: PUB, now: NOW, maxAgeDays: 7, vetoMin: 15, ...over });

test('podpis jiným klíčem / na jiné SHA / v jiném kontextu / starší epocha / jiné PR / jiné repo = ne; správný podpis = ano', () => {
  assert.equal(checkSigned([signedStatus()], params()).ok, true, 'sebetest');
  assert.equal(checkSigned([signedStatus({ pem: pem() })], params()).ok, false, 'jiný klíč');
  assert.equal(checkSigned([signedStatus({ sha: OTHER_SHA })], params()).ok, false, 'podpis jiné SHA');
  assert.equal(checkSigned([signedStatus()], params({ sha: OTHER_SHA })).ok, false, 'ověřovaná SHA je jiná');
  assert.equal(checkSigned([signedStatus({ context: 'release-train/other' })], params()).ok, false, 'jiný kontext');
  assert.equal(checkSigned([signedStatus({ tag: 'stin' })], params()).ok, false, 'stínový podpis není veto');
  assert.equal(checkSigned([signedStatus({ t: NOW - 8 * 86_400, nb: NOW - 8 * 86_400 + 1080 })], params()).ok, false, 'starší epocha než maxAgeDays');
  assert.equal(checkSigned([signedStatus({ t: NOW + 4000, nb: NOW + 5000 })], params()).ok, false, 'epocha z budoucnosti');
  assert.equal(checkSigned([signedStatus({ n: 8 })], params()).ok, false, 'jiné PR');
  assert.equal(checkSigned([signedStatus({ repo: 'acme/other' })], params()).ok, false, 'jiné repo');
  assert.equal(checkSigned([signedStatus(), signedStatus({ state: 'failure' })], params()).ok, false, 'failure v kontextu');
});

test('riskB.mode chybí / publicKey chybí nebo je neplatný = klepnutí (vetoMode, vetoActive, vetoReady, plán, makeVetoOk)', async () => {
  assert.equal(vetoMode(vetoCfg()), 'veto');
  for (const m of [undefined, null, '', 'tap', 'VETO', 'on', 1]) assert.equal(vetoMode({ riskB: { mode: m } }), 'tap', String(m));
  assert.equal(vetoMode({}), 'tap'); assert.equal(vetoMode(undefined), 'tap');
  assert.equal(vetoActive(vetoCfg()), true);
  const noMode = vetoCfg(); delete noMode.riskB.mode;
  const badKeys = ['', undefined, null, 'x', 'MCowBQYDK2VwAyEA=', PUB.slice(0, -2), `${PUB}A`, publicKeyOf(PEM).toLowerCase()];
  const cfgs = [['bez režimu', noMode], ...badKeys.map((k) => [`klíč ${String(k).slice(0, 12)}`, vetoCfg({ recenzent: { ...fixtureCfg.riskB.recenzent, publicKey: k } })])];
  assert.ok(PUBLIC_KEY_RE.test(PUB));
  const statuses = [signedStatus()];
  for (const [name, c] of cfgs) {
    assert.equal(vetoActive(c), false, name);
    assert.equal(vetoReady({ statuses, events: [], repo: REPO, n: N, sha: SHA, cfg: c, now: NOW }).ok, false, `vetoReady ${name}`);
    assert.equal(makeVetoOk({ gh: {}, cfg: c, runtimeSa, riskConfig, defaultBranch: BASE }), undefined, `makeVetoOk ${name}`);
    assert.equal(vetoPlanState({ statuses, events: [], repo: REPO, n: N, sha: SHA, cfg: c, now: NOW, labeledAt: new Date(T * 1000).toISOString() }), 'tap', `plán ${name}`);
  }
  assert.equal(vetoReady({ statuses, events: [], repo: REPO, n: N, sha: SHA, cfg: vetoCfg(), now: NOW }).ok, true, 'sebetest');
});

/** GitHub client for the end-to-end path: a real PR commit from `repoWithPr`, review record + Reviewer statuses on its head, files of the PR from `files`. */
function e2eGh(r, { extra = [], files = [{ filename: EP, status: 'modified', patch: PATCH }], events = [] } = {}) {
  const base = reviewGh({ commits: [r.x], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(r.x) });
  const sig = (sha) => signedStatus({ sha });
  const list = () => [status(r.x), sig(r.x), ...extra];
  return {
    ...base,
    async call(m, p, b) {
      if (p.startsWith('/compare/')) { assert.equal(p.split('...')[0], `/compare/${BASE}`, 'compare se základem z configu, ne natvrdo master'); return { merge_base_commit: { sha: 'c'.repeat(40) } }; }
      return base.call(m, p, b);
    },
    async raw() { return { status: 200, data: { encoding: 'base64', content: Buffer.from('export const a = 1;\n').toString('base64') } }; },
    async paginate(p) {
      if (p === `/commits/${r.x}/statuses`) return list();
      if (p === `/issues/${N}/timeline`) return events;
      if (p === `/pulls/${N}/files`) return files;
      return base.paginate(p);
    },
  };
}
const BAD = (f = EP) => ({ level: 'B', reasons: [endpointReasonTexts(f)[0]] });
const run = (r, over = {}, ghOver = {}) => reviewPr({
  gh: e2eGh(r, ghOver), git: r.git, defaultBranch: BASE, key: REVIEW_KEY, planRisk: { [N]: 'B' }, riskConfig, computeRisk: async () => BAD(), cfg: vetoCfg(), runtimeSa,
  now: () => new Date(NOW * 1000), ...over,
}, N);

// The fixture PR commit is signed by the Reviewer with `t`/`nb` fixed in the past; `signedStatus` binds the sha of the real commit via e2eGh.
test('reviewPr + runtimeSa: platný podpis → accept vetem jen v režimu veto a jen pro PR způsobilé podle veto-paths', async () => {
  const r = repoWithPr();
  try {
    const ok = await run(r);
    assert.deepEqual([ok.kind, ok.tapped, ok.vetoed], ['accept', false, { t: T, nb: NB }]);
    // režim tap / chybějící klíč → žádný ověřovač → defer
    const tap = await run(r, { cfg: vetoCfg({ mode: 'tap' }) });
    assert.equal(tap.kind, 'defer');
    assert.equal((await run(r, { cfg: vetoCfg({ recenzent: { ...fixtureCfg.riskB.recenzent, publicKey: '' } }) })).kind, 'defer');
    // bez runtimeSa (volající ho nepředal) = chování z T2r2: podpis se nepřijme
    assert.equal((await run(r, { runtimeSa: undefined })).kind, 'defer');
    // PR mimo způsobilé cesty (tapPaths: src/index.ts) → klepnutí, i s platným podpisem
    const idx = 'src/index.ts';
    const d = await run(r, { computeRisk: async () => BAD(idx) }, { files: [{ filename: idx, status: 'modified', patch: PATCH }] });
    assert.equal(d.kind, 'defer');
    // peníze v patchi → klepnutí
    const money = await run(r, {}, { files: [{ filename: EP, status: 'modified', patch: '@@ -1 +1 @@\n+const price = 1;' }] });
    assert.equal(money.kind, 'defer');
    // nový endpoint (status added) → klepnutí
    assert.equal((await run(r, {}, { files: [{ filename: EP, status: 'added', patch: PATCH }] })).kind, 'defer');
    // událost hlavy v timeline od podpisu → klepnutí
    const ev = [{ event: 'head_ref_force_pushed', created_at: new Date((T + 10) * 1000).toISOString() }];
    assert.equal((await run(r, {}, { events: ev })).kind, 'defer');
    // před koncem lhůty (`nb`) → klepnutí
    assert.equal((await run(r, { now: () => new Date((NB - 5) * 1000) })).kind, 'defer');
  } finally { r.cleanup(); }
});

test('reviewPr: explicitní vetoOk má přednost před runtimeSa; b-reject na hlavě podpis přebije', async () => {
  const r = repoWithPr();
  try {
    const seen = [];
    const own = async (...a) => { seen.push(a[1]); return { t: 1, nb: 2 }; };
    const a = await run(r, { vetoOk: own, runtimeSa: undefined, cfg: vetoCfg({ mode: 'tap' }) });
    assert.deepEqual([a.kind, a.vetoed, seen], ['accept', { t: 1, nb: 2 }, [r.x]], 'vetoOk od volajícího se použije tak, jak je');
    const rejected = await run(r, {}, { extra: [{ context: REJECT_CONTEXT, state: 'failure', description: 'veto' }] });
    assert.equal(rejected.kind, 'defer', 'b-reject = veto vlastníka');
  } finally { r.cleanup(); }
});

test('finalVetoEligibility: bez defaultBranch nebo runtimeSa = ne (žádné skryté čtení z kořene projektu ani `master`)', async () => {
  const gh = { call: async () => { throw new Error('nesmí se volat'); }, paginate: async () => { throw new Error('nesmí se volat'); } };
  const base = { n: N, sha: SHA, title: 't', riskReasons: [], cfg: vetoCfg(), runtimeSa, riskConfig };
  for (const over of [{ defaultBranch: undefined }, { defaultBranch: '' }, { defaultBranch: 'a..b' }, { defaultBranch: 'x y' }, { defaultBranch: BASE, runtimeSa: undefined }]) {
    assert.equal((await finalVetoEligibility(gh, { ...base, ...over })).ok, false, JSON.stringify(over));
  }
});

// ── b-reject mezi verify a sloučením ───────────────────────────────────────────────────────────────
test('b-reject (nebo Zamítnout) zapsaný mezi verify a sloučením → b-veto-merge nesloučí (block), i když podpis platí a lhůta uplynula', async () => {
  const mk = (statuses) => ({
    repo: REPO,
    async call(m, p) {
      if (p === `/commits/${SHA}`) return { parents: [{ sha: 'c'.repeat(40) }] };
      if (p === `/pulls/${N}`) return { state: 'open', labels: [{ name: fixtureCfg.labels.ready }] };
      throw new Error(p);
    },
    async paginate(p) {
      if (p === `/commits/${SHA}/statuses`) return statuses();
      if (p === `/issues/${N}/timeline`) return [];
      throw new Error(p);
    },
  });
  let phase = 'verify';
  const gh = mk(() => (phase === 'verify' ? [signedStatus()] : [signedStatus(), { context: REJECT_CONTEXT, state: 'success', description: '🚫 veto' }]));
  const args = { n: N, sha: SHA, cfg: vetoCfg(), repo: REPO, now: NOW, resolved: [] };
  assert.equal((await vetoStillOpen(gh, args)).ok, true, 'verify: podpis platí, nic neblokuje');
  phase = 'merge';
  const r = await vetoStillOpen(gh, args);
  assert.equal(r.ok, false); assert.equal(r.block, true);
  phase = 'zamitnuto';
  const z = mk(() => [signedStatus(), { context: 'release-train/b-approval', state: 'failure', description: 'Zamítnuto klepnutím' }]);
  assert.equal((await vetoStillOpen(z, args)).block, true, 'Zamítnout (failure v b-approval) také');
});

// Port fixes (review PR #62): explicit `vetoOk` without a function switches veto off (upstream workflows path); no `riskConfig` = no auto verifier.
test('reviewPr: výslovné vetoOk undefined/null/false = veto vypnuté; bez riskConfig se ověřovač nenainstaluje', async () => {
  const r = repoWithPr();
  try {
    for (const off of [undefined, null, false]) assert.equal((await run(r, { vetoOk: off })).kind, 'defer', `vetoOk: ${off}`);
    assert.equal((await run(r, { riskConfig: undefined })).kind, 'defer', 'bez riskConfig');
    assert.equal((await run(r)).kind, 'accept', 'kontrola: bez klíče vetoOk a s riskConfig veto platí');
  } finally { r.cleanup(); }
});
