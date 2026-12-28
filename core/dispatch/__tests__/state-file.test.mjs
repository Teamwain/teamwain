// T2l3 (new in the port): the small JSON state files of the Dispatcher (metrics file) — O_NOFOLLOW, atomic write, the path from the config. No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from '../state-file.mjs';
import { DEFAULT_METRICS_FILE, metricsFile } from '../ledger-path.mjs';

const dir = mkdtempSync(join(tmpdir(), 'state-file-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

describe('readJsonSafe / writeJsonAtomic', () => {
  test('round trip; the directory is created; no tmp file is left behind', () => {
    const f = join(dir, 'a', 'b', 'm.json');
    writeJsonAtomic(f, { x: 1 });
    assert.deepEqual(readJsonSafe(f), { x: 1 });
    assert.equal(existsSync(`${f}.tmp`), false);
    writeJsonAtomic(f, { x: 2 });
    assert.deepEqual(readJsonSafe(f), { x: 2 });
  });
  test('missing file or damaged JSON = null (the caller recomputes), not an exception', () => {
    assert.equal(readJsonSafe(join(dir, 'none.json')), null);
    const f = join(dir, 'bad.json');
    writeFileSync(f, '{"x":');
    assert.equal(readJsonSafe(f), null);
  });
  test('a symlink planted at the path is an error, never followed (read and write)', () => {
    const secret = join(dir, 'secret.json');
    writeFileSync(secret, '{"s":1}');
    const link = join(dir, 'link.json');
    symlinkSync(secret, link);
    assert.throws(() => readJsonSafe(link), /ELOOP|symbolic|EMLINK/i);
    symlinkSync(secret, join(dir, 'w.json.tmp'));
    assert.throws(() => writeJsonAtomic(join(dir, 'w.json'), { s: 2 }), /ELOOP|symbolic|EMLINK/i);
    assert.equal(readFileSync(secret, 'utf8'), '{"s":1}', 'the target of the link is untouched');
  });
});

describe('metricsFile (files.dispatchMetrics)', () => {
  const root = mkdtempSync(join(tmpdir(), 'state-root-'));
  process.on('exit', () => rmSync(root, { recursive: true, force: true }));
  test('default and an own relative path inside the root', () => {
    assert.ok(metricsFile({}, root).endsWith(`/${DEFAULT_METRICS_FILE}`));
    assert.ok(metricsFile({ files: { dispatchMetrics: 'state/m.json' } }, root).endsWith('/state/m.json'));
  });
  test('outside the root / absolute / empty / a symlinked state dir = error (fail closed)', () => {
    for (const p of ['../m.json', 'a/../../m', '/etc/m.json', '', '.', 5]) assert.throws(() => metricsFile({ files: { dispatchMetrics: p } }, root), /dispatchMetrics points outside the project root/, String(p));
    mkdirSync(join(dir, 'elsewhere'), { recursive: true });
    symlinkSync(join(dir, 'elsewhere'), join(root, 'link'));
    assert.throws(() => metricsFile({ files: { dispatchMetrics: 'link/m.json' } }, root), /dispatchMetrics resolves outside the project root \(symlink\)/);
    assert.throws(() => metricsFile({}, ''), /root is required/);
  });
});
