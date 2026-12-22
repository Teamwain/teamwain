// Ported from <upstream> scripts/deploy/__tests__/ref-build.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { copyNodeModules, treeCodeEnv } from '../lib/ref-build.mjs';

const win = process.platform === 'win32';

function allEntries(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    out.push(p);
    if (e.isDirectory()) out.push(...allEntries(p));
  }
  return out;
}

test('copyNodeModules: copy without links into source, writes do not touch source', { skip: win }, () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-refbuild-'));
  try {
    const src = join(root, 'src-nm');
    mkdirSync(join(src, 'pkg', 'bin'), { recursive: true });
    mkdirSync(join(src, '.bin'));
    writeFileSync(join(src, 'pkg', 'bin', 'cli.js'), 'original');
    symlinkSync(join('..', 'pkg', 'bin', 'cli.js'), join(src, '.bin', 'cli')); // relative link as npm writes it
    const dest = join(root, 'dest-nm');
    const res = copyNodeModules(src, dest);
    assert.ok(res.bytes >= 'original'.length && res.ms >= 0);
    const realDest = realpathSync(dest);
    for (const p of allEntries(dest)) {
      const rel = relative(realDest, realpathSync(p));
      assert.ok(rel !== '..' && !rel.startsWith(`..${sep}`), `${p} leads outside the copy`);
    }
    assert.equal(lstatSync(join(dest, 'pkg', 'bin', 'cli.js')).isSymbolicLink(), false);
    writeFileSync(join(dest, 'pkg', 'bin', 'cli.js'), 'changed');
    assert.equal(readFileSync(join(src, 'pkg', 'bin', 'cli.js'), 'utf8'), 'original');
    assert.equal(readFileSync(join(src, '.bin', 'cli'), 'utf8'), 'original');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('copyNodeModules: missing source fails closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-refbuild-'));
  try { assert.throws(() => copyNodeModules(join(root, 'nope'), join(root, 'dest')), /is missing/); }
  finally { rmSync(root, { recursive: true, force: true }); }
});

test('treeCodeEnv: no credentials, HOME and XDG inside a new dir, cleanup removes it', { skip: win }, () => {
  const env = { GH_TOKEN: 'a', GOOGLE_APPLICATION_CREDENTIALS: '/x', PATH: '/bin', HOME: '/real/h', XDG_CONFIG_HOME: '/real/h/.config' };
  const { env: out, cleanup } = treeCodeEnv(env);
  try {
    assert.equal('GH_TOKEN' in out, false);
    assert.equal('GOOGLE_APPLICATION_CREDENTIALS' in out, false);
    assert.equal(out.PATH, '/bin');
    assert.notEqual(out.HOME, '/real/h');
    assert.ok(out.XDG_CONFIG_HOME.startsWith(out.HOME), 'XDG_CONFIG_HOME inside HOME');
    assert.ok(existsSync(out.HOME));
  } finally { cleanup(); }
  assert.equal(existsSync(out.HOME), false, 'cleanup removes the temporary HOME');
});

test('treeCodeEnv: win32 keeps childEnv and cleanup is a no-op', () => {
  const { env, cleanup } = treeCodeEnv({ GH_TOKEN: 'a', HOME: '/h' }, { platform: 'win32' });
  assert.deepEqual(env, { HOME: '/h' });
  cleanup();
});
