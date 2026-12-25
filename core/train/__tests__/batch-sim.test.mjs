// Parity port of upstream scripts/release/__tests__/batch-sim.test.mjs @ 8e2a265. Same cases and names; the default branch of the simulated world is `master` and the project allowlist is passed in (batch-sim.mjs).
import { test as nodeTest } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { World, runFlow, gateByContent, ZAP_HEAD, ID, cfg, SIM_ALLOWLIST } from './batch-sim.mjs';
import { makeGit, resolveConflict } from '#core/merge/conflict-resolve.mjs';
import { buildBatch } from '#core/train/batch-build.mjs';
import { prefixOf, buildManifest, verifyTests } from '#core/train/batch-manifest.mjs';
import { pushWf } from '#core/train/cli/batch-push-wf.mjs';

// Simulace používá `git merge-tree --write-tree` (git >= 2.38, jako GitHub). Server runner-x má git 2.34.1 → testy tam nemohou projít
// (hlídač masteru a Docs Regenerate padaly na „release train tools“). Skip jen při starém gitu; jinde běží beze změny.
const gitVer = (spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout.match(/(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
const OLD_GIT = gitVer.length === 2 && (gitVer[0] < 2 || (gitVer[0] === 2 && gitVer[1] < 38)) ? `git ${gitVer.join('.')} < 2.38 (merge-tree --write-tree)` : false;
const test = (name, fn) => nodeTest(name, { skip: OLD_GIT }, fn);

// Registr zapojení: společná hlavička + jeden nový řádek (dvě PR přidávají řádek na stejné místo = konflikt, který kapitán řeší jako union)
const zap = (row) => `${ZAP_HEAD}| ${row} |\n`;

/** Svět se zadanými PR: spec = { n: { files, from?, title? } }; všechny jsou větve z masteru a mají ready-to-ship. */
function worldWith(spec) {
  const w = new World();
  for (const [n, s] of Object.entries(spec)) {
    w.branch(`pr${n}`, s.files, { from: s.from ?? 'master' });
    w.openPr(Number(n), `pr${n}`, { title: s.title ?? `PR ${n}`, draft: s.draft ?? false });
  }
  return w;
}

const five = () => worldWith({
  1: { files: { 'site/p1.txt': '1\n' } },
  2: { files: { 'docs/platform/zapojeni.md': zap('Z2 | druhý') } },
  3: { files: { 'docs/platform/zapojeni.md': zap('Z3 | třetí') } },
  4: { files: { 'site/p4.txt': '4\n' } },
  5: { files: { 'svc/src/b.ts': 'export const b = 2;\n' } },
});

const rows = (text) => text.split('\n').filter((l) => /^\| Z\d/.test(l)).map((l) => l.split('|')[1].trim());

test('a) 5 PR zelené: jedna brána, všech 5 sloučeno, strom masteru == strom otestované dávky (union konflikt v zapojeni.md vyřešen)', async () => {
  const w = five();
  try {
    const gateLog = [];
    const r = await runFlow(w, { order: [1, 2, 3, 4, 5], gate: gateByContent(gateLog) });
    assert.equal(r.gatesRun, 1, 'jedna brána pro celou dávku');
    assert.deepEqual(r.finish.merged, [1, 2, 3, 4, 5]);
    assert.equal(r.finish.stop, null);
    assert.equal(r.finish.invariant.ok, true);
    // Invariant na skutečných stromech
    assert.equal(w.treeOf(w.masterSha()), r.manifest.tree, 'strom masteru == strom otestované dávky');
    assert.equal(w.treeOf(gateLog[0]), r.manifest.tree, 'brána testovala vrchol dávky');
    // Union: obě řádky registru přežily, ID jen jednou
    assert.deepEqual(rows(w.show(w.masterSha(), 'docs/platform/zapojeni.md')), ['Z1', 'Z2', 'Z3']);
    assert.deepEqual(r.manifest.entries.find((e) => e.n === 3).resolved, ['docs/platform/zapojeni.md']);
    // Každé PR: razítko na hlavu se stromem prefixu, squash commit má strom prefixu
    assert.equal(r.stamps.length, 5);
    r.stamps.forEach((s, i) => assert.equal(s.tree, r.manifest.entries[i].tree));
    // PR 1 je aktuální s masterem a má strom z manifestu → žádný doladěný commit; ostatní ho potřebují
    assert.equal(w.eventsOf('create-commit').length, 4);
    // Etapy: po každém sloučení je master jeden commit s přesným mezistromem
    const merges = w.eventsOf('merge').map((e) => e[2]);
    merges.forEach((sha, i) => assert.equal(w.treeOf(sha), r.manifest.entries[i].tree));
    // štítky beze změny, žádné issue, větve PR smazané
    assert.equal(w.issues.length, 0);
    assert.equal(w.eventsOf('label+').length, 0);
  } finally { w.cleanup(); }
});

test('b) 6 PR, červené je 3.: půlení ho najde nejvýš 3 dalšími branami, sloučí 1–2, 3. dostane ship-blocked, 4–6 čekají se štítkem', async () => {
  const w = worldWith({
    1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } }, 3: { files: { 'BAD.txt': 'červené\n' } },
    4: { files: { 'site/p4.txt': '4\n' } }, 5: { files: { 'site/p5.txt': '5\n' } }, 6: { files: { 'site/p6.txt': '6\n' } },
  });
  try {
    const r = await runFlow(w, { order: [1, 2, 3, 4, 5, 6], gate: gateByContent() });
    assert.ok(r.gatesRun <= 4, `bran ${r.gatesRun}`);
    assert.equal(r.gatesRun, 4); // 6 → 3 (červená) → 1 (zelená) → 2 (zelená) → viník 3
    assert.equal(r.decision.culprit, 3);
    assert.equal(r.decision.merge, 2);
    assert.deepEqual(r.finish.merged, [1, 2]);
    assert.equal(w.treeOf(w.masterSha()), prefixOf(r.manifest, 2).tree, 'master = otestovaný prefix 2');
    assert.ok(w.labelsOf(3).includes('ship-blocked') && !w.labelsOf(3).includes('ready-to-ship'));
    assert.equal(r.finish.results.find((x) => x.n === 3).status, 'blocked');
    for (const n of [4, 5, 6]) {
      assert.deepEqual(w.labelsOf(n), ['ready-to-ship'], `#${n} zůstává se štítkem`);
      assert.equal(r.finish.results.find((x) => x.n === n).status, 'skipped');
    }
    assert.equal(w.issues.length, 0);
  } finally { w.cleanup(); }
});

test('b2) červené je 1. PR z 6: nejvýš 3 sondy, nic se nesloučí, viník zablokován', async () => {
  const w = worldWith({ 1: { files: { 'BAD.txt': 'x\n' } }, 2: { files: { 'site/p2.txt': '2\n' } }, 3: { files: { 'site/p3.txt': '3\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent() });
    assert.equal(r.decision.culprit, 1);
    assert.equal(r.decision.merge, 0);
    assert.deepEqual(r.finish.merged, []);
    assert.equal(w.masterSha(), r.manifest.base);
    assert.ok(w.labelsOf(1).includes('ship-blocked'));
    assert.ok(r.gatesRun <= 4);
  } finally { w.cleanup(); }
});

test('b3) jedno PR a červené: jediná brána, viník je rovnou ono', async () => {
  const w = worldWith({ 1: { files: { 'BAD.txt': 'x\n' } } });
  try {
    const r = await runFlow(w, { order: [1], gate: gateByContent() });
    assert.equal(r.gatesRun, 1);
    assert.equal(r.decision.culprit, 1);
    assert.ok(w.labelsOf(1).includes('ship-blocked'));
  } finally { w.cleanup(); }
});

test('c) PR se skutečným konfliktem vypadne ze dávky (ship-blocked + komentář), zbytek se sloučí a invariant platí', async () => {
  const w = worldWith({
    1: { files: { 'site/p1.txt': '1\n' } },
    2: { files: { 'svc/src/a.ts': 'export const a = 2;\n' } },
    3: { files: { 'svc/src/a.ts': 'export const a = 3;\n' } },
    4: { files: { 'site/p4.txt': '4\n' } },
  });
  try {
    const r = await runFlow(w, { order: [1, 2, 3, 4], gate: gateByContent() });
    assert.deepEqual(r.manifest.entries.map((e) => e.n), [1, 2, 4]);
    const ex = r.excluded.find((x) => x.n === 3);
    assert.equal(ex.status, 'blocked');
    assert.match(ex.reason, /konflikt s masterem/);
    assert.ok(w.labelsOf(3).includes('ship-blocked'));
    assert.equal(w.eventsOf('comment').filter((e) => e[1] === 3).length, 1);
    assert.deepEqual(r.finish.merged, [1, 2, 4]);
    assert.equal(w.treeOf(w.masterSha()), r.manifest.tree);
    assert.equal(w.show(w.masterSha(), 'svc/src/a.ts'), 'export const a = 2;\n');
  } finally { w.cleanup(); }
});

test('d) master se pohne během brány → STOP celé dávky, nic se nesloučí, žádné issue, PR čekají', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    let moved;
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), hooks: { beforeFinish: (world) => { moved = world.moveMaster({ 'README.md': 'změna\n' }); } } });
    assert.equal(r.finish.stop.kind, 'master');
    assert.equal(r.finish.stop.partial, false);
    assert.deepEqual(r.finish.merged, []);
    assert.equal(w.masterSha(), moved, 'master zůstal tam, kam ho posunul někdo jiný');
    assert.equal(w.issues.length, 0);
    assert.equal(w.eventsOf('merge').length, 0);
    assert.deepEqual([1, 2].map((n) => w.labelsOf(n)), [['ready-to-ship'], ['ready-to-ship']]);
  } finally { w.cleanup(); }
});

