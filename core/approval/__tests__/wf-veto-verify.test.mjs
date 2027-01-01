// Ported from <upstream> scripts/release/__tests__/wf-veto-verify.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Decision logic only (T2v2): planVeto / vetoNotice / workflow wiring tests belong to the captain (→ T2c2b) and stay out (docs/testy-parita-vynechano.json).
// No network, no timers: fixed clock (NOW), fake GitHub client, reviewer key generated at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, publicKeyOf, signVerdict, signedDescription } from '#core/approval/recenzent-sign.mjs';
import { decideWorkflowVeto, gatherDecision, signedOnHead, verifyVeto, workflowVetoOn } from '#core/approval/wf-veto-verify.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { cfg as fixtureCfg, REPO, BASE, OWNER } from './helpers.mjs';

const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const N = 77;
const NOW = 1_800_000_000;
const T = NOW - 3600;
const NB = T + 15 * 60 + 120;
const base = normalizeRiskB(fixtureCfg);
const cfg = { ...fixtureCfg, riskB: normalizeRiskB({ riskB: { ...fixtureCfg.riskB, mode: 'veto', workflowVeto: true, vetoMin: 15, recenzent: { ...fixtureCfg.riskB.recenzent, publicKey: publicKeyOf(PEM) } } }) };
const off = (v) => ({ ...cfg, riskB: { ...cfg.riskB, workflowVeto: v } });

const wf = (name) => ['.github', 'workflows', name].join('/');
const CI = wf('ci-example.yml');
const hunk = (changed) => ['@@ -20,4 +20,4 @@ jobs:', '       - name: Test', ...changed, '       - name: Build', '         run: npm run build'].join('\n');
const RUN_PATCH = hunk(['-        run: npm test', '+        run: npm test -- --reporter=dot']);
const file = (patch = RUN_PATCH, filename = CI, status = 'modified') => ({ filename, status, ...(patch === null ? {} : { patch }) });
const signed = ({ sha = SHA, n = N, t = T, nb = NB } = {}) => ({
  context: RECENZENT_CONTEXT, state: 'success', creator: { login: OWNER },
  description: signedDescription({ tag: 'veto', t, nb, sig: signVerdict(PEM, { tag: 'veto', repo: REPO, n, sha, t, nb }) }),
});
const reject = () => ({ context: REJECT_CONTEXT, state: 'failure', description: 'veto', creator: { login: OWNER } });
const pull = (sha = SHA, state = 'open') => ({ state, head: { sha } });
const decide = (o = {}) => decideWorkflowVeto({ cfg, n: N, sha: SHA, repo: REPO, pull: pull(), files: [file()], statuses: [signed()], events: [], now: NOW, ...o });
const isTap = (r, re) => { assert.equal(r.decision, 'tap', JSON.stringify(r)); if (re) assert.match(r.reason, re); };

test('změna run: kroku + podpis na hlavě po vetoMin → veto', () => {
  const r = decide();
  assert.equal(r.decision, 'veto', r.reason);
  assert.equal(r.nb, NB);
});

test('permissions / secrets.X / změna pinu uses: / pull_request_target → tap', () => {
  isTap(decide({ files: [file(hunk(['-        run: npm test', '+        permissions: {}']))] }), /permissions/);
  isTap(decide({ files: [file(hunk(['-        run: npm test', '+        run: echo ${{ secrets.X }}']))] }), /secrets/);
  const pin = (sha) => `actions/checkout@${sha}`;
  isTap(decide({ files: [file(hunk([`-        uses: ${pin('1'.repeat(40))}`, `+        uses: ${pin('2'.repeat(40))}`]))] }), /uses/);
  isTap(decide({ files: [file(['@@ -1,3 +1,3 @@', ' name: CI', '-on: push', '+on: pull_request_target', ' jobs:'].join('\n'))] }), /pull_request_target|on/);
});

test('release-ship-workflows.yml (mechanismus schvalování) → tap i se změnou jen run:', () => {
  isTap(decide({ files: [file(RUN_PATCH, wf('ship-all.yml'))] }), /vždy klepnutí/);
});

test('neparsovatelný nebo chybějící patch, soubor mimo workflow, prázdný seznam → tap', () => {
  isTap(decide({ files: [file('not a diff')] }), /nejde přečíst/);
  isTap(decide({ files: [file(null)] }), /patch chybí/);
  isTap(decide({ files: [file(), file(RUN_PATCH, ['scripts', 'x.mjs'].join('/'))] }), /mimo/);
  isTap(decide({ files: [] }), /seznam souborů/);
  isTap(decide({ files: undefined }), /seznam souborů/);
});

