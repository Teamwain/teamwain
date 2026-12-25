// T24a (#565, review round 3): a release script started through a symlink or from a path with a space / diacritics really runs; a silent exit 0 would let the `&&` chain push.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDirectRun } from '../direct-run.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const run = (file, args = []) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', timeout: 60000 });
const inTmp = (fn) => { const d = mkdtempSync(join(tmpdir(), 'direct-run-')); try { fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const unpinned = (d) => {
  const dir = join(d, 'snapshot');
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  writeFileSync(join(dir, '.github/workflows/a.yml'), 'jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/x.yml@v0\n');
  return ['--tag', 'v0.4.0', '--dir', dir];
};
const assertRed = (r) => { assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /1 self references are not pinned/); };

test('verify-pin on an unpinned folder is red: directly, through a symlinked folder, through a symlinked file', () => inTmp((d) => {
  const args = unpinned(d);
  symlinkSync(ROOT, join(d, 'Tová složka'));
  symlinkSync(join(ROOT, 'scripts/release/verify-pin.mjs'), join(d, 'vp.mjs'));
  for (const f of [join(ROOT, 'scripts/release/verify-pin.mjs'), join(d, 'Tová složka/scripts/release/verify-pin.mjs'), join(d, 'vp.mjs')]) assertRed(run(f, args));
}));

test('verify-pin on an unpinned folder is red from a real folder with a space, diacritics and URL characters', () => inTmp((d) => {
  const copy = join(d, 'Tová složka #1 %20');
  for (const p of ['package.json', 'teamwain.config.json', 'scripts/release', 'core', 'locales']) cpSync(join(ROOT, p), join(copy, p), { recursive: true, filter: (s) => !s.includes('__tests__') });
  symlinkSync(join(ROOT, 'node_modules'), join(copy, 'node_modules'));
  assertRed(run(join(copy, 'scripts/release/verify-pin.mjs'), unpinned(d)));
}));

test('the other release scripts run through a symlink too (bad input = not 0, never silence)', () => inTmp((d) => {
  symlinkSync(ROOT, join(d, 'Tová'));
  for (const [name, args] of [['publish-public', []], ['check-pages', []], ['tag', ['--version', 'nope']]]) {
    const r = run(join(d, `Tová/scripts/release/${name}.mjs`), args);
    assert.notEqual(r.status, 0, name);
    assert.ok(r.stdout + r.stderr, `${name} said nothing`);
  }
}));

// #835: `npx github:teamwain/teamwain …` starts the CLI through node_modules/.bin/teamwain; it used to print nothing and end with 0.
test('the CLI started through a link (as npx does) runs: help for a bad command, a real answer for a good one', () => inTmp((d) => {
  symlinkSync(join(ROOT, 'bin/teamwain.mjs'), join(d, 'teamwain'));
  const bad = run(join(d, 'teamwain'), ['bogus']);
  assert.equal(bad.status, 2, bad.stderr);
  assert.match(bad.stdout, /teamwain migrate/);
  const good = run(join(d, 'teamwain'), ['migrate', '--dir', d]);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /files to rename: 0/);
}));

test('isDirectRun: an imported file, a missing argv[1] and a word that is no file are not a direct run', () => {
  const url = pathToFileURL(import.meta.filename).href;
  assert.equal(isDirectRun(url, import.meta.filename), true);
  assert.equal(isDirectRun(url, join(ROOT, 'package.json')), false);
  assert.equal(isDirectRun(url, ''), false);
  assert.equal(isDirectRun(url, 'no-such-file'), false);
});
