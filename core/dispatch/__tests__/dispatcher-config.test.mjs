// New in the port (T2l5): the config of the loop - the watch state file location and `sign.notifyEnv` of the signing daemon (not in upstream: its paths were hard-wired).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_WATCH_FILE, watchFile } from '../ledger-path.mjs';
import { validateControl } from '../control-config.mjs';

describe('watchFile', () => {
  test('default and configured path under the project root; an outside path is refused', () => {
    const root = mkdtempSync(join(tmpdir(), 'watch-'));
    assert.ok(watchFile({}, root).endsWith(`/${DEFAULT_WATCH_FILE}`));
    assert.ok(watchFile({ files: { dispatchWatch: 'state/w.json' } }, root).endsWith('/state/w.json'));
    assert.throws(() => watchFile({ files: { dispatchWatch: '../w.json' } }, root), /outside the project root/);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('sign.notifyEnv', () => {
  const base = { sign: { notifyEnv: { token: 'NOTIFY_TOKEN', chat: 'NOTIFY_CHAT' } } };
  const check = (cfg) => validateControl({ ...cfg });
  test('valid names pass', () => assert.doesNotThrow(() => check(base)));
  test('lowercase / spaces / unknown keys / non-strings are refused', () => {
    for (const bad of [{ token: 'lower' }, { token: 'A B' }, { other: 'X' }, { token: 5 }, 'x', []]) assert.throws(() => check({ sign: { notifyEnv: bad } }), /sign\.notifyEnv/, JSON.stringify(bad));
  });
  test('absent or null is fine', () => { assert.doesNotThrow(() => check({ sign: {} })); assert.doesNotThrow(() => check({ sign: { notifyEnv: null } })); });
});