test('e) nový push do PR během brány → STOP, nic se nesloučí; PR 3 je vyřazeno, ostatní čekají se štítkem', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } }, 3: { files: { 'site/p3.txt': '3\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent(), hooks: { beforeFinish: (world) => { world.pushTo('pr3', { 'site/p3.txt': 'jiný obsah\n' }); } } });
    assert.equal(r.finish.stop.kind, 'head');
    assert.deepEqual(r.finish.merged, []);
    assert.match(r.finish.results.find((x) => x.n === 3).reason, /vyřazeno z dávky/);
    assert.equal(w.eventsOf('merge').length, 0);
    assert.equal(w.issues.length, 0);
    for (const n of [1, 2, 3]) assert.deepEqual(w.labelsOf(n), ['ready-to-ship']);
  } finally { w.cleanup(); }
});

test('e2) push do PR ZA otestovaným prefixem (po viníkovi) sloučení prefixu nezastaví', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'BAD.txt': 'x\n' } }, 3: { files: { 'site/p3.txt': '3\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent(), hooks: { beforeFinish: (world) => { world.pushTo('pr3', { 'site/p3.txt': 'jiný\n' }); } } });
    assert.deepEqual(r.finish.merged, [1]);
    assert.equal(r.finish.stop, null);
    assert.equal(w.treeOf(w.masterSha()), prefixOf(r.manifest, 1).tree);
  } finally { w.cleanup(); }
});

