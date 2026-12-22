// Port of <upstream> scripts/release/__tests__/engines-check.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - DLUH-3B5 (#1113).
// Pure function, range shapes and the CLI over a temp project. The last two upstream tests (the PM repo's own package.json files) are replaced by tests of the generalised
// file list (T4d): arguments instead of the constant ENGINES_FILES, fail closed on symlinks and unreadable files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENGINES_FILES, checkEngines, loadPackages, main, parseVersion, satisfies } from '../engines-check.mjs';

const SCRIPT = fileURLToPath(new URL('../bin/engines-check.mjs', import.meta.url));

// parity: parseVersion: v-prefix, chybějící části = 0, nesmysl = null
test('parseVersion: v-prefix, missing parts = 0, nonsense = null', () => {
  assert.deepEqual(parseVersion('v22.23.4'), [22, 23, 4]);
  assert.deepEqual(parseVersion('22.22'), [22, 22, 0]);
  assert.deepEqual(parseVersion('22'), [22, 0, 0]);
  assert.equal(parseVersion('22.x'), null);
  assert.equal(parseVersion(''), null);
});

// parity: satisfies: >=X.Y[.Z] porovnává po složkách (ne jako řetězec)
test('satisfies: >=X.Y[.Z] compares by components (not as a string)', () => {
  assert.equal(satisfies('v22.22.0', '>=22.22').ok, true);
  assert.equal(satisfies('v22.21.9', '>=22.22').ok, false);
  assert.equal(satisfies('v22.100.0', '>=22.22').ok, true, '100 > 22 numerically');
  assert.equal(satisfies('v23.0.0', '>=22.22').ok, true);
  assert.equal(satisfies('v22.23.3', '>=22.23.4').ok, false);
  assert.equal(satisfies('v22.23.4', '>=22.23.4').ok, true);
  assert.equal(satisfies('v22.23.4', '>= 22.22').ok, true, 'a space after >= is tolerated');
});

// parity: satisfies: hlavní verze "22" = jen 22.x
test('satisfies: the major "22" = only 22.x', () => {
  assert.equal(satisfies('v22.1.0', '22').ok, true);
  assert.equal(satisfies('v23.0.0', '22').ok, false);
  assert.equal(satisfies('v20.19.0', '22').ok, false);
});

// parity: satisfies: jiný tvar = chyba „neznámý tvar“ (bez semver se nic nehádá)
test('satisfies: any other shape = an "unknown shape" error (without semver nothing is guessed)', () => {
  for (const r of ['^22.22.0', '~22', '22.x', '>=22 <24', '>22', '22 || 24', '', undefined]) {
    const res = satisfies('v22.23.4', r);
    assert.equal(res.ok, false, String(r));
    assert.match(res.reason, /neznámý tvar/, String(r));
  }
  assert.match(satisfies('nesmysl', '>=22').reason, /neplatná verze/);
});

// parity: checkEngines: chybějící soubor i chybějící engines.node jsou chyba, ne tiché nic
test('checkEngines: a missing file and a missing engines.node are errors, not silent nothing', () => {
  const rows = checkEngines('v22.23.4', [
    { file: 'a/package.json', json: { engines: { node: '>=22.22' } } },
    { file: 'b/package.json', json: {} },
    { file: 'c/package.json', json: null },
  ]);
  assert.deepEqual(rows.map((r) => r.ok), [true, false, false]);
  assert.match(rows[1].reason, /chybí engines\.node/);
  assert.match(rows[2].reason, /soubor chybí/);
});

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'engines-'));
  for (const [f, v] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), typeof v === 'string' ? v : JSON.stringify(v)); }
  return dir;
}

test('loadPackages: default = package.json; unsafe path, symlink, invalid JSON and a non-object are ERROR rows (never skipped)', () => {
  const dir = project({ 'package.json': { engines: { node: '>=22' } }, 'bad/package.json': '{ nope', 'arr/package.json': '[]', 'real.json': { engines: { node: '22' } } });
  try {
    symlinkSync(join(dir, 'real.json'), join(dir, 'link.json'));
    assert.deepEqual(DEFAULT_ENGINES_FILES, ['package.json']);
    assert.equal(loadPackages(dir)[0].json.engines.node, '>=22');
    const rows = checkEngines('v22.23.4', loadPackages(dir, ['../x/package.json', '/etc/passwd', 'link.json', 'bad/package.json', 'arr/package.json', 'missing/package.json']));
    assert.ok(rows.every((r) => r.ok === false), JSON.stringify(rows));
    assert.deepEqual(rows.map((r) => r.reason.split(' ')[0]), ['nebezpečná', 'nebezpečná', 'symlink', 'soubor', 'package.json', 'soubor']);
    // the error text never echoes the content of the file (the JSON.parse message may quote it)
    assert.ok(!JSON.stringify(rows).includes('nope'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('main: injected version and root; exit 0 / 1 / 2', () => {
  const dir = project({ 'package.json': { engines: { node: '>=22.22' } }, 'site/package.json': { engines: { node: '>=22.22' } } });
  const out = []; const errs = [];
  const io = { log: (l) => out.push(l), err: (l) => errs.push(l), root: dir };
  try {
    assert.equal(main(['package.json', 'site/package.json'], { ...io, version: 'v22.22.0' }), 0);
    assert.match(out.at(-1), /✅ engines \(Node\): v22\.22\.0 splňuje engines\.node v 2 package\.json/);
    assert.equal(main(['package.json', 'site/package.json'], { ...io, version: 'v22.21.0' }), 1);
    assert.match(errs.at(-1), /nesplňuje 2 z 2/);
    assert.equal(main(['--bogus'], { ...io, version: 'v22.22.0' }), 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI: the current Node against a temp project - exit 0 with the ✅ line; a project without package.json fails closed (exit 1)', () => {
  const dir = project({ 'package.json': { engines: { node: '>=18' } } });
  const empty = mkdtempSync(join(tmpdir(), 'engines-empty-'));
  try {
    const r = spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /✅ engines \(Node\)/);
    const e = spawnSync(process.execPath, [SCRIPT, `--root=${empty}`], { encoding: 'utf8' });
    assert.equal(e.status, 1, e.stdout + e.stderr);
    assert.match(e.stdout, /soubor chybí/);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(empty, { recursive: true, force: true }); }
});
