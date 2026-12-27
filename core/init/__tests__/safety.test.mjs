// T2i: writes stay below --dir (symlinks out are refused), the diff and the manifest helpers.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertNoSymlink, targetOf, writeSafe } from '../fs-safe.mjs';
import { lineDiff } from '../diff.mjs';
import { MANIFEST_FILE, manifestText, parseManifest, sha256 } from '../manifest.mjs';
import { fillWorkflow } from '../workflows.mjs';
import { cli, initIn, tmp, tree } from './helpers.mjs';

function canSymlink() { try { const d = tmp(); writeFileSync(join(d, 'a'), ''); symlinkSync(join(d, 'a'), join(d, 'b')); return true; } catch { return false; } }
const sym = canSymlink() ? {} : { skip: 'a symlink cannot be created' };

describe('safe paths', () => {
  test('absolute, `..`, empty and backslash paths are refused', () => {
    const root = tmp();
    for (const bad of ['/etc/x', '../x', 'a/../../x', 'a//b', '', './a', 'a\\b']) assert.throws(() => targetOf(root, bad), /unsafe path/, bad);
  });
  test('a symlinked directory pointing outside is refused by init; nothing is written outside', sym, () => {
    const dir = tmp(); const outside = tmp();
    symlinkSync(outside, join(dir, '.claude'));
    const r = initIn(dir);
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /symlink/);
    assert.deepEqual(tree(outside), []);
  });
  test('a tracked file replaced by a symlink is refused by sync (exit 2), with and without --check', sym, () => {
    const dir = tmp(); assert.equal(initIn(dir).code, 0);
    writeFileSync(join(dir, 'real.md'), 'x');
    assert.doesNotThrow(() => assertNoSymlink(dir, 'real.md'));
    const tracked = join(dir, '.claude/rules/brana-git.md');
    unlinkSync(tracked);
    symlinkSync(join(dir, 'real.md'), tracked);
    assert.equal(cli('sync', '--dir', dir).code, 2);
    assert.equal(cli('sync', '--dir', dir, '--check').code, 2);
  });
  test('writeSafe: a file is there whole or not at all; what a killed run left beside it never stops the next one, a link of that name does', sym, () => {
    const root = tmp(), names = () => readdirSync(join(root, 'a')).sort(), mode = (f) => statSync(join(root, f)).mode & 0o777;
    const strict = process.umask(0o077); try { writeSafe(root, 'a/shared.sh', 'x', { mode: 0o755 }); assert.equal(mode('a/shared.sh'), 0o755, 'as asked, whatever the computer is set to'); } finally { process.umask(strict); } unlinkSync(join(root, 'a/shared.sh'));
    writeSafe(root, 'a/run.sh', 'old', { mode: 0o755 }); assert.deepEqual([names(), mode('a/run.sh')], [['run.sh'], 0o755]);
    for (const left of ['', 'ne', 'something else']) { writeFileSync(join(root, 'a/run.sh.teamwain-part'), left); writeSafe(root, 'a/run.sh', `new ${left}`, { overwrite: true, mode: 0o755 }); assert.deepEqual([readFileSync(join(root, 'a/run.sh'), 'utf8'), names(), mode('a/run.sh')], [`new ${left}`, ['run.sh'], 0o755]); }
    const outside = join(tmp(), 'x'); writeFileSync(outside, 'mine'); symlinkSync(outside, join(root, 'a/run.sh.teamwain-part')); assert.throws(() => writeSafe(root, 'a/run.sh', 'evil', { overwrite: true }), /symlink/); assert.equal(readFileSync(outside, 'utf8'), 'mine');
  });
  test('writeSafe: a file we may write in a folder we may not is written as before', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'root may write everywhere' : false }, () => {
    const root = tmp(); writeSafe(root, 'a/b.txt', '1'); chmodSync(join(root, 'a'), 0o555);
    try { writeSafe(root, 'a/b.txt', '2', { overwrite: true }); assert.equal(readFileSync(join(root, 'a/b.txt'), 'utf8'), '2'); } finally { chmodSync(join(root, 'a'), 0o755); }
  });
  test('writeSafe: overwrite is off by default', () => {
    const root = tmp();
    writeSafe(root, 'a/b.txt', '1');
    assert.throws(() => writeSafe(root, 'a/b.txt', '2'), /EEXIST/);
    writeSafe(root, 'a/b.txt', '2', { overwrite: true });
    assert.ok(existsSync(join(root, 'a/b.txt')));
  });
});

describe('diff, manifest, filler', () => {
  test('lineDiff shows removed and added lines with context', () => {
    const d = lineDiff('a\nb\nc\nd\ne\nf\ng', 'a\nb\nc\nX\ne\nf\ng', 'f.md');
    assert.match(d, /^-d$/m);
    assert.match(d, /^\+X$/m);
    assert.match(d, /^ c$/m);
    assert.equal(lineDiff('same', 'same', 'f').split('\n').filter((l) => /^[-+][^-+]/.test(l)).length, 0);
  });
  test('manifest: round trip, stable order, bad input is an error', () => {
    const t = manifestText('v1', { 'b.md': sha256('b'), 'a.md': sha256('a') });
    assert.deepEqual(Object.keys(parseManifest(t).files), ['a.md', 'b.md']);
    assert.deepEqual(parseManifest(null).files, {});
    assert.throws(() => parseManifest('{'), new RegExp(MANIFEST_FILE.replace('.', '\\.')));
    assert.throws(() => parseManifest('{"schemaVersion":1,"files":{"a":{"sha256":"x"}}}'), /fingerprint/);
  });
  test('fillWorkflow: every problem at once, a single quote cannot end a quoted scalar, a line break is refused', () => {
    assert.throws(() => fillWorkflow("a: __X__\nb: __Y__", { __X__: undefined }), /__X__.*__Y__/);
    assert.equal(fillWorkflow("k: '__X__'", { __X__: "it's" }), "k: 'it''s'");
    assert.throws(() => fillWorkflow('k: __X__', { __X__: 'a\nb' }), /line break/);
  });
});