test('f) neshoda stromu: squash commit PR 2 nemá strom z manifestu → STOP po prvním sloučení, issue master-red, nic se nevrací', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } }, 3: { files: { 'site/p3.txt': '3\n' } } });
  try {
    w.faults.squashTree = { 2: w.treeOf(w.masterSha()) }; // GitHub „sloučí“ jiný strom
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent() });
    assert.equal(r.finish.stop.kind, 'tree');
    assert.equal(r.finish.stop.partial, true);
    assert.deepEqual(r.finish.merged, [1, 2]);
    assert.equal(w.issues.length, 1);
    assert.deepEqual(w.issues[0].labels, ['master-red']);
    assert.match(w.issues[0].title, /neotestovaném mezistromu/);
    assert.equal(r.finish.results.find((x) => x.n === 3).status, 'skipped');
    assert.deepEqual(w.labelsOf(3), ['ready-to-ship']);
    // nic se nevrátilo: master je pořád poslední squash commit
    assert.equal(w.masterSha(), w.eventsOf('merge').at(-1)[2]);
  } finally { w.cleanup(); }
});

test('f2) INVARIANT na vrcholu masteru po posledním sloučení nesedí → alert, issue master-red, STOP', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    const wrap = (gh, world) => {
      const reads = new Map();
      return { ...gh, async call(method, path, body) {
        const data = await gh.call(method, path, body);
        const m = path.match(/^\/git\/commits\/([0-9a-f]{40})$/);
        if (m && world.eventsOf('merge').length === 2 && m[1] === world.masterSha()) {
          reads.set(m[1], (reads.get(m[1]) ?? 0) + 1);
          if (reads.get(m[1]) >= 2) return { ...data, tree: { sha: 'f'.repeat(40) } }; // druhé čtení vrcholu = závěrečná kontrola
        }
        return data;
      } };
    };
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), hooks: { wrapGh: wrap } });
    assert.deepEqual(r.finish.merged, [1, 2]);
    assert.equal(r.finish.invariant.ok, false);
    assert.equal(r.finish.stop.kind, 'invariant');
    assert.equal(w.issues.length, 1);
    assert.deepEqual(w.issues[0].labels, ['master-red']);
    assert.match(w.issues[0].title, /master ≠ otestovaný strom/);
  } finally { w.cleanup(); }
});

