// T2v2 (new, no upstream counterpart): port-level guarantees of the workflow veto — tap files from config (fail closed), the exact-`true` switch,
// the injected environment check, `defaultBranch` in the carry reads, carry limits and veto on any head of the chain. Keys are generated at run time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, publicKeyOf, signVerdict, signedDescription } from '#core/approval/recenzent-sign.mjs';
import { workflowVetoEligible, compileTapFiles, validTapFiles } from '#core/approval/wf-veto.mjs';
import { decideWorkflowVeto, gatherDecision, verifyVeto, workflowVetoOn } from '#core/approval/wf-veto-verify.mjs';
import { normalizeRiskB, DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';
import { cfg as fixtureCfg, REPO, BASE, OWNER } from './helpers.mjs';

const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const NOW = 1_800_000_000;
const T = NOW - 3600;
const NB = T + 15 * 60 + 120;
const N = 77;
const sha = (c) => c.repeat(40);
const HEAD = sha('a');
const wf = (name) => ['.github', 'workflows', name].join('/');
const CI = wf('ci-example.yml');
const hunk = (changed) => ['@@ -20,4 +20,4 @@ jobs:', '       - name: Test', ...changed, '       - name: Build', '         run: npm run build'].join('\n');
const RUN = hunk(['-        run: npm test', '+        run: npm test -- --reporter=dot']);
const file = (patch = RUN, filename = CI) => ({ filename, status: 'modified', patch });
const make = (over = {}) => ({ ...fixtureCfg, riskB: { ...fixtureCfg.riskB, mode: 'veto', workflowVeto: true, vetoMin: 15, recenzent: { ...fixtureCfg.riskB.recenzent, publicKey: publicKeyOf(PEM) }, ...over } });
const cfg = make();
const signed = (s) => ({ context: RECENZENT_CONTEXT, state: 'success', creator: { login: OWNER }, description: signedDescription({ tag: 'veto', t: T, nb: NB, sig: signVerdict(PEM, { tag: 'veto', repo: REPO, n: N, sha: s, t: T, nb: NB }) }) });
const reject = () => ({ context: REJECT_CONTEXT, state: 'failure', description: 'veto', creator: { login: OWNER } });
const pull = (s = HEAD) => ({ state: 'open', head: { sha: s } });
const decide = (o = {}) => decideWorkflowVeto({ cfg, n: N, sha: HEAD, repo: REPO, pull: pull(), files: [file()], statuses: [signed(HEAD)], events: [], now: NOW, ...o });

test('sebetest: generická výchozí sada + změna jen run: + podpis na hlavě → veto', () => {
  assert.equal(compileTapFiles(DEFAULT_WORKFLOW_TAP_FILES).length, DEFAULT_WORKFLOW_TAP_FILES.length);
  assert.equal(decide().decision, 'veto');
});

test('workflowTapFiles chybí / prázdné / špatný typ / vadná položka → každý workflow je klepnutí', () => {
  for (const bad of [undefined, null, [], 'ship-*.yml', {}, 5, [''], [5], ['a/b'], ['/(/'], [`/${'x'.repeat(250)}/`], ['ship-*.yml', null]]) {
    const r = workflowVetoEligible({ files: [{ filename: CI, status: 'modified' }], patchByFile: { [CI]: RUN }, tapFiles: bad });
    assert.equal(r.eligible, false, JSON.stringify(bad));
    assert.match(r.reasons[0], /workflowTapFiles/);
    assert.equal(decide({ cfg: make({ workflowTapFiles: bad }) }).decision, 'tap', `rozhodnutí: ${JSON.stringify(bad)}`);
  }
  assert.equal(workflowVetoEligible({ files: [{ filename: CI, status: 'modified' }], patchByFile: { [CI]: RUN } }).eligible, false, 'bez tapFiles vůbec');
  assert.deepEqual(validTapFiles(['x', null]), [], 'jedna vadná položka zneplatní celý seznam');
});

test('tapFiles: glob nad jménem souboru i regex; velká písmena ve vzoru nejsou díra (porovnává se malými písmeny)', () => {
  const one = (tapFiles, name) => workflowVetoEligible({ files: [{ filename: wf(name), status: 'modified' }], patchByFile: { [wf(name)]: RUN }, tapFiles }).eligible;
  assert.equal(one(['ci-*.yml'], 'ci-example.yml'), false, 'glob → klepnutí');
  assert.equal(one(['ci-*.yml'], 'lint.yml'), true);
  assert.equal(one(['/^Ci-Example\\.yml$/'], 'ci-example.yml'), false, 'regex s velkým písmenem');
  assert.equal(one(['CI-*.YML'], 'Ci-Example.yml'), false, 'glob s velkými písmeny, soubor s velkými písmeny');
  assert.equal(one(['ci?example.yml'], 'ci-example.yml'), false, '? = jeden znak');
  assert.equal(one(['ci.example.yml'], 'ci-example.yml'), true, 'tečka je doslovná');
});

test('workflowVeto jen přesně true: "true", 1, "1", [] i chybějící → klepnutí', () => {
  for (const v of ['true', 1, '1', [], {}, undefined, null, false]) {
    assert.equal(workflowVetoOn(make({ workflowVeto: v })), false, String(v));
    assert.equal(decide({ cfg: make({ workflowVeto: v }) }).decision, 'tap', String(v));
    assert.equal(normalizeRiskB({ riskB: { workflowVeto: v } }).workflowVeto, false, `normalizeRiskB ${String(v)}`);
  }
  assert.equal(normalizeRiskB({ riskB: { workflowVeto: true } }).workflowVeto, true);
  assert.equal(normalizeRiskB({}).workflowVeto, false);
});

test('normalizeRiskB: workflowTapFiles platný seznam zůstane, vadný / chybějící = []', () => {
  assert.deepEqual(normalizeRiskB({ riskB: { workflowTapFiles: ['ship-*.yml'] } }).workflowTapFiles, ['ship-*.yml']);
  for (const bad of [undefined, 'x', ['ok', 5], [], ['a/b']]) assert.deepEqual(normalizeRiskB({ riskB: { workflowTapFiles: bad } }).workflowTapFiles, [], JSON.stringify(bad));
  assert.deepEqual(normalizeRiskB(null).workflowTapFiles, []);
});

function plainGh(over = {}) {
  const calls = [];
  return {
    repo: REPO, calls,
    async call(m, p) {
      calls.push([m, p]);
      if (p === `/pulls/${N}`) return pull();
      if (p.startsWith(`/commits/${HEAD}/statuses`)) return [{ context: 'brana/check-full', state: 'success', creator: { login: 'github-actions[bot]' } }];
      throw new Error(`neočekávané ${m} ${p}`);
    },
    async paginate(p) {
      calls.push(['GET', p]);
      if (p === `/pulls/${N}/files`) return [file()];
      if (p === `/commits/${HEAD}/statuses`) return [signed(HEAD)];
      if (p === `/issues/${N}/timeline`) return [];
      throw new Error(`neočekávané stránkování ${p}`);
    },
    ...over,
  };
}
const vv = (gh, o = {}) => verifyVeto(gh, { n: N, sha: HEAD, cfg, defaultBranch: BASE, now: () => NOW, ...o });

test('verifyVeto bez checkEnvironment, s vyhozenou výjimkou nebo bez ok:true → ok:false a žádné čtení z GitHubu', async () => {
  for (const checkEnvironment of [undefined, 'x', async () => { throw new Error('boom'); }, async () => ({}), async () => ({ ok: 'true' }), async () => null, async () => ({ ok: false, reason: 'no' })]) {
    const gh = plainGh();
    const r = await vv(gh, { checkEnvironment });
    assert.equal(r.ok, false, String(checkEnvironment));
    assert.equal(gh.calls.length, 0, 'prostředí se ověřuje před jakýmkoli čtením');
  }
  assert.equal((await vv(plainGh(), { checkEnvironment: async () => ({ ok: true }) })).ok, true, 'sebetest');
  assert.equal((await vv(plainGh(), { recheck: true })).ok, true, 'recheck prostředí nepotřebuje');
});

// ── carry: řetěz dorovnání, defaultBranch ────────────────────────────────────────────────────────────────────────────────────────────────
const P = [sha('1'), sha('2'), sha('3'), sha('4')]; // P[0] = first parent of HEAD, ... P[3] = fourth
const M = sha('9');
/** Chain HEAD ← P0 ← P1 ← P2 ← P3 (HEAD..P2 are merges of the default branch). `byHead` = statuses per commit, `filesAt` = compare files of a candidate. */
function chainGh({ byHead = {}, filesAt = () => [file()], branchTip = M } = {}) {
  const calls = [];
  const commits = [{ sha: HEAD, parents: [{ sha: P[0] }, { sha: M }] }, { sha: P[0], parents: [{ sha: P[1] }, { sha: M }] }, { sha: P[1], parents: [{ sha: P[2] }, { sha: M }] }, { sha: P[2], parents: [{ sha: P[3] }, { sha: M }] }, { sha: P[3], parents: [{ sha: sha('5') }] }];
  return {
    repo: REPO, calls,
    async call(m, p) {
      calls.push([m, p]);
      if (m !== 'GET') throw new Error('zápis');
      if (p === `/pulls/${N}`) return pull();
      if (p.startsWith(`/commits/${HEAD}/statuses`)) return [];
      if (p.startsWith(`/pulls/${N}/commits`)) return commits;
      if (p.startsWith(`/commits?sha=${BASE}`)) return [{ sha: branchTip }];
      const c = /^\/compare\/([^.]+)\.\.\.([0-9a-f]{40})$/.exec(p);
      if (c && c[1] === BASE) return { files: filesAt(c[2]) };
      throw new Error(`neočekávané ${m} ${p}`);
    },
    async paginate(p) {
      calls.push(['GET', p]);
      if (p === `/pulls/${N}/files`) return [file()];
      if (p === `/issues/${N}/timeline`) return [];
      const s = /^\/commits\/([0-9a-f]{40})\/statuses$/.exec(p);
      if (s) return byHead[s[1]] ?? [];
      throw new Error(`neočekávané stránkování ${p}`);
    },
  };
}
const gather = (gh, o = {}) => gatherDecision(gh, { n: N, sha: HEAD, cfg, defaultBranch: BASE, now: () => NOW, ...o });

test('carry: podpis na P[2] (3 dorovnání) → veto; na P[3] (4 dorovnání) → klepnutí', async () => {
  const ok = await gather(chainGh({ byHead: { [P[2]]: [signed(P[2])] } }));
  assert.equal(ok.decision, 'veto', ok.reason);
  assert.equal(ok.carriedFrom, P[2]);
  const four = await gather(chainGh({ byHead: { [P[3]]: [signed(P[3])] } }));
  assert.equal(four.decision, 'tap');
  assert.match(four.reason, /přenos podpisu/);
});

test('carry: podepsaná hlava má jiné kontextové řádky (stejné +/-) → klepnutí', async () => {
  const other = [file(['@@ -5,4 +5,4 @@ jobs:', '       - name: Lint', '-        run: npm test', '+        run: npm test -- --reporter=dot', '       - name: Deploy', '         run: npm run build'].join('\n'))];
  const d = await gather(chainGh({ byHead: { [P[0]]: [signed(P[0])] }, filesAt: () => other }));
  assert.equal(d.decision, 'tap', d.reason);
  assert.match(d.reason, /kontextové řádky|přenos podpisu/);
});

test('carry: b-reject na kterékoli hlavě řetězu (na hlavě, uprostřed, na podepsané) → blocked', async () => {
  const sig = signed(P[2]);
  for (const [where, byHead] of [['hlava', { [HEAD]: [reject()], [P[2]]: [sig] }], ['uprostřed', { [P[1]]: [reject()], [P[2]]: [sig] }], ['podepsaná', { [P[2]]: [sig, reject()] }], ['nejbližší', { [P[0]]: [reject()], [P[2]]: [sig] }]]) {
    const gh = chainGh({ byHead });
    // `HEAD` statuses come from the first read of gatherDecision (paginate of HEAD) → the same map
    const d = await gather(gh);
    assert.equal(d.decision, 'blocked', where);
    assert.ok(gh.calls.every(([m]) => m === 'GET'), 'jen čtení');
  }
});

test('defaultBranch: chybí / neplatný → bez přenosu (klepnutí), jinak se čte větev z configu a ne natvrdo master', async () => {
  for (const bad of [undefined, '', '..', 'a..b', 'a b', 5]) {
    const d = await gather(chainGh({ byHead: { [P[0]]: [signed(P[0])] } }), { defaultBranch: bad });
    assert.equal(d.decision, 'tap', String(bad));
    assert.match(d.reason, /defaultBranch/);
  }
  const gh = chainGh({ byHead: { [P[0]]: [signed(P[0])] } });
  assert.equal((await gather(gh)).decision, 'veto');
  assert.ok(gh.calls.some(([, p]) => p.startsWith(`/commits?sha=${BASE}`)) && gh.calls.some(([, p]) => p.startsWith(`/compare/${BASE}...`)));
  assert.ok(!gh.calls.some(([, p]) => /master/.test(p)), 'žádné natvrdo master');
});

// Port fixes (review PR #67): name-length cap against ReDoS from config regexes; default tap list also covers upstream `release-*` names.
const RUN_ONLY_67 = ['@@ -20,4 +20,4 @@ jobs:', '       - name: Test', '-        run: npm test', '+        run: npm test -- --reporter=dot', '       - name: Build', '         run: npm run build'].join('\n');
const one67 = (name, tapFiles) => {
  const f = `.github/workflows/${name}`;
  return workflowVetoEligible({ files: [{ filename: f, status: 'modified' }], patchByFile: { [f]: RUN_ONLY_67 }, tapFiles });
};
test('port: dlouhé jméno workflowu = klepnutí bez testu regexu; výchozí seznam kryje i jména upstreamu (release-*)', () => {
  assert.equal(one67('lint.yml', ['/^zzz\\.yml$/']).eligible, true, 'kontrola: změna jen run: mimo tap = veto');
  const long = `${'a'.repeat(120)}.yml`;
  const t0 = Date.now();
  const r = one67(long, ['/^zzz\\.yml$/']);
  assert.equal(r.eligible, false, 'jméno nad strop = klepnutí');
  assert.ok(r.reasons.some((x) => /delší než/.test(x)));
  assert.ok(Date.now() - t0 < 1000);
  for (const n of ['release-ship-one.yml', 'release-ship-workflows.yml', 'release-captain.yml', 'release-batch.yml', 'release-window.yml', 'ship-one.yml']) {
    assert.equal(one67(n, DEFAULT_WORKFLOW_TAP_FILES).eligible, false, n);
  }
});
