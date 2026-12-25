// Parity port of upstream scripts/release/__tests__/batch-push-wf.test.mjs @ 8e2a265. Same cases and names; the default branch of the simulated world is `master` and the project allowlist is passed in (batch-sim.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pushWf, BATCH_REF } from '#core/train/cli/batch-push-wf.mjs';
import { buildManifest } from '#core/train/batch-manifest.mjs';
import { World, runFlow, gateByContent } from './batch-sim.mjs';

const sha = (c) => c.repeat(40);
const BASE = sha('a');
const RUN = '4242';
const manifest = () => buildManifest({ run: RUN, base: BASE, entries: [
  { n: 1, head: sha('1'), tree: sha('b'), commit: sha('c') },
  { n: 2, head: sha('2'), tree: sha('d'), commit: sha('e') },
] });
const TIP = sha('e');
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
const no = { code: 1, stdout: '', stderr: 'chyba' };

/** Falešný git: `over` přepisuje odpověď podle prvního slova příkazu (nebo `merge-base`). Zaznamenává volání. */
function fakeGit(over = {}) {
  const calls = [];
  const def = {
    fetch: () => ok(),
    'rev-parse': (a) => ok(`${a.at(-1).startsWith('refs/remotes/origin/master') ? BASE : TIP}\n`),
    'bundle verify': () => ok(),
    'bundle list-heads': () => ok(`${TIP} ${BATCH_REF}\n`),
    'merge-base': () => ok(),
    'rev-list': () => ok(`${sha('c')}\n${sha('e')}\n`),
    push: () => ok(),
  };
  const git = (args) => {
    calls.push(args);
    const key = args[0] === 'bundle' ? `bundle ${args[1]}` : args[0];
    return (over[key] ?? def[key] ?? (() => { throw new Error(`neznámý git ${args.join(' ')}`); }))(args);
  };
  return { git, calls, pushes: () => calls.filter((a) => a[0] === 'push') };
}
const run = (g, extra = {}) => pushWf({ git: g.git, manifest: manifest(), bundle: '/tmp/b.bundle', run: RUN, token: 'x', defaultBranch: 'master', ...extra });

test('(d) shoda → push přesně +<tip>:refs/heads/release/batch-<run>, nic jiného', () => {
  const g = fakeGit();
  const r = run(g);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(g.pushes(), [['push', '-q', 'origin', `+${TIP}:refs/heads/release/batch-${RUN}`]]);
  assert.ok(g.calls.some((a) => a[0] === 'bundle' && a[1] === 'verify'), 'bundle verify proběhl');
  assert.deepEqual(g.calls.find((a) => a[0] === 'fetch'), ['fetch', '-q', '--no-tags', 'origin', sha('1'), sha('2')], 'předpoklady = hlavy PR');
});

test('(a) commit v bundlu ≠ tip manifestu → exit ≠ 0, žádný push', () => {
  const other = sha('f');
  const g = fakeGit({ 'bundle list-heads': () => ok(`${other} ${BATCH_REF}\n`), 'rev-parse': (a) => ok(`${a.at(-1).startsWith('refs/remotes/origin/master') ? BASE : other}\n`) });
  const r = run(g);
  assert.equal(r.ok, false);
  assert.match(r.reason, /není tip manifestu/);
  assert.equal(g.pushes().length, 0);
});

test('(b) tip není potomkem base → exit ≠ 0, žádný push', () => {
  const g = fakeGit({ 'merge-base': () => no });
  const r = run(g);
  assert.equal(r.ok, false);
  assert.match(r.reason, /není potomkem base/);
  assert.equal(g.pushes().length, 0);
});

test('(c) chybí token → exit ≠ 0 a srozumitelná hláška, git se nevolá', async () => {
  const g = fakeGit();
  const r = run(g, { token: '' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /chybí CAPTAIN_WORKFLOWS_TOKEN/);
  assert.equal(g.calls.length, 0);
  // CLI (in-process; port: the manifest is validated first, then the token check ends BEFORE the first git call)
  const { main } = await import('#core/train/cli/batch-push-wf.mjs');
  const { project, scripted, REPO, quiet } = await import('./cli-helpers.mjs');
  const p = project();
  try {
    const m = manifest();
    const env = { MANIFEST: JSON.stringify(m), BUNDLE: '/tmp/x.bundle', RUN, GITHUB_REPOSITORY: REPO };
    const calls = [];
    const { lines, result: code } = await quiet(() => main({ env, deps: { root: p.dir, readRef: p.readRef, makeGh: scripted([]).makeGh, git: (...a) => { calls.push(a); return ok(); } } }));
    assert.equal(code, 1);
    assert.match(lines.join('\n'), /::error::push_wf: chybí CAPTAIN_WORKFLOWS_TOKEN/);
    assert.equal(calls.length, 0);
  } finally { p.cleanup(); }
});

test('další neshody fail closed: master se pohnul, bundle verify, cizí hlava v bundlu, řetěz prvních rodičů, cizí větev, odmítnutý push', () => {
  const cases = [
    [{ 'rev-parse': (a) => ok(`${a.at(-1).startsWith('refs/remotes/origin/master') ? sha('9') : TIP}\n`) }, {}, /master se pohnul/],
    [{ 'bundle verify': () => no }, {}, /bundle verify selhal/],
    [{ 'bundle list-heads': () => ok(`${TIP} ${BATCH_REF}\n${TIP} refs/heads/master\n`) }, {}, /jedinou hlavu/],
    [{ 'bundle list-heads': () => ok(`${TIP} refs/heads/master\n`) }, {}, /jedinou hlavu/],
    [{ 'rev-list': () => ok(`${sha('e')}\n`) }, {}, /řetěz prvních rodičů/],
    [{ fetch: (a) => (a.includes('origin') ? no : ok()) }, {}, /hlavy PR/],
    [{}, { run: '9999' }, /není release\/batch-9999/],
    [{}, { manifest: { ...manifest(), entries: [] } }, /manifest neplatný/],
  ];
  for (const [over, extra, re] of cases) {
    const g = fakeGit(over);
    const r = run(g, extra);
    assert.equal(r.ok, false, String(re));
    assert.match(r.reason, re);
    assert.equal(g.pushes().length, 0, String(re));
  }
  const g = fakeGit({ push: () => ({ code: 1, stdout: '', stderr: 'remote rejected' }) });
  const r = run(g);
  assert.equal(r.ok, false);
  assert.match(r.reason, /push větve dávky odmítnut: remote rejected/);
});

// Simulace potřebuje `git merge-tree --write-tree` (git >= 2.38), stejně jako batch-sim.test.mjs.
const gv = (spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout.match(/(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
const OLD_GIT = gv.length === 2 && (gv[0] < 2 || (gv[0] === 2 && gv[1] < 38)) ? `git ${gv.join('.')} < 2.38` : false;
test('sim: needsWf bez tokenu s právem workflows → finish STOP sync u prvního PR, nic se nesloučí, větev PR stojí', { skip: OLD_GIT }, async () => {
  const w = new World();
  try {
    w.branch('pr1', { 'site/p1.txt': '1\n' }); w.openPr(1, 'pr1');
    w.moveMaster({ '.github/workflows/ci.yml': 'name: ci2\n' });
    const r = await runFlow(w, { order: [1], gate: gateByContent(), allowWf: true });
    assert.equal(r.finish.stop.kind, 'sync');
    assert.match(r.finish.stop.reason, /CAPTAIN_WORKFLOWS_TOKEN chybí/);
    assert.deepEqual(r.finish.merged, []);
    assert.equal(w.eventsOf('update-ref').length, 0);
  } finally { w.cleanup(); }
});