test('g) master změnil workflow, větve PR jsou zastaralé → PR odložena (push do větve by workflows odmítl), dávka nevznikne', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    w.branch('pr3', { 'site/p3.txt': '3\n' }); w.openPr(3, 'pr3');
    w.moveMaster({ '.github/workflows/ci.yml': 'name: ci2\n' }); // PR 1–3 jsou za masterem, který změnil workflow
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent() });
    // všechny tři větve jsou za masterem se změnou workflow → žádná nejde bezpečně pushnout
    assert.deepEqual(r.excluded.map((x) => [x.n, x.status]).sort(), [[1, 'deferred'], [2, 'deferred'], [3, 'deferred']]);
    assert.equal(r.manifest, null);
  } finally { w.cleanup(); }
});

test('g3) #1262: master změnil workflow, allowWf → PR zůstanou v dávce s needsWf; bundle → push_wf → brána → finish (PATCH jen přes ghWf)', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    w.moveMaster({ '.github/workflows/ci.yml': 'name: ci2\n' });
    const wfPatches = [];
    const ghWf = (gh) => ({ ...gh, raw: async (m, path, body) => { if (m === 'PATCH') wfPatches.push(path); return gh.raw(m, path, body); } });
    let pushed = null;
    // Stejné příkazy jako batch-prepare.mjs (bundle bez hlav PR) a push_wf (batch-push-wf.mjs) nad čistým klonem masteru.
    const pushBatch = async ({ git, dir, manifest, built, base }) => {
      git(['update-ref', 'refs/heads/batch', built.tip]);
      const file = `${dir}/../batch-${manifest.run}.bundle`;
      git(['bundle', 'create', '-q', file, 'refs/heads/batch', `^${base}`, ...built.entries.map((e) => `^${e.head}`)]);
      const pdir = `${dir}-push`;
      const pg = makeGit(w.root, ID);
      pg(['clone', '-q', '--no-checkout', w.origin, pdir]);
      pushed = pushWf({ git: makeGit(pdir, ID), manifest, bundle: file, run: manifest.run, token: 'x', defaultBranch: 'master' });
    };
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), allowWf: true, ghWf, pushBatch });
    assert.equal(pushed?.ok, true, pushed?.reason);
    assert.deepEqual(r.excluded, [], 'nic se neodkládá');
    assert.deepEqual(r.manifest.entries.map((e) => e.needsWf), [true, true]);
    assert.equal(w.rev(`refs/heads/${r.manifest.branch}`), r.manifest.tip, 'push_wf pushnul přesně tip');
    assert.deepEqual(r.finish.merged, [1, 2]);
    assert.equal(r.finish.invariant.ok, true);
    assert.deepEqual(wfPatches, ['/git/refs/heads/pr1', '/git/refs/heads/pr2'], 'větve PR posouvá jen klient s právem workflows');
    assert.equal(w.show(w.masterSha(), '.github/workflows/ci.yml'), 'name: ci2\n', 'workflow z masteru zůstává');
  } finally { w.cleanup(); }
});

test('g2) PR mění workflow → do dávky nikdy (odloženo), zbytek projde', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { '.github/workflows/ci.yml': 'name: změněno\n' } }, 3: { files: { 'site/p3.txt': '3\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent() });
    assert.equal(r.excluded.find((x) => x.n === 2).status, 'deferred');
    assert.deepEqual(r.finish.merged, [1, 3]);
    assert.ok(!w.files(w.masterSha()).includes('site/p2.txt'));
    assert.equal(w.show(w.masterSha(), '.github/workflows/ci.yml'), 'name: ci\n');
    assert.deepEqual(w.labelsOf(2), ['ready-to-ship'], 'odložené PR si štítek nechává');
  } finally { w.cleanup(); }
});

test('h) brána zrušená (cancelled) → nic se nesloučí a nikdo se neobviňuje', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2], gate: () => 'cancelled' });
    assert.match(r.decision.abort, /cancelled/);
    assert.deepEqual(r.finish.merged, []);
    assert.equal(r.finish.stop.kind, 'abort');
    assert.equal(w.eventsOf('label+').length, 0);
    assert.equal(w.masterSha(), r.manifest.base);
  } finally { w.cleanup(); }
});

