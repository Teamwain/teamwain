// Ported from <upstream> scripts/deploy/__tests__/frozen-isolation.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - part B (the generator and the checks on SYNTHETIC trees).
// Part A of upstream (real tree of the product: fingerprints of 33 frozen functions, tripwires over named product files) is product data -> docs/testy-parita-vynechano.json.
// T4g (#171): paths come from the setting `adapterOptions.deploy-firebase.frozen`; node --test, no network, no git (the CLI gets a fake git / tar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { barelSource, checkFrozenIsolation, checkSnapshotIntegrity, extraDepth, fixDirname, isTypeOnly, presentFiles, readManifest, relSpecifier, resolveFrozen, rewriteCoreImports, snapshotPath, textHash } from '../lib/frozen.mjs';
import { buildSnapshot, manifestFor, writeSnapshot } from '../lib/frozen-snapshot.mjs';
import { main as snapshotCli } from '../bin/frozen-snapshot.mjs';
import { capture } from './cli-fixture.mjs';

const RAW = { srcDir: 'backend/src', dir: 'backend/src/frozen', manifest: 'deploy/frozen-snapshot.json', entries: ['backend/src/legacy/index.ts', 'backend/src/legacy/seed.ts'], core: { name: '@acme/core', srcDir: 'packages/core/src' } };
const cfg = resolveFrozen(RAW);
const F = cfg.dir;

test('resolveFrozen: null = no snapshot; a valid setting gets derived names; every bad shape is refused (fail closed)', () => {
  assert.equal(resolveFrozen(null), null);
  assert.equal(resolveFrozen(undefined), null);
  assert.equal(cfg.srcDir, 'backend/src');
  assert.equal(cfg.coreBarel, `${F}/_core/index.ts`);
  assert.deepEqual(cfg.extraFiles, ['README.md']);
  assert.equal(resolveFrozen({ ...RAW, core: undefined }).core, null);
  for (const bad of [[], 'x', { ...RAW, dir: '/abs' }, { ...RAW, dir: '../x' }, { ...RAW, manifest: 'a/../b.json' }, { ...RAW, entries: [] }, { ...RAW, entries: [`${F}/a.ts`] }, { ...RAW, dir: 'other/frozen' },
    { ...RAW, core: { name: 'NOT A PKG', srcDir: 'p/src' } }, { ...RAW, srcDir: undefined }, { ...RAW, extra: 1 }, { ...RAW, extraFiles: ['a/b'] }]) {
    assert.throws(() => resolveFrozen(bad), /adapterOptions\.deploy-firebase\.frozen/, JSON.stringify(bad).slice(0, 60));
  }
});

// parity: snapshotPath zrcadlí backend/src a jádro, jinak odmítne
test('snapshotPath zrcadlí backend/src a jádro, jinak odmítne', () => {
  assert.equal(snapshotPath('backend/src/services/router.ts', cfg), `${F}/services/router.ts`);
  assert.equal(snapshotPath('packages/core/src/access/gate.ts', cfg), `${F}/_core/access/gate.ts`);
  assert.throws(() => snapshotPath('site/src/x.ts', cfg));
  assert.throws(() => snapshotPath(`${F}/x.ts`, cfg));
});

// parity: import jádra → relativní barel kopie; podcesta = chyba
test('import jádra → relativní barel kopie; podcesta = chyba', () => {
  assert.equal(rewriteCoreImports("import { gate } from '@acme/core';\n", `${F}/legacy/index.ts`, cfg), "import { gate } from '../_core/index';\n");
  assert.throws(() => rewriteCoreImports("import { x } from '@acme/core/access';", `${F}/a.ts`, cfg));
  assert.equal(relSpecifier(`${F}/_core/index.ts`, `${F}/_core/config.ts`), './config');
  assert.equal(rewriteCoreImports('x', `${F}/a.ts`, resolveFrozen({ ...RAW, core: null })), 'x', 'no core = nothing to rewrite');
});

// parity: __dirname o úroveň hlouběji ukazuje na stejný soubor; jiný tvar = chyba
test('__dirname o úroveň hlouběji ukazuje na stejný soubor; jiný tvar = chyba', () => {
  const orig = 'backend/src/media/r.ts';
  assert.equal(extraDepth(orig, snapshotPath(orig, cfg)), 1);
  assert.equal(fixDirname("path.join(__dirname, '..', '..', 'assets', 'f.ttf')", 1, orig), "path.join(__dirname, '..', '..', '..', 'assets', 'f.ttf')");
  assert.throws(() => fixDirname('const d = __dirname + "/x";', 1, orig));
  assert.equal(fixDirname('bez', 1), 'bez');
});

