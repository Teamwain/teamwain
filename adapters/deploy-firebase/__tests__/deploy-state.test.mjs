// POUCENI(#1256) - the state of manual batch steps is private (0700 / 0600), without symlinks and half-written files - node --test.
// Ported from <upstream> scripts/deploy/__tests__/deploy-state.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, statSync, readFileSync, writeFileSync, chmodSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readState, updateState } from '../lib/deploy-state.mjs';

const posix = process.platform !== 'win32';
const base = () => mkdtempSync(join(tmpdir(), 'teamwain-state-test-'));

test('nový adresář 0700, soubor 0600, čtení vrátí zapsané', { skip: !posix }, () => {
  const dir = join(base(), 'state');
  updateState('s1', { a: 1 }, { dir });
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, 's1.json')).mode & 0o777, 0o600);
  assert.equal(readState('s1', { dir }).state.a, 1);
});

test('adresář předem vytvořený jako symlink → výjimka a cíl beze změny', () => {
  const root = base();
  const target = join(root, 'target');
  mkdirSync(target);
  const dir = join(root, 'state');
  symlinkSync(target, dir);
  assert.throws(() => updateState('s1', { a: 1 }, { dir }), /symlink|plain directory/);
  assert.deepEqual(readdirSync(target), []);
});

test('vlastní adresář 0755 se srovná na 0700', { skip: !posix }, () => {
  const dir = join(base(), 'state');
  mkdirSync(dir, { mode: 0o755 });
  chmodSync(dir, 0o755);
  updateState('s1', { a: 1 }, { dir });
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test('soubor stavu jako symlink → readState i updateState vyhodí výjimku', () => {
  const root = base();
  const dir = join(root, 'state');
  mkdirSync(dir, { mode: 0o700 });
  const evil = join(root, 'evil.json');
  writeFileSync(evil, JSON.stringify({ updatedAt: Date.now(), verdict: { okNames: ['x'] } }));
  symlinkSync(evil, join(dir, 's1.json'));
  assert.throws(() => readState('s1', { dir }), /symlink/);
  assert.throws(() => updateState('s1', { a: 1 }, { dir }), /symlink/);
});

test('souběžné updateState téhož ID → platný JSON, žádné zbytky .tmp', async () => {
  const dir = join(base(), 'state');
  await Promise.all(Array.from({ length: 20 }, (_, i) => Promise.resolve().then(() => updateState('s1', { ['k' + i]: i }, { dir }))));
  assert.doesNotThrow(() => JSON.parse(readFileSync(join(dir, 's1.json'), 'utf8')));
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
  assert.ok(existsSync(join(dir, 's1.json')));
});

test('čtení: adresář jiného uživatele → výjimka (fail closed)', { skip: !posix }, () => {
  const dir = join(base(), 'state');
  updateState('s1', { a: 1 }, { dir });
  assert.throws(() => readState('s1', { dir, getuid: () => process.getuid() + 1 }), /belongs to another user/);
});

test('čtení: adresář 0755 → výjimka a práva se nesrovnají', { skip: !posix }, () => {
  const dir = join(base(), 'state');
  updateState('s1', { a: 1 }, { dir });
  chmodSync(dir, 0o755);
  assert.throws(() => readState('s1', { dir }), /not private/);
  assert.equal(statSync(dir).mode & 0o777, 0o755);
});

test('čtení: adresář jako symlink → výjimka', () => {
  const root = base();
  const target = join(root, 'target');
  mkdirSync(target, { mode: 0o700 });
  writeFileSync(join(target, 's1.json'), JSON.stringify({ updatedAt: Date.now(), verdict: { okNames: ['x'] } }));
  const dir = join(root, 'state');
  symlinkSync(target, dir);
  assert.throws(() => readState('s1', { dir }), /symlink|plain directory/);
});
