// Ported from <upstream> scripts/ops/__tests__/dispatch-wf-plan.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - workflowPlanOk scenarios (a)-(f), the fail-closed cases and touchesWorkflow (VETO-WF-R2C #1381).
// Port change: upstream read the real workflow names of its repo; here the names are fixed neutral ones (a plain workflow, the captain and ship mechanism workflows) and the train data are the sample project's.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { touchesWorkflow, workflowPlanOk, loadGates, riskOf, loadSnapshot } from '../dispatcher-snapshot.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { ACTORS, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const trainWith = (workflowVeto) => { const t = trainConfig(); const riskB = { ...t.riskB, workflowTapFiles: ['release-captain*.yml', 'release-ship-*.yml'] }; if (workflowVeto === undefined) delete riskB.workflowVeto; else riskB.workflowVeto = workflowVeto; return { ...t, riskB }; };
const ON = trainWith(true);
const WF = '.github/workflows/';
const plainWf = `${WF}lint.yml`;
const captainWf = `${WF}release-captain.yml`;
const shipWf = `${WF}release-ship-prod.yml`;
const otherFile = 'src/a.ts';
const RUN_ONLY = ['@@ -10,4 +10,5 @@', '       - name: Lint', '         run: |', '           npm ci', '+          npm run lint', '           echo done'].join('\n');
const SENSITIVE = {
  permissions: ['@@ -1,3 +1,5 @@', ' name: CI', '+permissions:', '+  contents: write', ' on: push', ' jobs:'].join('\n'),
  secrets: ['@@ -10,3 +10,3 @@', '       - name: Test', '-        run: echo a', '+        run: echo ${{ secrets.X }}'].join('\n'),
  uses: ['@@ -5,3 +5,3 @@', '       - name: Checkout', '-        uses: actions/checkout@v4', '+        uses: actions/checkout@v5', '       - name: Test'].join('\n'),
};
const mod = (filename, patch = RUN_ONLY, status = 'modified') => ({ filename, status, ...(patch === null ? {} : { patch }) });

describe('workflowPlanOk — scenarios (a)–(f)', () => {
  test('(a) workflow PR jen s `run:` v běžném workflow + přepínač true → true', () => assert.equal(workflowPlanOk([mod(plainWf)], ON), true));
  test('(b) přepínač false / chybí / "true" / 1 → false (i u run:-only)', () => {
    for (const v of [false, undefined, 'true', 1, null]) assert.equal(workflowPlanOk([mod(plainWf)], trainWith(v)), false, `workflowVeto=${JSON.stringify(v)}`);
    assert.equal(workflowPlanOk([mod(plainWf)], undefined), false);
    assert.equal(workflowPlanOk([mod(plainWf)], { riskB: undefined }), false);
  });
  test('(c) citlivá změna (permissions, secrets, uses:) → false', () => {
    for (const [k, patch] of Object.entries(SENSITIVE)) assert.equal(workflowPlanOk([mod(plainWf, patch)], ON), false, k);
  });
  test('(d) mechanismový workflow (release-captain*, release-ship-*) → false i s run:-only', () => {
    assert.equal(workflowPlanOk([mod(captainWf)], ON), false);
    assert.equal(workflowPlanOk([mod(shipWf)], ON), false);
  });
  test('port: a project without a valid riskB.workflowTapFiles treats every workflow as a tap (fail closed)', () => {
    const none = { ...ON, riskB: { ...ON.riskB, workflowTapFiles: [] } };
    assert.equal(workflowPlanOk([mod(plainWf)], none), false);
  });
  test('(e) workflow + jiný soubor → false', () => assert.equal(workflowPlanOk([mod(plainWf), mod(otherFile, '@@ -1 +1 @@\n-a\n+b')], ON), false));
  test('(f) chybějící / prázdný patch, smazání, přejmenování → false', () => {
    assert.equal(workflowPlanOk([mod(plainWf, null)], ON), false);
    assert.equal(workflowPlanOk([mod(plainWf, '')], ON), false);
    assert.equal(workflowPlanOk([mod(plainWf, RUN_ONLY, 'removed')], ON), false);
    assert.equal(workflowPlanOk([{ ...mod(plainWf, RUN_ONLY, 'renamed'), previous_filename: captainWf }], ON), false);
  });
  test('fail closed: prázdný / chybějící / neúplný seznam (≥ 3000) a podivné položky → false, bez výjimky', () => {
    for (const raw of [[], undefined, null, 'x', [null], [{}], [{ filename: 7 }]]) assert.equal(workflowPlanOk(raw, ON), false, JSON.stringify(raw));
    assert.equal(workflowPlanOk(Array.from({ length: 3000 }, () => mod(plainWf)), ON), false, 'GitHub returns at most 3000 files - the list may be incomplete');
    assert.equal(workflowPlanOk([{ get filename() { throw new Error('boom'); } }], ON), false);
  });
  test('touchesWorkflow: jen cesty pod .github/workflows/', () => {
    assert.equal(touchesWorkflow([plainWf]), true);
    assert.equal(touchesWorkflow([otherFile, captainWf]), true);
    assert.equal(touchesWorkflow([otherFile]), false);
    assert.equal(touchesWorkflow(['.github/pull_request_template.md']), false);
    assert.equal(touchesWorkflow(undefined), false);
  });
});