// parity: barel: hodnoty a typy zvlášť, seřazeně
test('barel: hodnoty a typy zvlášť, seřazeně', () => {
  const text = barelSource({ [`${F}/_core/access/gate.ts`]: { values: ['requireEmail', 'gate'], types: [] }, [`${F}/_core/access/levels.ts`]: { values: [], types: ['Level'] } }, 'abcdef1234567890', cfg);
  assert.match(text, /export \{ gate, requireEmail \} from '\.\/access\/gate';/);
  assert.match(text, /export type \{ Level \} from '\.\/access\/levels';/);
  assert.ok(isTypeOnly('export type { AccessScope, Level };', 'Level'));
  assert.ok(isTypeOnly('export interface Level { a: 1 }', 'Level'));
  assert.ok(!isTypeOnly('export const gate = 1;', 'gate'));
});

function tree(spec) {
  const t = mkdtempSync(join(tmpdir(), 'frozen-syn-'));
  const w = (rel, text) => { mkdirSync(join(t, rel, '..'), { recursive: true }); writeFileSync(join(t, rel), text); };
  w('functions/package.json', '{"dependencies":{"@acme/core":"file:x"}}');
  w('packages/core/src/index.ts', "export * from './gate';\nexport * from './other';\n");
  w('packages/core/src/gate.ts', 'export const gate = 1;\n');
  w('packages/core/src/other.ts', 'export const other = 1;\n');
  w('backend/src/services/router.ts', 'export const r = 1;\n');
  w('backend/src/live.ts', "import { r } from './services/router';\nexport const live = r;\n");
  w('backend/src/legacy/index.ts', "import { gate } from '@acme/core';\nimport { r } from '../services/router';\nexport const a = gate + r;\n");
  w('backend/src/legacy/seed.ts', "import { a } from './index';\nexport const s = a;\n");
  for (const [k, v] of Object.entries(spec ?? {})) w(k, v);
  return t;
}

