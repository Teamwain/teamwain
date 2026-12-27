// T2c2c: tests of the port itself (not upstream cases): invalid manifest = nothing merged, every merge of a batch goes through `mergePr`,
// `deploy-none` = the batch passes without records, and the source checks that do not read workflows (upstream batch-workflow.test.mjs, the part without .github/workflows).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { World, runFlow, gateByContent } from './batch-sim.mjs';
import { buildManifest } from '#core/train/batch-manifest.mjs';
import { finishBatch } from '#core/train/batch-finish.mjs';
import { main as prepare } from '#core/train/cli/batch-prepare.mjs';
import { main as decide } from '#core/train/cli/batch-decide.mjs';
import { main as finish } from '#core/train/cli/batch-finish.mjs';
import { main as recordsMerge } from '#core/train/cli/records-merge.mjs';
import deployNone from '#adapters/deploy-none/index.mjs';
import { assertDeployAdapter } from '#core/adapters/contract.mjs';
import { project, scripted, jobEnv, quiet, REPO, KEY } from './cli-helpers.mjs';

const sha = (c) => c.repeat(40);
const entry = (n, c) => ({ n, head: sha(c), tree: sha(String(n)), commit: sha(c === 'a' ? 'b' : 'c') });
const manifest = (head = 'a') => buildManifest({ run: '7', base: sha('0'), entries: [entry(1, head)] });
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const zip = (w, n) => w.pulls.get(n);

// ── Manifest shape (no signature upstream; a port-only HMAC was removed in review PR #72) ─────────────────────────

test('port: decide a finish odmítnou neplatný manifest — nic se neslučuje, žádný zápis', async () => {
  const p = project();
  try {
    for (const bad of ['', '{nope', JSON.stringify({ run: '7' })]) {
      const j = jobEnv({ MANIFEST: bad, G0_RESULT: 'success', G0_TREE: sha('1') });
      const s = scripted([]);
      const deps = { root: p.dir, readRef: p.readRef, makeGh: s.makeGh };
      await quiet(() => decide({ argv: ['--github-output'], env: j.env, deps }));
      assert.equal(j.outputs().state, 'abort', bad);
      const j2 = jobEnv({ MANIFEST: bad, G0_RESULT: 'success', G0_TREE: sha('1') });
      await quiet(() => finish({ argv: ['--github-output'], env: j2.env, deps }));
      assert.equal(JSON.parse(j2.outputs().result).length, 0);
      assert.equal(s.calls.filter((c) => c.method !== 'GET').length, 0, 'žádný zápis');
      assert.equal(s.has('PUT', /\/merge$/), false);
      j.cleanup(); j2.cleanup();
    }
  } finally { p.cleanup(); }
});

// ── Every merge of the batch goes through `mergePr` ────────────────────────────────────────────────────────────────

const twoPrs = () => {
  const w = new World();
  for (const n of [1, 2]) { w.branch(`pr${n}`, { [`site/p${n}.txt`]: `${n}\n` }); w.openPr(n, `pr${n}`); }
  return w;
};
const merges = (w) => w.eventsOf('merge').map((e) => e[1]);

test('port: veto otevřené těsně před sloučením (riziko B bez platného schválení) → PR se nesloučí a zablokuje se, dávka stojí', async () => {
  const w = twoPrs();
  try {
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), vetoCheck: async ({ n }) => (n === 1 ? { ok: false, block: true, reason: 'riziko B bez platného schválení' } : { ok: true }) });
    assert.deepEqual(merges(w), []);
    assert.equal(r.finish.stop.kind, 'veto');
    assert.equal(r.finish.results.find((x) => x.n === 1).status, 'blocked');
    assert.match(r.finish.results.find((x) => x.n === 1).reason, /riziko B/);
    assert.equal(r.finish.invariant, null);
  } finally { w.cleanup(); }
});

test('port: hlava PR se změní mezi razítkem a sloučením → mergePr odmítne (sha), nic se nesloučí', async () => {
  const w = twoPrs();
  try {
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), afterStamp: (world) => { world.pushTo('pr1', { 'site/late.txt': 'x\n' }); } });
    assert.deepEqual(merges(w), []);
    assert.equal(r.finish.stop.kind, 'merge');
    assert.match(r.finish.stop.reason, /hlavička PR se změnila po bráně/);
    assert.equal(w.eventsOf('merge').length, 0, 'žádné PUT /merge');
  } finally { w.cleanup(); }
});

test('port: základ PR není výchozí větev projektu → mergePr odmítne (quiet), nic se nesloučí', async () => {
  const w = twoPrs();
  try {
    const rebase = (gh) => ({ ...gh, call: async (m, path, body) => { const d = await gh.call(m, path, body); return m === 'GET' && /^\/pulls\/\d+$/.test(path) ? { ...d, base: { ref: 'other' } } : d; }, raw: async (m, path, body) => { const r = await gh.raw(m, path, body); return m === 'GET' && /^\/pulls\/\d+$/.test(path) ? { ...r, data: { ...r.data, base: { ref: 'other' } } } : r; } });
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), hooks: { wrapGh: rebase } });
    assert.deepEqual(merges(w), []);
    assert.equal(r.finish.stop.kind, 'merge');
    assert.match(r.finish.stop.reason, /základ PR \(other\) není výchozí větev master/);
  } finally { w.cleanup(); }
});

