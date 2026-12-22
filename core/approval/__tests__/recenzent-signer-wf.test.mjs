// Ported from <upstream> scripts/ops/__tests__/recenzent-signer-wf.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — signEligible + signPhase (T2v3).
// The wiring tests of the signing daemon (createHandler) and dispatch-sign (tickSign) belong to the Dispečer (→ T2l). Mutations (see upstream REPORT): signEligible without the
// `workflowVeto` check fails "přepínač false"; without the injected rule fails "bez workflowEligible".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, publicKeyOf } from '#core/approval/recenzent-sign.mjs';
import { codeMarker, issueCode } from '#core/approval/recenzent-code.mjs';
import { readOnlyGh, signEligible, signPhase, statusWriter } from '#core/approval/recenzent-signer.mjs';
import { workflowVetoEligible } from '#core/approval/wf-veto.mjs';
import { cfg as FIXTURE_CFG, runtimeSa as RUNTIME_SA, riskConfig as RISK, OWNER } from './helpers.mjs';

const REPO_CFG = { ...FIXTURE_CFG, windows: { ...FIXTURE_CFG.windows, captainHourly: { from: '00:30', to: '23:30', everyMin: 60 } }, morning: { captain: '06:30' }, riskB: { ...FIXTURE_CFG.riskB, workflowTapFiles: ['/^release-ship-.*\\.ya?ml$/', '/^release-captain.*\\.ya?ml$/', '/^review-record\\.ya?ml$/'], recenzent: { maxFiles: 60, maxPatchChars: 400000, maxReviewsPerPr: 2, maxPerDay: 20, publicKey: '' } } };
const PORT = { actors: [OWNER], defaultBranch: 'main', needsHumanLabel: 'needs-human' };
const cfgWith = (workflowVeto) => ({ ...REPO_CFG, riskB: { ...REPO_CFG.riskB, workflowVeto, recenzent: { ...REPO_CFG.riskB.recenzent, publicKey: '' } } });
const REPO = 'acme/demo';
const SHA = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const T0 = new Date('2026-11-06T10:00:00Z');
const NOW = new Date(T0.getTime() + 10 * 60_000);
const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const KEY = { pem: PEM, publicKey: publicKeyOf(PEM) };
const rand = () => Buffer.from('0123456789abcdef0123456789abcdef', 'hex');

const wf = (name) => ['.github', 'workflows', name].join('/');
const CI = wf('ci-example.yml');
const MECH = wf('release-ship-workflows.yml');
const RUN_ONLY = ['@@ -20,4 +20,4 @@ jobs:', '       - name: Test', '-        run: npm test', '+        run: npm test -- --reporter=dot', '       - name: Build', '         run: npm run build'].join('\n');
const PERMS = ['@@ -1,4 +1,5 @@', ' jobs:', '   build:', '+    permissions: {}', '     steps:', '       - name: Test'].join('\n');

/** Vstup jako z eligibilityInput: files (+ previous_filename), listed (tvar /pulls/N/files), patches. */
const elig = (rows) => ({
  input: { stage: 'final', files: rows.map((r) => r.filename), fileStatus: {}, patches: Object.fromEntries(rows.map((r) => [r.filename, r.patch])), title: 'x', riskReasons: [] },
  listed: rows.map(({ filename, status }) => ({ filename, status })),
});
const decide = (rows, workflowVeto, workflowEligible = workflowVetoEligible) => signEligible(elig(rows), { cfg: cfgWith(workflowVeto), runtimeSa: RUNTIME_SA, workflowEligible });