// parity: buildSnapshot: celá uzávěra vstupů, jádro po symbolech, živý kód se nekopíruje
test('buildSnapshot: celá uzávěra vstupů, jádro po symbolech, živý kód se nekopíruje', () => {
  const t = tree();
  try {
    const { files, sources } = buildSnapshot(t, 'f'.repeat(40), cfg);
    assert.deepEqual(Object.keys(files).sort(), [`${F}/_core/gate.ts`, `${F}/_core/index.ts`, `${F}/legacy/index.ts`, `${F}/legacy/seed.ts`, `${F}/services/router.ts`]);
    assert.match(files[`${F}/legacy/index.ts`], /from '\.\.\/_core\/index'/);
    assert.match(files[`${F}/legacy/index.ts`], /^\/\/ 🔒 FROZEN SNAPSHOT/);
    assert.ok(!files[`${F}/_core/other.ts`], 'only the symbols the copy imports');
    assert.equal(sources[`${F}/services/router.ts`], 'backend/src/services/router.ts');
    // an unresolvable import = an error, not a silent hole in the copy
    appendFileSync(join(t, 'backend/src/legacy/index.ts'), "import { x } from './missing';\n");
    assert.throws(() => buildSnapshot(t, 'f'.repeat(40), cfg), /cannot be resolved/);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test('buildSnapshot: a missing entry and an entry that leads into the copy are errors; a project without core copies the closure as it is', () => {
  const t = tree();
  try {
    assert.throws(() => buildSnapshot(t, 'f'.repeat(40), resolveFrozen({ ...RAW, entries: ['backend/src/nope.ts'] })), /does not exist/);
    const plain = resolveFrozen({ srcDir: RAW.srcDir, dir: F, manifest: RAW.manifest, entries: ['backend/src/services/router.ts'] });
    assert.deepEqual(Object.keys(buildSnapshot(t, 'a'.repeat(40), plain).files), [`${F}/services/router.ts`]);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

// parity: frozen jen v kopii projde / frozen sahá na sdílený llmRouter (WEB-103) / živá funkce importuje kopii
test('isolation: frozen only in the copy passes; frozen reaching a shared file and a live function importing the copy are errors', () => {
  const iso = (closures) => checkFrozenIsolation({ frozen: new Set(['fz']), closures: new Map(Object.entries(closures)), frozenDir: F });
  assert.deepEqual(iso({ fz: [`${F}/legacy/index.ts`, `${F}/services/router.ts`], live: ['backend/src/services/router.ts'] }), []);
  const bad = iso({ fz: [`${F}/legacy/index.ts`, 'backend/src/services/router.ts'] });
  assert.equal(bad.length, 1);
  assert.match(bad[0].msg, /reaches outside the locked copy/);
  assert.equal(iso({ fz: [`${F}/legacy/index.ts`, 'packages/core/src/constants.ts'] }).length, 1);
  assert.match(iso({ live: ['backend/src/pipeline/x.ts', `${F}/services/router.ts`] })[0].msg, /live function imports the locked frozen copy/);
});

// parity: kopie == manifest projde / ručně upravený soubor kopie / soubor kopie chybí / soubor navíc v kopii / kopie bez manifestu
test('integrity: copy == manifest passes; an edited, missing, extra file and a copy without a manifest are errors', () => {
  const man = { files: [{ path: `${F}/a.ts`, sha256: 'h1' }] };
  const run = (manifest, present) => checkSnapshotIntegrity({ manifest, present, cfg });
  assert.deepEqual(run(man, { [`${F}/a.ts`]: 'h1', [`${F}/README.md`]: 'x' }), []);
  assert.match(run(man, { [`${F}/a.ts`]: 'h2' })[0].msg, /differs from the manifest/);
  assert.match(run(man, {})[0].msg, /is missing/);
  assert.match(run(man, { [`${F}/a.ts`]: 'h1', [`${F}/b.ts`]: 'h3' })[0].msg, /not in the manifest/);
  assert.match(run(null, { [`${F}/a.ts`]: 'h1' })[0].msg, /manifest .* is missing/);
  assert.deepEqual(run(null, {}), []);
});

test('writeSnapshot -> presentFiles / readManifest agree with checkSnapshotIntegrity; a hand edit is caught; the README stays', () => {
  const t = tree();
  try {
    const snap = buildSnapshot(t, 'c'.repeat(40), cfg);
    mkdirSync(join(t, F), { recursive: true });
    writeFileSync(join(t, F, 'README.md'), 'runbook');
    writeSnapshot(t, snap, 'c'.repeat(40), cfg);
    assert.equal(readFileSync(join(t, F, 'README.md'), 'utf8'), 'runbook');
    assert.equal(readManifest(t, cfg).ref, 'c'.repeat(40));
    assert.deepEqual(checkSnapshotIntegrity({ manifest: readManifest(t, cfg), present: presentFiles(t, cfg), cfg }), []);
    assert.equal(manifestFor(snap, 'x', cfg).files[0].sha256, textHash(snap.files[manifestFor(snap, 'x', cfg).files[0].path]));
    appendFileSync(join(t, F, 'services/router.ts'), '// hand edit\n');
    assert.equal(checkSnapshotIntegrity({ manifest: readManifest(t, cfg), present: presentFiles(t, cfg), cfg }).length, 1);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test('CLI: no `frozen` setting = exit 2; --check without a copy passes; a bad --ref is refused; git / tar are injected (no process is started here)', async () => {
  const bare = { schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { deploy: 'firebase' }, adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', region: 'europe-west3' } }, files: {} };
  const dir = mkdtempSync(join(tmpdir(), 'frozen-cli-'));
  const write = (c) => writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(c));
  try {
    write(bare);
    let c = capture();
    assert.equal(await snapshotCli(['--config', join(dir, 'teamwain.config.json'), '--check'], c), 2);
    assert.match(c.text(), /frozen is not set/);
    write({ ...bare, adapterOptions: { 'deploy-firebase': { ...bare.adapterOptions['deploy-firebase'], frozen: RAW } } });
    c = capture();
    assert.equal(await snapshotCli(['--config', join(dir, 'teamwain.config.json'), '--check'], c), 0, c.text());
    assert.match(c.text(), /0 files == manifest/);
    c = capture();
    assert.equal(await snapshotCli(['--config', join(dir, 'teamwain.config.json'), '--ref', 'x; rm -rf /'], c), 2);
    const gitCalls = [];
    c = capture();
    const code = await snapshotCli(['--config', join(dir, 'teamwain.config.json'), '--ref', 'main'], { ...c, git: (args) => { gitCalls.push(args[0]); return args[0] === 'rev-parse' ? 'a'.repeat(40) : Buffer.alloc(0); }, tar: () => {} });
    assert.equal(code, 2, 'an empty tree has no entries -> an error, never a silent success');
    assert.deepEqual(gitCalls, ['rev-parse', 'archive'], 'git is only asked to read');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