test('port: finishBatch bez defaultBranch se odmítne (fail closed), nic se nezavolá', async () => {
  const calls = [];
  const gh = { repo: 'o/r', raw: async (...a) => { calls.push(a); return { status: 200, data: {} }; }, call: async (...a) => { calls.push(a); return {}; }, paginate: async () => [] };
  await assert.rejects(() => finishBatch({ gh, cfg: { labels: { ready: 'r', blocked: 'b' } }, manifest: manifest(), decision: { merge: 1 }, stampFn: async () => ({ ok: true }) }), /defaultBranch is required/);
  assert.equal(calls.length, 0);
});

test('port: v souborech dávky a záznamů je jediné PUT /merge v put-merge.mjs / merge-pr (žádné přímé volání)', () => {
  const files = [
    ...readdirSync('core/train').filter((f) => f.startsWith('batch-')).map((f) => join('core/train', f)),
    ...readdirSync('core/train/cli').filter((f) => f.startsWith('batch-') || f === 'records-merge.mjs').map((f) => join('core/train/cli', f)),
    'core/messages/batch.mjs', 'adapters/deploy-firebase/lib/records-merge.mjs',
  ];
  for (const f of files) assert.ok(!/['"`]PUT['"`]/.test(code(readFileSync(f, 'utf8'))), `${f}: žádné přímé PUT`);
  const fin = code(readFileSync('core/train/batch-finish.mjs', 'utf8'));
  assert.match(fin, /mergePr\(gh, e\.n, s\.sha,/);
  assert.match(code(readFileSync('adapters/deploy-firebase/lib/records-merge.mjs', 'utf8')), /putMerge\(gh, number, v\.headSha/);
});

test('port: skripty sloučení a rozhodnutí nespouští procesy (žádný child_process) — upstream batch-workflow, část bez .github/workflows', () => {
  const files = ['core/train/batch-finish.mjs', 'core/train/batch-drift.mjs', 'core/train/batch-merge-wait.mjs', 'core/train/batch-manifest.mjs', 'core/train/batch-bisect.mjs',
    'core/train/batch-plan.mjs', 'core/train/cli/batch-finish.mjs', 'core/train/cli/batch-decide.mjs', 'core/train/cli/batch-report.mjs', 'core/messages/batch.mjs'];
  for (const f of files) {
    const t = code(readFileSync(f, 'utf8'));
    assert.ok(!/child_process|execSync|spawnSync|execFile|\bspawn\(/.test(t), `${f}: žádné procesy`);
    assert.ok(!/import\(.*\)|eval\(|new Function/.test(t), `${f}: žádný dynamický kód`);
  }
});

// ── deploy-none: nothing to merge ──────────────────────────────────────────────────────────────────────────────────

test('port: deploy-none splňuje kontrakt a nemá co sloučit (mergeRecords = none)', async () => {
  assertDeployAdapter(deployNone, 'none');
  assert.deepEqual(await deployNone.mergeRecords({ gh: null, number: 1 }), { status: 'none', reasons: [], url: '' });
});

test('port: records-merge CLI s adaptérem deploy-none → merge=none, žádné volání GitHubu mimo čtení konfigurace, žádné sloučení', async () => {
  const p = project({ edit: { 'teamwain.config.json': (t) => { t.adapters.deploy = 'none'; } } });
  const j = jobEnv({ PR_NUMBER: '12', RECORDS_EXPECTED_SHA: sha('a') });
  const s = scripted([]);
  try {
    const { result } = await quiet(() => recordsMerge({ env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } }));
    assert.equal(result, 0);
    assert.equal(j.outputs().merge, 'none');
    assert.equal(s.calls.length, 0);
  } finally { j.cleanup(); p.cleanup(); }
});

test('port: dávka s deploy-none projde bez záznamů (finish dávky nevolá žádný adaptér záznamů a sloučí)', async () => {
  const w = twoPrs();
  try {
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent() });
    assert.deepEqual(r.finish.merged, [1, 2]);
    assert.equal(r.finish.invariant.ok, true);
  } finally { w.cleanup(); }
});

// Port fix (review PR #72): the history query used a literal `${…}` (escaped template) → always 404 → the floating batch size was never used.
test('port: loadGateSamples se ptá na runy workflowu kapitána z names (skutečná cesta, ne doslovná šablona)', async () => {
  const { loadGateSamples } = await import('#core/train/gate-samples.mjs');
  const asked = [];
  const now = new Date('2026-12-03T12:00:00Z');
  const gh = { call: async (m, path) => { asked.push(path); return path.includes('/runs?') ? { workflow_runs: [{ id: 5, created_at: '2026-12-03T11:00:00Z', display_title: 'x' }] } : { jobs: [] }; } };
  const r = await loadGateSamples(gh, { historyHours: 24, historyRuns: 5 }, now, 'my-captain.yml');
  assert.deepEqual(r, []);
  assert.match(asked[0], /^\/actions\/workflows\/my-captain\.yml\/runs\?status=completed&per_page=15$/);
  assert.equal(asked[1], '/actions/runs/5/jobs?filter=latest&per_page=100');
});
