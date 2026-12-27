// Parity port of <upstream> scripts/lib/__tests__/localChecks.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// plus new tests of the project-data checks file (missing/corrupt file, cwd outside the root, no shell).
// The assertions on the real PM list (FAST_CHECKS) run on the PM example in scripts/examples/__tests__/local-checks-example.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { scriptFiles } from '../lib/check-full-cache.mjs';
import { checksOf, isSafeRelPath, loadChecksFile, prePushChecks, resolveCwd, validateChecksFile } from '../checks-file.mjs';
import { isNodeTestCheck, missingNodeModules, runCheck } from '../run.mjs';
import { isSelectedByAreas, loadAreasConfig, parseAreasArg, stampPolicy } from '../select.mjs';
import { FIXTURE_PROJECT, copyProject } from '#core/fixtures/project.mjs';

const base = (checks, extra = {}) => ({ schemaVersion: 1, checks, ...extra });
const ok = { name: 'a', kind: 'fast', argv: ['node', '-e', '0'] };

test('FULL_ONLY obsahuje jen existující kontroly (přejmenování nezmizí potichu)', () => {
  assert.doesNotThrow(() => prePushChecks(loadChecksFile(FIXTURE_PROJECT)));
  // fullOnly is a flag on the check itself, so a stale name cannot exist; a flag on a non-fast check or an unknown key is an error
  assert.throws(() => validateChecksFile(base([{ ...ok, kind: 'sibling', fullOnly: true }])), /fullOnly.*fast/);
  assert.throws(() => validateChecksFile(base([{ ...ok, fullOnlyy: true }])), /fullOnlyy: unknown field/);
});