test('workflowVeto chybí, false nebo jiný typ než true → tap (přepínač)', () => {
  for (const v of [undefined, false, 'true', 1, null]) isTap(decide({ cfg: off(v) }), /vypnuto/);
  assert.equal(workflowVetoOn(base), false, 'fixture: workflowVeto není zapnuto (zapíná test)');
  assert.equal(workflowVetoOn(cfg), true);
  isTap(decide({ cfg: { ...cfg, riskB: { ...cfg.riskB, mode: 'tap' } } }));
});

test('bez podpisu / podpis na jiné hlavě / jiné PR / před vetoMin → tap nebo wait, nikdy veto', () => {
  isTap(decide({ statuses: [] }), /podpis/);
  isTap(decide({ statuses: [signed({ sha: OTHER })] }), /podpis/);
  isTap(decide({ statuses: [signed({ n: N + 1 })] }), /podpis/);
  const w = decide({ now: NB - 1 });
  assert.equal(w.decision, 'wait');
});

test('/veto_N (b-reject) na hlavě → blocked; událost hlavy v timeline → tap', () => {
  assert.equal(decide({ statuses: [signed(), reject()] }).decision, 'blocked');
  isTap(decide({ events: [{ event: 'head_ref_force_pushed', created_at: new Date((T + 10) * 1000).toISOString() }] }), /hlava/);
});

test('nový push po podpisu (hlava PR ≠ podepsaná SHA) a zavřené PR → tap', () => {
  isTap(decide({ pull: pull(OTHER) }), /hlavička PR se změnila/);
  isTap(decide({ sha: OTHER, pull: pull(OTHER) }), /podpis/);
  isTap(decide({ pull: pull(SHA, 'closed') }), /není otevřené/);
  isTap(decide({ sha: 'x' }), /neplatné/);
});

// ── falešný GitHub: GET pulls / files / statuses / timeline / environments; POST dispatch se zaznamená ──
function fakeGh({ heads = [SHA, SHA], files = [file()], statuses = [signed()], events = [], stamp = true } = {}) {
  const calls = [];
  let pullReads = 0;
  const gateStatus = { context: 'brana/check-full', state: stamp ? 'success' : 'failure', creator: { login: 'github-actions[bot]' } };
  return {
    repo: REPO, calls,
    async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path === `/pulls/${N}`) return pull(heads[Math.min(pullReads++, heads.length - 1)]);
      if (method === 'GET' && path.startsWith(`/commits/${SHA}/statuses`)) return [gateStatus, ...statuses];
      if (method === 'POST' && path.endsWith('/dispatches')) return null;
      throw new Error(`neočekávané ${method} ${path}`);
    },
    async paginate(path) {
      calls.push({ method: 'GET', path });
      if (path === `/pulls/${N}/files`) return files;
      if (path === `/commits/${SHA}/statuses`) return [gateStatus, ...statuses];
      if (path === `/issues/${N}/timeline`) return events;
      throw new Error(`neočekávané stránkování ${path}`);
    },
  };
}

test('gatherDecision: hlava se změní mezi čtením souborů a druhým GET → tap; přepínač vypnutý = žádný dotaz', async () => {
  isTap(await gatherDecision(fakeGh({ heads: [SHA, OTHER] }), { n: N, sha: SHA, cfg, now: () => NOW }), /hlavička/);
  const gh = fakeGh();
  isTap(await gatherDecision(gh, { n: N, sha: SHA, cfg: off(false), now: () => NOW }));
  assert.equal(gh.calls.length, 0);
});

test('signedOnHead: jen platný podpis veta na přesné hlavě; jiná hlava, jiné PR, nečitelné statusy = false', () => {
  const on = (statuses, o = {}) => signedOnHead({ statuses, cfg, repo: REPO, n: N, sha: SHA, now: NOW, ...o });
  assert.equal(on([signed()]), true);
  assert.equal(on([]), false);
  assert.equal(on([signed({ sha: OTHER })]), false);
  assert.equal(on([signed({ n: N + 1 })]), false);
  assert.equal(on(null), false);
  assert.equal(on([signed()], { cfg: { ...cfg, riskB: { ...cfg.riskB, recenzent: {} } } }), false);
});

// Port: the environment check is injected (upstream workflows-path.mjs › checkEnvironment, the captain's) — `{ ok, reason }`.
const envOf = (ok) => async () => ({ ok, reason: 'prostředí' });
const vv = (gh, o = {}) => verifyVeto(gh, { n: N, sha: SHA, cfg, now: () => NOW, checkEnvironment: envOf(true), ...o });