test('i) brána testovala jiný strom, než slibuje manifest (nebo ho nehlásí) → verifyTests ho odmítne', () => {
  const m = buildManifest({ run: '1', base: 'a'.repeat(40), entries: [{ n: 1, head: 'b'.repeat(40), tree: 'c'.repeat(40), commit: 'd'.repeat(40) }] });
  assert.equal(verifyTests(m, [{ prefix: 1, result: 'success', tree: 'e'.repeat(40) }]).ok, false);
  assert.equal(verifyTests(m, [{ prefix: 1, result: 'success' }]).ok, false, 'chybějící strom v hlášení brány = nevěřit');
  assert.equal(verifyTests(m, [{ prefix: 1, result: 'success', tree: 'c'.repeat(40) }]).ok, true);
});

test('j) razítko brány nejde zapsat → STOP u prvního PR, nic se nesloučí, master beze změny', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent(), stampOk: false });
    assert.equal(r.finish.stop.kind, 'stamp');
    assert.equal(r.finish.stop.partial, false);
    assert.equal(w.masterSha(), r.manifest.base);
    assert.equal(w.issues.length, 0);
  } finally { w.cleanup(); }
});

test('k) PR bez ready-to-ship nebo zavřené se do dávky nedostane (tiše), draft se označí jako ready', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' }, draft: true }, 2: { files: { 'site/p2.txt': '2\n' } } });
  try {
    w.pulls.get(2).labels.delete('ready-to-ship');
    const r = await runFlow(w, { order: [1, 2], gate: gateByContent() });
    assert.deepEqual(r.manifest.entries.map((e) => e.n), [1]);
    assert.equal(r.excluded.find((x) => x.n === 2).status, 'skipped');
  } finally { w.cleanup(); }
});

// ── Rovnocennost s řešením po jednom (STOP podmínka zadání) ──────────────────────────────────────────────────────

test('ekvivalence: konflikt v zapojeni.md dá v dávce tentýž strom jako sériové sloučení (update-branch + resolveConflict po sloučení předchozího PR)', async () => {
  const w = five();
  try {
    // dávka (bez sloučení čehokoli)
    const { git, dir } = w.clone();
    const base = git(['rev-parse', 'refs/remotes/origin/master']).stdout.trim();
    const prs = [2, 3].map((n) => ({ n, ref: `pr${n}`, head: w.rev(`refs/heads/pr${n}`), title: `PR ${n}` }));
    const built = await buildBatch({ git, workdir: dir, baseSha: base, prs, generators: async () => ({ ok: true }), allowlist: SIM_ALLOWLIST });
    const batchTree = built.entries.find((e) => e.n === 3).tree;

    // sériově: PR 2 se squashne do masteru (strom = merge-tree), pak se PR 3 aktualizuje podle masteru s řešením konfliktu
    const mt = w.o(['merge-tree', '--write-tree', w.masterSha(), prs[0].head]).stdout.split('\n')[0].trim();
    const sq = w.o(['commit-tree', mt, '-p', w.masterSha(), '-m', 'squash 2']).stdout.trim();
    w.o(['update-ref', 'refs/heads/master', sq]);
    const c = w.clone();
    const r = await resolveConflict({ git: c.git, workdir: c.dir, baseRef: 'master', headRef: 'pr3', headSha: prs[1].head, generators: async () => ({ ok: true }), push: false, allowlist: SIM_ALLOWLIST });
    assert.equal(r.ok, true);
    assert.equal(c.git(['rev-parse', `${r.sha}^{tree}`]).stdout.trim(), batchTree, 'stejný strom jako v dávce');
  } finally { w.cleanup(); }
});

test('prefixy jsou řetěz: první rodič každého commitu dávky je předchozí prefix, druhý hlavička PR, první prefix má za rodiče base', async () => {
  const w = worldWith({ 1: { files: { 'site/p1.txt': '1\n' } }, 2: { files: { 'site/p2.txt': '2\n' } }, 3: { files: { 'site/p3.txt': '3\n' } } });
  try {
    const r = await runFlow(w, { order: [1, 2, 3], gate: gateByContent() });
    r.manifest.entries.forEach((e, i) => {
      const parents = w.o(['rev-list', '--parents', '-n', '1', e.commit]).stdout.trim().split(' ').slice(1);
      assert.deepEqual(parents, [i === 0 ? r.manifest.base : r.manifest.entries[i - 1].commit, e.head]);
    });
  } finally { w.cleanup(); }
});

test('ID/identita: git v testu dostává jen testovací identitu (sanity helperu)', () => { assert.equal(ID.GIT_AUTHOR_NAME, 't'); assert.equal(cfg.labels.ready, 'ready-to-ship'); });
