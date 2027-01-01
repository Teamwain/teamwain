// Parity port of upstream scripts/release/__tests__/batch-wait.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7. Same cases and names; the default branch of the simulated world is `master` and the project allowlist is passed in (batch-sim.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const sha = (c) => c.repeat(40);

// ── KAPITAN-DAVKA-CEKA-NA-KONTROLY (#1316): sloučení počká na povinné kontroly po posunu větve PATem ──────────────────
const W_MASTER = sha('d'); const W_HEAD = sha('1'); const W_TREE = sha('3');
/** Falešný GitHub s jedním PR (hlava už má strom i master → žádný posun větve). `merges` = fronta odpovědí PUT /merge; `onMerge(w)` smí sáhnout do světa. */
function waitWorld(merges, { onMerge = () => {}, checkRuns = [] } = {}) {
  const w = { master: W_MASTER, head: W_HEAD, labels: ['ready-to-ship'], puts: 0, log: [], sleeps: [] };
  const call = async (method, path) => {
    w.log.push(path);
    if (path === '/git/ref/heads/master') return { object: { sha: w.master } };
    let m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(path);
    if (m) return { tree: { sha: m[1] === W_MASTER ? sha('9') : W_TREE } };
    if (/^\/pulls\/1$/.test(path)) return { state: 'open', title: 'PR 1', labels: w.labels.map((name) => ({ name })), head: { sha: w.head, ref: 'pr1', repo: { full_name: 'o/r' } }, base: { ref: 'master' } };
    if (/^\/compare\//.test(path)) return { behind_by: 0 };
    if (/\/check-runs$/.test(path)) return { check_runs: checkRuns };
    return {};
  };
  const raw = async (method, path) => {
    if (!/\/merge$/.test(path)) return { status: 200, data: {} };
    onMerge(w);
    const r = merges[Math.min(w.puts++, merges.length - 1)];
    if (r.status === 200) { w.master = sha('f'); return { status: 200, data: { sha: w.master } }; }
    return r;
  };
  w.gh = { repo: 'o/r', call, raw, paginate: async () => [] };
  return w;
}
const IN_PROGRESS = { status: 405, data: { message: 'Repository rule violations found\n\nRequired status check "Docs Verify (x)" is in progress.' } };
const wManifest = { v: 1, run: '7', base: W_MASTER, branch: 'release/batch-7', entries: [{ n: 1, head: W_HEAD, tree: W_TREE, commit: W_HEAD }], tree: W_TREE, tip: W_HEAD, count: 1 };
const runWait = async (w, extra = {}) => {
  const { finishBatch } = await import('#core/train/batch-finish.mjs');
  return finishBatch({ gh: w.gh, cfg: { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' } }, manifest: wManifest, decision: { merge: 1 }, stampFn: async () => ({ ok: true }), defaultBranch: 'master', runUrl: 'https://github.com/o/r/actions/runs/1', sleepFn: async (ms) => { w.sleeps.push(ms); }, waitMs: 0, pollMs: 0, ...extra });
};

test('#1316: 405 „in progress“ 2× → pak 200: sloučeno bez STOP, mezi pokusy sleepFn(15 s)', async () => {
  const w = waitWorld([IN_PROGRESS, IN_PROGRESS, { status: 200 }]);
  const r = await runWait(w);
  assert.equal(r.stop, null);
  assert.deepEqual(r.merged, [1]);
  assert.deepEqual(w.sleeps, [15_000, 15_000]);
  assert.equal(w.puts, 3);
});

test('#1316: 405 „in progress“ déle než checksWaitMs → STOP merge', async () => {
  const w = waitWorld([IN_PROGRESS]);
  const r = await runWait(w, { checksWaitMs: 45_000 });
  assert.equal(r.stop.kind, 'merge');
  assert.match(r.stop.reason, /nedoběhly do 45 s/);
  assert.deepEqual(r.merged, []);
  assert.equal(w.puts, 4); // 1 + 3 čekání po 15 s
});

test('#1316: 405 s jiným textem a jiný kód → STOP hned, bez čekání', async () => {
  for (const bad of [{ status: 405, data: { message: 'Pull Request is not mergeable' } }, { status: 409, data: { message: 'Head branch was modified' } }]) {
    const w = waitWorld([bad]);
    const r = await runWait(w);
    assert.equal(r.stop.kind, 'merge');
    assert.deepEqual(w.sleeps, []);
    assert.equal(w.puts, 1);
  }
});

test('#1316: „Expected“ a červená povinná kontrola → STOP s důvodem bez čekání do limitu', async () => {
  const w = waitWorld([{ status: 405, data: { message: 'Required status check "Docs Verify" is expected.' } }], { checkRuns: [{ name: 'Docs Verify', conclusion: 'failure' }] });
  const r = await runWait(w);
  assert.equal(r.stop.kind, 'merge');
  assert.match(r.stop.reason, /Docs Verify.*červená/);
  assert.deepEqual(w.sleeps, []);
});

test('T94g3 (#953): povinná kontrola splněná jen stavem commitu → GitHub ji zná sám, sloučí se při dalším pokusu, na limit se nečeká', async () => {
  const w = waitWorld([{ status: 405, data: { message: 'Required status check "brana/check-full" is expected.' } }, { status: 200 }], { checkRuns: [] });
  const r = await runWait(w);
  assert.equal(r.stop, null);
  assert.deepEqual([r.merged, w.puts, w.sleeps], [[1], 2, [15_000]]);
  const ready = waitWorld([{ status: 200 }], { checkRuns: [] });
  assert.deepEqual([(await runWait(ready)).merged, ready.sleeps], [[1], []], 'the status was there before: no waiting at all');
});

test('#1316: mezi pokusy se pohne master → STOP master; změní se hlava PR → STOP head', async () => {
  const w = waitWorld([IN_PROGRESS], { onMerge: (x) => { x.master = sha('e'); } });
  const r = await runWait(w);
  assert.equal(r.stop.kind, 'master');
  assert.equal(w.puts, 1);
  const w2 = waitWorld([IN_PROGRESS], { onMerge: (x) => { x.head = sha('2'); } });
  const r2 = await runWait(w2);
  assert.equal(r2.stop.kind, 'head');
  assert.equal(w2.puts, 1);
});

test('#1316: během čekání zmizí štítek ready-to-ship → STOP head, žádný další PUT /merge', async () => {
  const w = waitWorld([IN_PROGRESS], { onMerge: (x) => { x.labels = []; } });
  const r = await runWait(w);
  assert.equal(r.stop.kind, 'head');
  assert.match(r.stop.reason, /štítek/);
  assert.equal(w.puts, 1);
  assert.deepEqual(r.merged, []);
});

test('#1316: veto se objeví během čekání (1. volání ok, 2. ne) → STOP veto, žádný další PUT /merge', async () => {
  // Port: `mergePr` re-reads the veto right before PUT /merge (call 2); the waiting `recheck` is call 3 — so "ok, ok, then not" = the veto appears while waiting.
  const w = waitWorld([IN_PROGRESS]);
  let calls = 0;
  const r = await runWait(w, { vetoCheck: async () => (++calls <= 2 ? { ok: true } : { ok: false, reason: 'veto vlastníka' }) });
  assert.equal(r.stop.kind, 'veto');
  assert.match(r.stop.reason, /veto vlastníka/);
  assert.equal(calls, 3);
  assert.equal(w.puts, 1);
});

test('port: veto těsně před PUT (uvnitř mergePr) → žádný PUT /merge vůbec, STOP veto', async () => {
  const w = waitWorld([{ status: 200 }]);
  let calls = 0;
  const r = await runWait(w, { vetoCheck: async () => (++calls === 1 ? { ok: true } : { ok: false, quiet: true, reason: 'veto přišlo po kontrole' }) });
  assert.equal(r.stop.kind, 'veto');
  assert.match(r.stop.reason, /veto přišlo po kontrole/);
  assert.deepEqual(r.merged, []);
  assert.equal(w.puts, 0, 'PUT /merge se nezavolal');
});

// ── KAPITAN-405-QUEUED (#1342): „is queued“ (kontrola čeká na runner) se čeká stejně jako „in progress“ ────────────────
const QUEUED = { status: 405, data: { message: 'Repository rule violations found\n\nRequired status check "Docs Verify (x)" is queued.' } };

test('#1342: 405 „is queued“ 2× → pak 200: sloučeno bez STOP, čekání po 15 s', async () => {
  const w = waitWorld([QUEUED, QUEUED, { status: 200 }]);
  const r = await runWait(w);
  assert.equal(r.stop, null);
  assert.deepEqual(r.merged, [1]);
  assert.deepEqual(w.sleeps, [15_000, 15_000]);
  assert.equal(w.puts, 3);
});

test('#1342: 405 „is queued“ do limitu → „povinné kontroly nedoběhly“', async () => {
  const w = waitWorld([QUEUED]);
  const r = await runWait(w, { checksWaitMs: 45_000 });
  assert.equal(r.stop.kind, 'merge');
  assert.match(r.stop.reason, /povinné kontroly nedoběhly do 45 s/);
  assert.equal(w.puts, 4);
});

test('#1342: jiné 405 (chybějící review) → STOP hned, bez čekání', async () => {
  const w = waitWorld([{ status: 405, data: { message: 'At least 1 approving review is required by reviewers with write access.' } }]);
  const r = await runWait(w);
  assert.equal(r.stop.kind, 'merge');
  assert.deepEqual(w.sleeps, []);
  assert.equal(w.puts, 1);
});

// ── KAPITAN-POSUN-WAIT-1 (#1616): GitHub ukáže novou hlavu PR až po ~2 min → výchozí čekání ji musí dočkat ───────────
function lateHeadWorld(showAfterMs, clock) {
  const w = { master: W_MASTER, labels: ['ready-to-ship'], sleeps: [], newSha: null, movedAt: 0 };
  const OLD_TREE = sha('4'); const NEW = sha('5');
  const call = async (method, path) => {
    if (path === '/git/ref/heads/master') return { object: { sha: w.master } };
    let m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(path);
    if (m) return { tree: { sha: m[1] === W_HEAD ? OLD_TREE : W_TREE } };
    if (method === 'POST' && path === '/git/commits') { w.newSha = NEW; w.movedAt = clock.t; return { sha: NEW }; }
    if (/^\/pulls\/1$/.test(path)) { const shown = w.newSha && clock.t - w.movedAt >= showAfterMs ? w.newSha : W_HEAD; return { state: 'open', title: 'PR 1', labels: w.labels.map((name) => ({ name })), head: { sha: shown, ref: 'pr1', repo: { full_name: 'o/r' } }, base: { ref: 'master' } }; }
    if (/^\/compare\//.test(path)) return { behind_by: 1 };
    return {};
  };
  const raw = async (method, path) => {
    if (/\/merge$/.test(path)) { w.master = sha('f'); return { status: 200, data: { sha: w.master } }; }
    return { status: 200, data: {} };
  };
  w.gh = { repo: 'o/r', call, raw, paginate: async () => [] };
  return w;
}

test('#1616: hlava PR se objeví až po 120 s → výchozí waitMs dávku nezastaví a PR se sloučí', async (t) => {
  const clock = { t: 1_000_000 };
  t.mock.method(Date, 'now', () => clock.t);
  const w = lateHeadWorld(120_000, clock);
  const { finishBatch } = await import('#core/train/batch-finish.mjs');
  const r = await finishBatch({ gh: w.gh, cfg: { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' } }, manifest: wManifest, decision: { merge: 1 }, stampFn: async () => ({ ok: true }), defaultBranch: 'master', runUrl: 'https://github.com/o/r/actions/runs/1', sleepFn: async (ms) => { clock.t += ms; } });
  assert.equal(r.stop, null);
  assert.deepEqual(r.merged, [1]);
});