test('missingNodeModules: pojmenuje codebase bez node_modules, jinak null', () => {
  const root = mkdtempSync(join(tmpdir(), 'lc-nm-'));
  try {
    mkdirSync(join(root, 'admin', 'node_modules'), { recursive: true });
    assert.equal(missingNodeModules('npm', ['--prefix', 'admin', 'run', 'typecheck'], root), null);
    assert.equal(missingNodeModules('npm', ['--prefix', 'functions', 'test'], root), 'functions');
    assert.equal(missingNodeModules('node', ['packages/mail/node_modules/typescript/bin/tsc', '-p', 'x'], root), 'packages/mail');
    assert.equal(missingNodeModules('node', ['scripts/docs-checks/caps.js', '--repo=web'], root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ── P4 BRANA-RYCHLE: --areas, stamp and --list ──────────────────────────────────────────────────────────────────
const LOCAL = fileURLToPath(new URL('../bin/local-checks.mjs', import.meta.url));
const lc = (args, root = FIXTURE_PROJECT) => {
  const env = { ...process.env, TEAMWAIN_PROJECT_ROOT: root };
  delete env.GITHUB_ACTIONS;
  const r = spawnSync(process.execPath, [LOCAL, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const KNOWN = ['functions', 'rules', 'docs', 'scripts'];

test('parseAreasArg: bez přepínače nebo all = všechny; seznam; chyby nejsou tiché „všechno“', () => {
  assert.deepEqual(parseAreasArg(['--full'], KNOWN), { present: false, areas: null });
  assert.deepEqual(parseAreasArg(['--areas=all'], KNOWN), { present: true, areas: null });
  assert.deepEqual(parseAreasArg(['--areas=docs,scripts,docs'], KNOWN), { present: true, areas: ['docs', 'scripts'] });
  assert.deepEqual(parseAreasArg(['--areas=docs, all'], KNOWN), { present: true, areas: null });
  assert.throws(() => parseAreasArg(['--areas'], KNOWN), /vyžaduje hodnotu/);
  assert.throws(() => parseAreasArg(['--areas='], KNOWN), /vyžaduje hodnotu/);
  assert.throws(() => parseAreasArg(['--areas=,'], KNOWN), /vyžaduje hodnotu/);
  assert.throws(() => parseAreasArg(['--areas=docs,neexistuje'], KNOWN), /neexistuje/);
});

test('isSelectedByAreas: * = každá oblast, kontrola bez záznamu běží vždy, null = vše', () => {
  const map = { a: ['functions'], b: ['*'], c: ['docs', 'scripts'], d: [] };
  assert.equal(isSelectedByAreas('a', null, map), true);
  assert.equal(isSelectedByAreas('a', ['docs'], map), false);
  assert.equal(isSelectedByAreas('a', ['functions', 'docs'], map), true);
  assert.equal(isSelectedByAreas('b', ['docs'], map), true);
  assert.equal(isSelectedByAreas('c', ['scripts'], map), true);
  assert.equal(isSelectedByAreas('neznámá', ['docs'], map), true, 'bez záznamu = fail closed = běží');
  assert.equal(isSelectedByAreas('d', ['docs'], map), true, 'prázdný záznam = běží');
  assert.equal(isSelectedByAreas('a', ['docs'], undefined), true);
});

test('stampPolicy: razítko a cache JEN při běhu všech kontrol; výběr oblastí nikdy', () => {
  assert.deepEqual(stampPolicy({ full: true }), { mode: 'full', useCache: true });
  assert.deepEqual(stampPolicy({ full: true, areas: null }), { mode: 'full', useCache: true }, '--areas=all = plný běh');
  assert.deepEqual(stampPolicy({ full: true, docsOnly: true }), { mode: 'docs', useCache: true }, '--docs-only beze změny');
  assert.deepEqual(stampPolicy({ full: true, areas: ['docs'] }), { mode: null, useCache: false });
  assert.deepEqual(stampPolicy({ full: true, areas: ['functions', 'rules', 'docs', 'scripts'] }), { mode: null, useCache: false }, 'i výběr „všech“ jmenovitě není plný běh');
  assert.deepEqual(stampPolicy({ full: false }), { mode: null, useCache: false });
  assert.deepEqual(stampPolicy({ full: false, areas: ['docs'] }), { mode: null, useCache: false });
});

test('--list bez --areas je beze změny (žádné sloupce navíc); s --areas ukáže oblasti a výběr', () => {
  const plain = lc(['--full', '--list']);
  assert.equal(plain.code, 0);
  const lines = plain.out.trim().split('\n');
  assert.ok(lines.length >= 5);
  assert.ok(lines.every((l) => l.split('\t').length === 2), 'každý řádek je „druh<TAB>jméno“');
  const withAreas = lc(['--full', '--list', '--areas=docs']);
  assert.equal(withAreas.code, 0);
  const rows = withAreas.out.trim().split('\n').map((l) => l.split('\t'));
  assert.equal(rows.length, lines.length);
  assert.ok(rows.every((r) => r.length === 4 && ['selected', 'skipped'].includes(r[3])));
  assert.deepEqual(rows.map((r) => r.slice(0, 2).join('\t')), lines, 'stejná jména ve stejném pořadí');
  const byName = Object.fromEntries(rows.map((r) => [r[1], r[3]]));
  assert.equal(byName['frontmatter'], 'selected');
  assert.equal(byName['jest'], 'skipped');
  assert.equal(byName['lint'], 'skipped');
  const all = lc(['--full', '--list', '--areas=all']).out.trim().split('\n').map((l) => l.split('\t'));
  assert.ok(all.every((r) => r[3] === 'selected'));
});

test('--areas: neznámá oblast, chybějící hodnota a kombinace s --docs-only končí exit 2 (a nespustí nic)', () => {
  for (const args of [['--full', '--areas=neexistuje'], ['--full', '--areas'], ['--full', '--areas=functions', '--docs-only'], ['--full', '--docs-only', '--areas=all']]) {
    const r = lc(args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.err, /❌/);
    assert.ok(!/── Rychlé kontroly ──/.test(r.out), 'nic se nespustilo');
  }
});

test('loadAreasConfig: oblasti a mapa z deploy/gate-risk.json', () => {
  const c = loadAreasConfig(FIXTURE_PROJECT);
  assert.ok(c.names.includes('functions') && c.names.includes('docs'));
  assert.ok(Object.keys(c.checks).length >= 9);
});

test('cache brány: modul, který local-checks.mjs importuje kvůli --parallel, je v otisku skriptů (jinak by cache přijala zastaralé razítko)', () => {
  const files = scriptFiles('/r', ['teamwain.config.json', 'deploy/local-checks.json']).map((f) => f.replaceAll('\\', '/'));
  assert.ok(files.some((f) => f.endsWith('core/checks/lib/parallel-groups.mjs')), files.join(', '));
  assert.ok(files.some((f) => f.endsWith('core/checks/main.mjs')) && files.includes('/r/deploy/local-checks.json'));
  assert.ok(files.every((f) => !f.includes('__tests__')));
});

// ── new: the checks list is project data (files.localChecks) ─────────────────────────────────────────────────────
test('chybějící local-checks.json = chyba (exit 2), nikdy „žádné kontroly“', () => {
  const dir = copyProject();
  try {
    rmSync(join(dir, 'deploy', 'local-checks.json'));
    assert.throws(() => loadChecksFile(dir), /not found/);
    const r = lc([], dir);
    assert.equal(r.code, 2);
    assert.match(r.err, /❌/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('poškozený local-checks.json = chyba: špatný JSON, špatný tvar, prázdný seznam, duplicitní jméno, neznámý placeholder', () => {
  const dir = copyProject();
  try {
    const f = join(dir, 'deploy', 'local-checks.json');
    writeFileSync(f, '{ not json');
    assert.throws(() => loadChecksFile(dir), /not valid JSON/);
    assert.equal(lc([], dir).code, 2);
    for (const [bad, re] of [
      [base([]), /non-empty array/],
      [{ schemaVersion: 2, checks: [ok] }, /schemaVersion/],
      [base([ok, ok]), /duplicate/],
      [base([{ ...ok, argv: [] }]), /argv/],
      [base([{ ...ok, argv: 'node -e 0' }]), /argv/],
      [base([{ ...ok, argv: ['node', '{APP}/x.js'] }]), /placeholder \{APP\}/],
      [base([{ ...ok, kind: 'slow' }]), /kind/],
      [base([ok, { ...ok, name: 'b', kind: 'functions-tests' }, { ...ok, name: 'c' }]), /ordered by kind/],
      [base([{ ...ok, env: { GIT_DIR: 'x' } }]), /not GIT_/],
      [base([{ ...ok, argv: ['/bin/sh', '-c', 'x'] }]), /argv\[0\]/],
      [base([{ ...ok, secGate: true, prerequisite: true }]), /mutually exclusive/],
    ]) assert.throws(() => validateChecksFile(bad), re, JSON.stringify(bad).slice(0, 80));
    writeFileSync(f, JSON.stringify(base([{ ...ok, extra: 1 }])));
    assert.equal(lc([], dir).code, 2, 'unknown field is fail closed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cwd mimo kořen projektu = chyba (.., absolutní cesta, symlink ven)', async () => {
  for (const bad of ['..', '../x', '/etc', 'a/../..', './a', 'a//b', 'a\\b', 'C:/x', '']) {
    assert.equal(isSafeRelPath(bad), false, bad);
    assert.throws(() => validateChecksFile(base([{ ...ok, cwd: bad }])), /cwd/, bad);
  }
  const dir = mkdtempSync(join(tmpdir(), 'lc-cwd-'));
  const outside = mkdtempSync(join(tmpdir(), 'lc-out-'));
  try {
    mkdirSync(join(dir, 'sub'));
    symlinkSync(outside, join(dir, 'link'));
    assert.equal(resolveCwd(dir, 'sub'), join(dir, 'sub'));
    assert.equal(resolveCwd(dir, undefined), dir);
    assert.throws(() => resolveCwd(dir, 'link'), /outside the project root/);
    const r = await runCheck(dir, { name: 'x', kind: 'fast', argv: ['node', '-e', 'process.exit(0)'], cwd: 'link' });
    assert.equal(r.code, 1);
    assert.match(r.out, /outside the project root/);
    const good = await runCheck(dir, { name: 'x', kind: 'fast', argv: ['node', '-e', 'console.log(process.cwd())'], cwd: 'sub' });
    assert.equal(good.code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('kontrola se nespustí přes shell: metaznaky v argumentu jsou doslovné', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-sh-'));
  try {
    const nasty = '$(touch pwned); `touch pwned2` && touch pwned3 | cat > pwned4 ; *';
    const r = await runCheck(dir, { name: 'x', kind: 'fast', argv: ['node', '-e', 'process.stdout.write(process.argv[1])', nasty] });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out, nasty, 'argument dorazil beze změny');
    const { readdirSync } = await import('node:fs');
    assert.deepEqual(readdirSync(dir), [], 'žádný soubor nevznikl');
    // a non-node command is not run by a shell either: metacharacters are not interpreted
    const e = await runCheck(dir, { name: 'y', kind: 'fast', argv: ['echo', '$HOME && touch pwned'] });
    assert.equal(e.out.trim(), '$HOME && touch pwned');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('soubor kontrol je chráněná cesta projektu a výchozí cesta je deploy/local-checks.json', async () => {
  const { loadProjectConfig, protectedProjectPaths } = await import('#core/config/index.mjs');
  assert.equal(loadProjectConfig(FIXTURE_PROJECT).files.localChecks, 'deploy/local-checks.json');
  assert.ok(protectedProjectPaths(FIXTURE_PROJECT).includes('deploy/local-checks.json'));
});

