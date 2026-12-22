// T2v2: the example list of `riskB.workflowTapFiles` (examples/full-featured/deploy/release-train.workflow-veto.example.json) reproduces
// the upstream hard-coded `tapFiles` (every train workflow = tap, ordinary workflow = veto-eligible). Lives outside core/ because it names the project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { workflowVetoEligible, compileTapFiles } from '#core/approval/wf-veto.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { SKIP_NO_UPSTREAM, UPSTREAM_WF } from '../../workflows/__tests__/wf-helpers.mjs';

const { riskB } = JSON.parse(readFileSync(new URL('../../../examples/full-featured/deploy/release-train.workflow-veto.example.json', import.meta.url), 'utf8'));
const wf = (name) => ['.github', 'workflows', name].join('/');
const RUN = ['@@ -20,4 +20,4 @@ jobs:', '       - name: Test', '-        run: npm test', '+        run: npm test -- --reporter=dot', '       - name: Build', '         run: npm run build'].join('\n');
const judge = (name) => workflowVetoEligible({ files: [{ filename: wf(name), status: 'modified' }], patchByFile: { [wf(name)]: RUN }, tapFiles: riskB.workflowTapFiles });

test('příklad PM: seznam je platný a normalizeRiskB ho i zapnuté veto zachová', () => {
  assert.ok(compileTapFiles(riskB.workflowTapFiles));
  const n = normalizeRiskB({ riskB });
  assert.equal(n.workflowVeto, true);
  assert.deepEqual(n.workflowTapFiles, riskB.workflowTapFiles);
});

test('příklad PM: workflowy vlaku (jména z upstreamu) jsou vždy klepnutí, i se změnou jen run:', () => {
  const names = ['release-ship-workflows', 'release-ship-one', 'release-b-tap', 'release-captain', 'release-captain-after', 'release-batch', 'release-batch-gate', 'release-b-request', 'release-newfn-request', 'release-window', 'review-record'];
  for (const n of names) for (const ext of ['yml', 'yaml']) {
    const r = judge(`${n}.${ext}`);
    assert.equal(r.eligible, false, n);
    assert.match(r.reasons[0], /mechanismus/, n);
  }
});

test('příklad PM: běžný workflow (ci, lint) se změnou jen run: smí vetem', () => {
  for (const n of ['ci-example.yml', 'lint.yml', 'release-notes.yml']) assert.equal(judge(n).eligible, true, n);
});

// AUDIT-BRANA-1A (#2014, upstream audit tovarna-deploy-03): a workflow with an identity (WIF) / environment / secret / write permission = always a tap, whatever the diff.
// Ported from <upstream> scripts/release/__tests__/wf-veto.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7: the example list (PM data) must cover every sensitive workflow of the imported PM tree.
test('příklad PM: workflow s identitou WIF a tajemstvím: změna jen run: → klepnutí', () => {
  for (const n of ['deploy-admin-pm-fn.yml', 'hotfix-deploy.yml', 'MASTER-HEALTH.yml']) {
    const r = judge(n);
    assert.equal(r.eligible, false, n);
    assert.match(r.reasons[0], /identitou \/ tajemstvím \/ zápisem — vždy klepnutí/, n);
  }
});

const sensitive = (text) => /id-token\s*:\s*write/i.test(text)
  || /^\s*environment\s*:/im.test(text)
  || [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].some((m) => m[1] !== 'GITHUB_TOKEN')
  || /\b(?:actions|checks|contents|deployments|issues|packages|pages|pull-requests|statuses)\s*:\s*write\b/i.test(text);

test('sebetest detektoru citlivosti workflow', () => { // self-test first (záludnost 24): the guard below must not go blind
  assert.equal(sensitive('permissions:\n  id-token: write\n'), true);
  assert.equal(sensitive('jobs:\n  a:\n    environment: factory-secrets\n'), true);
  assert.equal(sensitive('env:\n  T: ${{ secrets.TELEGRAM_BOT_TOKEN }}\n'), true);
  assert.equal(sensitive('permissions:\n  statuses: write\n'), true);
  assert.equal(sensitive('permissions:\n  contents: read\n'), false);
  assert.equal(sensitive('env:\n  T: ${{ secrets.GITHUB_TOKEN }}\n'), false);
  assert.equal(sensitive('steps:\n  - run: echo environment ok\n'), false);
});

test('strážce: každý citlivý workflow stromu PM (klon, TEAMWAIN_UPSTREAM_DIR) je v příkladu workflowTapFiles', { skip: SKIP_NO_UPSTREAM }, () => {
  const dir = pathToFileURL(`${UPSTREAM_WF}/`);
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/i.test(f));
  assert.ok(files.length > 0, 'žádný workflow nenalezen — strážce by oslepl');
  const flagged = files.filter((f) => sensitive(readFileSync(new URL(f, dir), 'utf8')));
  assert.ok(flagged.length > 0, 'detektor nenašel žádný citlivý workflow — strážce by oslepl');
  const taps = compileTapFiles(riskB.workflowTapFiles);
  const missing = flagged.filter((f) => !taps.some((re) => re.test(f.toLowerCase())));
  assert.deepEqual(missing, [], `citlivé workflowy mimo workflowTapFiles (doplň do příkladu): ${missing.join(', ')}`);
});
