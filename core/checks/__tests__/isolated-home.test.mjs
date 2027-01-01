// DLUH-154 (#1275): isolated HOME helper. Synthetic files in mkdtemp only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIsolatedHome, withoutCredentialPaths, isolatedEnv } from '../lib/isolated-home.mjs';

const posix = process.platform !== 'win32';

test('createIsolatedHome: win32 → null', () => {
  assert.equal(createIsolatedHome({ platform: 'win32' }), null);
});

test('createIsolatedHome: empty 0700 dir, env inside it, two runs differ, cleanup removes', { skip: !posix }, () => {
  const a = createIsolatedHome();
  const b = createIsolatedHome();
  try {
    assert.notEqual(a.dir, b.dir);
    assert.equal(statSync(a.dir).mode & 0o777, 0o700);
    for (const k of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'npm_config_userconfig', 'NPM_CONFIG_USERCONFIG']) {
      assert.ok(a.env[k].startsWith(a.dir), k);
    }
    assert.equal(existsSync(a.env.npm_config_userconfig), false);
  } finally { a.cleanup(); b.cleanup(); }
  assert.equal(existsSync(a.dir), false);
});

test('createIsolatedHome: copy duplicates a file (no link), missing source is skipped', { skip: !posix }, () => {
  const from = mkdtempSync(join(tmpdir(), 'teamwain-from-'));
  const rel = join('.cache', 'tool', 'data.txt');
  mkdirSync(join(from, '.cache', 'tool'), { recursive: true });
  writeFileSync(join(from, rel), 'orig');
  const h = createIsolatedHome({ from, copy: [rel, 'nope/missing'] });
  try {
    const copied = join(h.dir, rel);
    assert.equal(readFileSync(copied, 'utf8'), 'orig');
    assert.equal(lstatSync(copied).isSymbolicLink(), false);
    writeFileSync(copied, 'changed');
    assert.equal(readFileSync(join(from, rel), 'utf8'), 'orig');
    assert.equal(existsSync(join(h.dir, 'nope')), false);
  } finally { h.cleanup(); rmSync(from, { recursive: true, force: true }); }
});

test('createIsolatedHome: copy never follows a symlink into the original HOME', { skip: !posix }, () => {
  const from = mkdtempSync(join(tmpdir(), 'teamwain-from-'));
  const secret = join(from, 'secret.txt');
  writeFileSync(secret, 'secret');
  mkdirSync(join(from, 'dir'));
  symlinkSync(secret, join(from, 'dir', 'link'));
  const h = createIsolatedHome({ from, copy: ['dir'] });
  try {
    // verbatimSymlinks keeps the link as a link (not a hardlink/copy of the target); it must not be a regular file sharing content
    const st = lstatSync(join(h.dir, 'dir', 'link'));
    assert.equal(st.isSymbolicLink(), true);
  } finally { h.cleanup(); rmSync(from, { recursive: true, force: true }); }
});

test('withoutCredentialPaths: credential variables gone, others stay, input unchanged', () => {
  const input = {
    GOOGLE_APPLICATION_CREDENTIALS: 'x', CLOUDSDK_AUTH_ACCESS_TOKEN: 'x', GH_CONFIG_DIR: 'x', SSH_AUTH_SOCK: 'x',
    'npm_config_//registry.npmjs.org/:_authToken': 'x', NPM_CONFIG__PASSWORD: 'x', PATH: '/usr/bin', NODE_OPTIONS: '--a', CI: '1',
  };
  const snap = JSON.stringify(input);
  const out = withoutCredentialPaths(input);
  assert.deepEqual(Object.keys(out).sort(), ['CI', 'NODE_OPTIONS', 'PATH']);
  assert.equal(JSON.stringify(input), snap);
});

test('isolatedEnv: home env wins over inherited values', () => {
  const home = { env: { HOME: '/h' } };
  assert.equal(isolatedEnv({ HOME: '/real', PATH: '/p', GNUPGHOME: 'g' }, home).HOME, '/h');
  assert.equal('GNUPGHOME' in isolatedEnv({ GNUPGHOME: 'g' }, home), false);
});