test('verifyVeto: environment, razítko i rozhodnutí; recheck jen rozhodnutí; bez veta nic neprojde', async () => {
  assert.equal((await vv(fakeGh())).ok, true);
  assert.equal((await vv(fakeGh(), { checkEnvironment: envOf(false) })).ok, false);
  assert.equal((await vv(fakeGh({ stamp: false }))).ok, false);
  assert.equal((await vv(fakeGh({ statuses: [] }))).ok, false);
  assert.equal((await vv(fakeGh({ statuses: [signed(), reject()] }), { recheck: true })).ok, false);
  assert.equal((await vv(fakeGh(), { cfg: off(false) })).ok, false);
  let called = 0;
  assert.equal((await vv(fakeGh(), { recheck: true, checkEnvironment: async () => { called += 1; return { ok: true }; } })).ok, true);
  assert.equal(called, 0, 'recheck nečte environment');
});

// ── #1441: podpis z hlavy S přenesený přes čisté dorovnání (update-branch kapitána) → H; veto vlastníka na S i na H = blocked ──
// Mutace (REPORT #1441): bez kontroly b-reject na S (readCarry ani vetoReady nad statusy S) → padá (j).
const SIGNED_S = 'c'.repeat(40);
const MASTER_TIP = 'd'.repeat(40);
function carryGh({ hStatuses = [], sStatuses = [signed({ sha: SIGNED_S })], commitsError = false, sFiles = [file()] } = {}) {
  const calls = [];
  return {
    repo: REPO, calls,
    async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'POST' && path.endsWith('/dispatches')) return null;
      if (method !== 'GET') throw new Error(`neočekávané ${method} ${path}`);
      if (path === `/pulls/${N}`) return pull(SHA);
      if (path.startsWith(`/commits/${SHA}/statuses`)) return [{ context: 'brana/check-full', state: 'success', creator: { login: 'github-actions[bot]' } }];
      if (path.startsWith(`/pulls/${N}/commits`) && commitsError) throw new Error('HTTP 502');
      if (path.startsWith(`/pulls/${N}/commits`)) return [{ sha: SIGNED_S, parents: [{ sha: 'e'.repeat(40) }] }, { sha: SHA, parents: [{ sha: SIGNED_S }, { sha: MASTER_TIP }] }];
      if (path.startsWith(`/commits?sha=${BASE}`)) return [{ sha: MASTER_TIP }, { sha: 'f'.repeat(40) }];
      if (path === `/compare/${BASE}...${SIGNED_S}`) return { files: sFiles };
      throw new Error(`neočekávané ${method} ${path}`);
    },
    async paginate(path) {
      calls.push({ method: 'GET', path });
      if (path === `/pulls/${N}/files`) return [file()];
      if (path === `/commits/${SHA}/statuses`) return hStatuses;
      if (path === `/commits/${SIGNED_S}/statuses`) return sStatuses;
      if (path === `/issues/${N}/timeline`) return [];
      throw new Error(`neočekávané stránkování ${path}`);
    },
  };
}
const gatherCarry = (o) => { const gh = carryGh(o); return gatherDecision(gh, { n: N, sha: SHA, cfg, defaultBranch: BASE, now: () => NOW }).then((d) => ({ d, gh })); };

test('(i) gatherDecision: podpis jen na S, H = čisté dorovnání → veto s carriedFrom; nejvýš +6 GET navíc, žádný zápis', async () => {
  const { d, gh } = await gatherCarry();
  assert.equal(d.decision, 'veto', d.reason);
  assert.equal(d.carriedFrom, SIGNED_S);
  assert.match(d.reason, /přenesen přes čisté dorovnání/);
  assert.ok(gh.calls.every((c) => c.method === 'GET'));
  assert.ok(gh.calls.length - 5 <= 6, `volání navíc: ${gh.calls.length - 5}`);
  assert.equal(signedOnHead({ statuses: d.statuses, cfg, repo: REPO, n: N, sha: d.carriedFrom, now: NOW }), true, 'přenesený podpis = oznámení odešlo');
});

test('(j) /veto_N (b-reject) jen na S → blocked; (k) jen na H → blocked', async () => {
  assert.equal((await gatherCarry({ sStatuses: [signed({ sha: SIGNED_S }), reject()] })).d.decision, 'blocked', '(j)');
  assert.equal((await gatherCarry({ hStatuses: [reject()] })).d.decision, 'blocked', '(k)');
});

test('(l) chyba čtení rodičů → tap; jiná změna u S / bez podpisu na S / Recenzent odmítl H → tap', async () => {
  isTap((await gatherCarry({ commitsError: true })).d, /čtení z GitHubu selhalo/);
  isTap((await gatherCarry({ sFiles: [file(hunk(['-        run: npm test', '+        run: npm test -- --bail']))] })).d, /přenos podpisu/);
  isTap((await gatherCarry({ sStatuses: [] })).d, /přenos podpisu/);
  isTap((await gatherCarry({ hStatuses: [{ context: RECENZENT_CONTEXT, state: 'failure', description: 'x' }] })).d);
});