describe('riskOf / loadGates: fail closed', () => {
  test('a risk read error = B without reasons', async () => {
    const r = await riskOf({ call: async () => { throw new Error('x'); } }, { title: 'T', head: { sha: 'a'.repeat(40) } }, 123, {}, ON);
    assert.deepEqual(r, { level: 'B', reasons: [] });
  });
  test('without a validator config the gates are empty (no API call)', async () => {
    let calls = 0;
    const gates = await loadGates({ call: async () => { calls += 1; } }, [], { labels: { state: {} } });
    assert.deepEqual(gates, {});
    assert.equal(calls, 0);
  });
});

// The snapshot wiring (upstream: the second describe of dispatch-wf-plan.test.mjs): the plan flag comes from the API data of `/pulls/N/files`.
const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const NOW = new Date('2026-11-05T10:00:00Z');
const SHA = 'a'.repeat(40);
const runtimeSa = JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy/service-accounts.json'), 'utf8'));

/** A fake GitHub (GET only): one draft PR of risk B with the given `/pulls/10/files`. */
function fakeGh(rawFiles) {
  const pulls = [{ number: 10, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: 'b'.repeat(40) } }];
  return {
    repo: REPO,
    paginate: async (p) => (p.startsWith('/pulls?state=open') ? pulls : p === '/pulls/10/files' ? rawFiles : []),
    call: async (m, p) => { if (m !== 'GET') throw new Error('write'); if (p.endsWith('/status')) return { statuses: [] }; if (p.startsWith('/commits/')) return { sha: SHA, commit: { committer: { date: '2026-11-05T08:00:00Z' } }, parents: [] }; return []; },
    raw: async (m, p) => (p.includes(`ref=${SHA}`) ? { status: 200, ok: true, data: { encoding: 'base64', content: Buffer.from('export const f = onCall(async () => 1);\n').toString('base64') } } : { status: 404, ok: false }),
  };
}
const planOf = async (rawFiles, train) => (await loadSnapshot(fakeGh(rawFiles), {
  cfg, wq, train, riskCfg: loadRisk(FIXTURE_PROJECT), runtimeSa, repair, releaseLabels, config: { project: { repo: REPO, defaultBranch: 'main' }, files: {} }, root: FIXTURE_PROJECT, defaultBranch: 'main', actors: ACTORS, now: NOW,
})).prs[0];

describe('loadSnapshot — wiring into the Dispatcher (vetoPlanOk from the API data)', () => {
  test('(a) workflow PR run:-only se zapnutým přepínačem → riziko B a vetoPlanOk true (patch z /pulls/N/files)', async () => {
    const pr = await planOf([mod(plainWf)], ON);
    assert.equal(pr.risk, 'B');
    assert.equal(pr.vetoPlanOk, true);
    assert.equal(pr.patch, undefined, 'the patch stays in memory only (#1017)');
    assert.ok(!JSON.stringify(pr).includes('npm run lint'), 'the patch does not get into the PR snapshot');
  });
  test('(b)–(f) přes snímek: vypnuto / citlivé / mechanismus / smíšené / bez patche → vetoPlanOk false', async () => {
    assert.equal((await planOf([mod(plainWf)], trainWith(false))).vetoPlanOk, false);
    assert.equal((await planOf([mod(plainWf)], trainWith(undefined))).vetoPlanOk, false);
    assert.equal((await planOf([mod(plainWf, SENSITIVE.permissions)], ON)).vetoPlanOk, false);
    assert.equal((await planOf([mod(captainWf)], ON)).vetoPlanOk, false);
    assert.equal((await planOf([mod(plainWf), mod(otherFile)], ON)).vetoPlanOk, false);
    assert.equal((await planOf([mod(plainWf, null)], ON)).vetoPlanOk, false);
  });
  test('(g) PR bez workflow: vetoEligibility jako dřív, přepínač na něj nemá vliv', async () => {
    const endpoint = ['src', 'web', 'x.ts'].join('/'); // a synthetic path of the sample project (content scope + veto paths, outside the tap paths)
    for (const t of [ON, trainWith(false)]) {
      const pr = await planOf([{ filename: endpoint, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }], t);
      assert.equal(pr.risk, 'B');
      assert.equal(pr.vetoPlanOk, true, 'an endpoint in the veto paths outside the tap paths = the veto plan is yes (unchanged against upstream)');
    }
  });
});
