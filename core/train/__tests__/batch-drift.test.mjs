// Parity port of upstream scripts/release/__tests__/batch-drift.test.mjs @ 8e2a265. Same cases and names; the default branch of the simulated world is `master` and the project allowlist is passed in (batch-sim.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { World, runFlow, gateByContent } from './batch-sim.mjs';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { overlayDrift, preflight } from '#core/train/batch-manifest.mjs';

const FP = ['deploy', 'fingerprints', 'default.json'].join('/');
const FP2 = ['deploy', 'fingerprints', 'fn-admin.json'].join('/');
const CODE = ['functions', 'src', 'a.ts'].join('/');
const SHA = (c) => c.repeat(40);

/**
 * Falešný GitHub nad světem + to, co potřebuje masterDrift. `opts.prFiles` = { n: [cesty navíc] }, `opts.hidePrFiles` = PR nevidí své soubory,
 * `opts.compareFails` = compare vyhodí.
 */
function driftGh(opts = {}) {
  return (gh, w) => {
    const o = w.o;
    const lsTree = (sha) => o(['ls-tree', sha]).stdout.split('\n').filter(Boolean).map((l) => { const [meta, path] = l.split('\t'); const [mode, type, s] = meta.split(' '); return { path, mode, type, sha: s }; });
    const raw = async (method, path, body) => {
      let m;
      if (method === 'GET' && (m = path.match(/^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/))) {
        if (opts.compareFails) throw new Error('compare HTTP 502');
        const [a, b] = [m[1], m[2]];
        const mb = o(['merge-base', a, b]).stdout.trim();
        const files = o(['diff', '--name-only', '--no-renames', mb, b]).stdout.split('\n').filter(Boolean).map((filename) => ({ filename }));
        const behind = o(['rev-list', '--count', `${b}..${a}`]).stdout.trim();
        const ahead = o(['rev-list', '--count', `${a}..${b}`]).stdout.trim();
        return { status: 200, ok: true, data: { status: behind === '0' ? (ahead === '0' ? 'identical' : 'ahead') : 'diverged', behind_by: Number(behind), files } };
      }
      if (method === 'GET' && (m = path.match(/^\/git\/trees\/([0-9a-f]{40})$/))) return { status: 200, ok: true, data: { sha: m[1], truncated: false, tree: lsTree(m[1]) } };
      if (method === 'POST' && path === '/git/trees') {
        const dir = mkdtempSync(join(tmpdir(), 'drift-idx-'));
        try {
          const g = makeGit(w.origin, { GIT_INDEX_FILE: join(dir, 'index') });
          g(['read-tree', body.base_tree]);
          // --index-info funguje i v holém repu; mód 0 = smazat cestu.
          g(['update-index', '--index-info'], { input: body.tree.map((e) => (e.sha === null ? `0 ${'0'.repeat(40)}\t${e.path}` : `${e.mode} ${e.sha}\t${e.path}`)).join('\n') + '\n' });
          return { status: 201, ok: true, data: { sha: g(['write-tree']).stdout.trim() } };
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
      return gh.raw(method, path, body);
    };
    return {
      ...gh,
      raw,
      async call(method, path, body) { const r = await raw(method, path, body); if (!r.ok) throw new Error(`${method} ${path} → ${r.status}`); return r.data; },
      async paginate(path, po) {
        const m = path.match(/^\/pulls\/(\d+)\/files$/);
        if (!m) return gh.paginate(path, po);
        const n = Number(m[1]);
        const head = w.rev(`refs/heads/${w.pulls.get(n).branch}`);
        const mb = o(['merge-base', 'refs/heads/master', head]).stdout.trim();
        const own = opts.hidePrFiles ? [] : o(['diff', '--name-only', mb, head]).stdout.split('\n').filter(Boolean);
        return [...own, ...(opts.prFiles?.[n] ?? [])].map((filename) => ({ filename }));
      },
    };
  };
}

/** Jedno PR (kód), brána zelená, „za běhu brány“ přibude na masteru `moveFiles`. */
async function scenario(moveFiles, opts = {}, { prFiles = { [CODE]: 'export const a = 2;\n' } } = {}) {
  const w = new World({ [FP]: '{"v":1}\n', [FP2]: '{"admin":1}\n' });
  w.branch('pr1', prFiles);
  w.openPr(1, 'pr1');
  let moved = null;
  const flow = await runFlow(w, {
    order: [1], gate: gateByContent(),
    hooks: { beforeFinish: (world) => { moved = world.moveMaster(moveFiles, 'deploy: otisky po nasazení fn-admin [docs-skip]'); }, wrapGh: driftGh(opts) },
  });
  return { w, flow, moved };
}

test('(a) drift jen otisky (změna, nový soubor i smazání) → sloučí; strom masteru = otestovaný strom + drift', async () => {
  const NEW = ['deploy', 'fingerprints', 'fn-new.json'].join('/');
  const { w, flow, moved } = await scenario({ [FP]: '{"v":2}\n', [FP2]: null, [NEW]: '{"n":1}\n' });
  try {
    assert.equal(flow.finish.stop, null, JSON.stringify(flow.finish.stop));
    assert.deepEqual(flow.finish.merged, [1]);
    assert.equal(flow.finish.invariant.ok, true);
    assert.match(flow.finish.invariant.drift, /jen o otisky\/docs \(3 souborů/);
    assert.equal(flow.finish.drift.to, moved);
    const master = w.masterSha();
    assert.ok(w.isAncestor(moved, master), 'sloučeno nad novým masterem');
    assert.equal(w.show(master, FP), '{"v":2}\n');
    assert.equal(w.show(master, NEW), '{"n":1}\n');
    assert.ok(!w.files(master).includes(FP2));
    assert.equal(w.show(master, CODE), 'export const a = 2;\n');
    assert.notEqual(w.treeOf(master), flow.manifest.entries[0].tree, 'otestovaný strom bez driftu by byl chyba');
  } finally { w.cleanup(); }
});

test('(b) drift v souboru mimo allowlist → STOP master, nic se nesloučí', async () => {
  const { w, flow } = await scenario({ 'README.md': 'jinak\n' });
  try {
    assert.equal(flow.finish.stop?.kind, 'master');
    assert.match(flow.finish.stop.reason, /master se pohnul během brány .* — master mezitím změnil README\.md/);
    assert.deepEqual(flow.finish.merged, []);
    assert.equal(w.eventsOf('merge').length, 0);
  } finally { w.cleanup(); }
});

test('(c) drift v allowlistu, ale cestu mění i PR dávky → STOP master (mutace: bez kontroly souborů PR tenhle test padne)', async () => {
  // PR cestu hlásí v /pulls/N/files, otestovaný strom ji ale má jako base (prepare ji vzal z masteru) — chytí to jen kontrola souborů PR.
  const { w, flow } = await scenario({ [FP]: '{"v":2}\n' }, { prFiles: { 1: [FP] } });
  try {
    assert.equal(flow.finish.stop?.kind, 'master');
    assert.match(flow.finish.stop.reason, /master i PR #1 mění/);
    assert.equal(w.eventsOf('merge').length, 0);
  } finally { w.cleanup(); }
});

test('(d) konflikt (otestovaný strom i master mění stejný otisk) → STOP master', async () => {
  // Soubory PR se tu schválně neukážou: pojistkou je trojcestné porovnání stromů (overlayDrift), ne seznam souborů.
  const { w, flow } = await scenario({ [FP]: '{"v":2}\n' }, { hidePrFiles: true }, { prFiles: { [CODE]: 'export const a = 2;\n', [FP]: '{"v":"pr"}\n' } });
  try {
    assert.equal(flow.finish.stop?.kind, 'master');
    assert.match(flow.finish.stop.reason, /konflikt: .*default\.json změnil master i dávka/);
    assert.equal(w.eventsOf('merge').length, 0);
  } finally { w.cleanup(); }
});

test('(e) nečitelný compare → STOP master (fail closed)', async () => {
  const { w, flow } = await scenario({ [FP]: '{"v":2}\n' }, { compareFails: true });
  try {
    assert.equal(flow.finish.stop?.kind, 'master');
    assert.match(flow.finish.stop.reason, /drift masteru nejde ověřit/);
    assert.equal(w.eventsOf('merge').length, 0);
  } finally { w.cleanup(); }
});

test('(f) 20. 11.: brána nad b4dbdfa7, mezitím commit otisků 48c8a8ca (jeden soubor) → jedno PR se sloučí, souhrn má řádek o driftu', async () => {
  const { w, flow, moved } = await scenario({ [FP]: '{"admin":"48c8a8ca"}\n' });
  try {
    assert.deepEqual(flow.finish.merged, [1]);
    assert.equal(flow.finish.stop, null);
    assert.equal(flow.finish.drift.from, flow.manifest.base);
    assert.equal(flow.finish.drift.to, moved);
    assert.deepEqual(flow.finish.drift.files, [FP]);
    assert.equal(flow.finish.drift.note.includes('master se pohnul jen o otisky/docs (1 souborů'), true);
    assert.equal(flow.stamps.length, 1);
    assert.equal(flow.stamps[0].tree, w.treeOf(w.masterSha()), 'razítko nese strom, který dostal master');
  } finally { w.cleanup(); }
});

// ── čisté funkce ──────────────────────────────────────────────────────────────────────────────────────────

test('preflight: pohnutý master bez driftu / s driftem pro jiný master / s prázdným driftem → STOP master', () => {
  const manifest = { base: SHA('a'), entries: [{ n: 1, head: SHA('1') }] };
  const heads = { 1: SHA('1') };
  const ok = { ok: true, from: SHA('a'), to: SHA('b'), files: [FP] };
  assert.equal(preflight({ manifest, merge: 1, masterSha: SHA('b'), heads }).kind, 'master');
  assert.equal(preflight({ manifest, merge: 1, masterSha: SHA('c'), heads, drift: ok }).kind, 'master');
  assert.equal(preflight({ manifest, merge: 1, masterSha: SHA('b'), heads, drift: { ...ok, files: [] } }).kind, 'master');
  assert.equal(preflight({ manifest, merge: 1, masterSha: SHA('b'), heads, drift: { ...ok, from: SHA('d') } }).kind, 'master');
  assert.match(preflight({ manifest, merge: 1, masterSha: SHA('b'), heads, drift: { ok: false, reason: 'důvod' } }).reason, / — důvod$/);
  assert.deepEqual(preflight({ manifest, merge: 1, masterSha: SHA('b'), heads, drift: ok }), { ok: true, drift: { from: SHA('a'), to: SHA('b'), files: [FP] } });
  assert.equal(preflight({ manifest, merge: 1, masterSha: SHA('b'), heads: { 1: SHA('2') }, drift: ok }).kind, 'head', 'drift hlavičky neomlouvá');
  assert.deepEqual(preflight({ manifest, merge: 1, masterSha: SHA('a'), heads }), { ok: true });
});

test('overlayDrift: čisté sloučení cesta po cestě; nečitelná položka = STOP', () => {
  const e = (c, mode = '100644') => ({ mode, type: 'blob', sha: SHA(c) });
  const at = (map) => (k, p) => map[k][p];
  assert.deepEqual(overlayDrift([FP], at({ base: { [FP]: e('1') }, tested: { [FP]: e('1') }, master: { [FP]: e('2') } })), { ok: true, entries: [{ path: FP, ...e('2') }] });
  assert.deepEqual(overlayDrift([FP], at({ base: { [FP]: e('1') }, tested: { [FP]: e('1') }, master: { [FP]: null } })), { ok: true, entries: [{ path: FP, ...e('1'), sha: null }] });
  assert.equal(overlayDrift([FP], at({ base: { [FP]: e('1') }, tested: { [FP]: e('3') }, master: { [FP]: e('2') } })).ok, false);
  assert.equal(overlayDrift([FP], at({ base: { [FP]: e('1') }, tested: { [FP]: e('1', '100755') }, master: { [FP]: e('2') } })).ok, false, 'změna módu je změna');
  assert.equal(overlayDrift([FP], at({ base: { [FP]: null }, tested: { [FP]: e('1') }, master: { [FP]: e('2') } })).ok, false);
  assert.equal(overlayDrift([FP], at({ base: {}, tested: { [FP]: e('1') }, master: { [FP]: e('2') } })).ok, false);
});