test('signEligible: workflow PR jen s workflowVeto === true a eligible pravidlem z masteru', () => {
  const runOnly = [{ filename: CI, status: 'modified', patch: RUN_ONLY }];
  assert.equal(decide(runOnly, false), false, 'přepínač false = dnešní stav (nepodepíše)');
  for (const v of [undefined, 'true', 1, null]) assert.equal(decide(runOnly, v), false, `přepínač ${String(v)} = fail closed`);
  assert.equal(decide(runOnly, true), true, 'run:-only v nemechanismovém workflow se podepíše');
  assert.equal(decide([{ filename: CI, status: 'modified', patch: PERMS }], true), false, 'citlivá změna (permissions) = nepodepíše');
  assert.equal(decide([{ filename: MECH, status: 'modified', patch: RUN_ONLY }], true), false, 'mechanismus schvalování = nepodepíše');
  const other = ['scripts', 'ops', 'lib', 'x.mjs'].join('/');
  assert.equal(decide([...runOnly, { filename: other, status: 'modified', patch: RUN_ONLY }], true), false, 'workflow + jiný soubor = nepodepíše');
  assert.equal(decide([{ filename: CI, status: 'modified', patch: undefined }], true), false, 'chybějící patch = nepodepíše');
  assert.equal(decide(runOnly, true, null), false, 'bez workflowEligible (nezapojený volající) = nepodepíše');
  assert.equal(decide(runOnly, true, () => { throw new Error('x'); }), false, 'výjimka pravidla = nepodepíše');
  assert.equal(decide(runOnly, true, () => ({ eligible: 'yes' })), false, 'eligible musí být přesně true');
});

test('signEligible: PR bez .github/workflows/** = vetoEligibility jako dřív (pravidlo workflow se nevolá)', () => {
  let called = 0;
  const spy = () => { called += 1; return { eligible: true }; };
  const f = ['.github', 'workflows-not', 'x.yml'].join('/');
  assert.equal(decide([{ filename: f, status: 'modified', patch: RUN_ONLY }], true, spy), false);
  assert.equal(called, 0);
});

// ── tok signPhase: workflow PR #42 s platným verdiktem; liší se jen přepínač a vložené pravidlo ──
function fakeGh(files) {
  const statuses = {};
  const pull = { number: 42, state: 'open', title: 'CI', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: BASE, ref: 'main', repo: { full_name: REPO } } };
  const fail = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  return {
    repo: REPO, statuses,
    async call(method, path, body) {
      let m;
      if (method === 'POST' && (m = path.match(/^\/statuses\/([0-9a-f]{40})$/))) { (statuses[m[1]] ??= []).push(body); return body; }
      if (method === 'GET' && path === '/pulls/42') return structuredClone(pull);
      throw fail(418);
    },
    async raw() { return { status: 404, ok: false, data: null }; },
    async paginate(path) {
      if (path === '/pulls/42/files') return structuredClone(files);
      if (path === '/issues/42/comments') return structuredClone(this.comments);
      if (path === `/commits/${SHA}/statuses`) return structuredClone(statuses[SHA] ?? []);
      throw fail(418);
    },
  };
}

async function phase({ workflowVeto, workflowEligible, patch = RUN_ONLY }) {
  const { code, record } = issueCode({ pr: 42, sha: SHA, now: T0, ttlMin: 120, rand });
  const gh = fakeGh([{ filename: CI, status: 'modified', patch }]);
  const at = new Date(T0.getTime() + 5 * 60_000).toISOString();
  gh.comments = [{ user: { login: 'acme-owner' }, created_at: at, updated_at: at, body: `## RECENZE — schváleno (B)\n<!-- recenzent:${SHA} -->\n${codeMarker(SHA, code)}` }];
  const sent = [];
  await signPhase({
    gh: readOnlyGh(gh), writer: statusWriter(gh), state: { records: [record] }, cfg: cfgWith(workflowVeto), runtimeSa: RUNTIME_SA, riskCfg: RISK, keyInfo: KEY,
    now: NOW, live: true, ...PORT, send: async (t) => { sent.push(t); return true; }, saveState: () => {}, ...(workflowEligible ? { workflowEligible } : {}),
  });
  const last = (gh.statuses[SHA] ?? []).filter((s) => s.context === RECENZENT_CONTEXT).at(-1);
  return { state: last?.state, sent: sent.length };
}

test('signPhase: workflow PR — přepínač false nepodepíše (failure, bez zprávy); true + run:-only podepíše; true + permissions ne', async () => {
  assert.deepEqual(await phase({ workflowVeto: false, workflowEligible: workflowVetoEligible }), { state: 'failure', sent: 0 });
  assert.deepEqual(await phase({ workflowVeto: true }), { state: 'failure', sent: 0 }, 'bez vloženého pravidla = dnešní stav');
  assert.deepEqual(await phase({ workflowVeto: true, workflowEligible: workflowVetoEligible, patch: PERMS }), { state: 'failure', sent: 0 });
  assert.deepEqual(await phase({ workflowVeto: true, workflowEligible: workflowVetoEligible }), { state: 'success', sent: 1 });
});

