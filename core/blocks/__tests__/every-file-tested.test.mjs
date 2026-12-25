// T96i (#992): every file in `files/` of a block is really loaded or run by `block-<id>.test.mjs` (how it is found out: block-dir.mjs).
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readBlocks } from '../blocks.mjs';
import { blockFilesDir, usesFile } from './block-dir.mjs';

const TEMPLATES = join(import.meta.dirname, '..', '..', '..', 'templates');
const FIXTURE = join(import.meta.dirname, 'fixtures', 'templates');
const ID = 'plate-weight';
const CODE = 'files/plate_weight.py';
const dir = mkdtempSync(join(tmpdir(), 't96i-'));
after(() => rmSync(dir, { recursive: true, force: true }));

describe('every file of a block has a test that uses it', () => {
  for (const b of [...readBlocks(TEMPLATES), ...readBlocks(FIXTURE)]) for (const f of b.files) {
    test(`${b.id}/${f.path}`, (t) => {
      const verdict = usesFile(b.id, f.path);
      if (verdict === 'skipped') return t.skip('NOT TESTED: the test of the block was skipped here');
      assert.equal(verdict, 'used', `core/blocks/__tests__/block-${b.id}.test.mjs passes even with an empty ${f.path}`);
    });
  }
});

describe('the check itself', () => {
  const verdict = (body, env) => {
    writeFileSync(join(dir, `block-${ID}.test.mjs`), `// tests plate_weight.py\nimport { test } from 'node:test';\nimport { readFileSync } from 'node:fs';\nimport { blockFilesDir } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'block-dir.mjs')).href)};\nconst dir = blockFilesDir('${ID}');\n${body}\n`);
    return usesFile(ID, CODE, { testDir: dir, env });
  };
  test('the name in a comment or a text is not enough', () => {
    assert.equal(verdict("test('plate_weight.py', () => {});"), 'unused');
    assert.equal(verdict("test('x', () => { `${dir}/plate_weight.py`; });"), 'unused');
  });
  test('a test that loads the file uses it', () => assert.equal(verdict("test('x', () => { if (!readFileSync(`${dir}/plate_weight.py`, 'utf8').includes('def ')) throw new Error('empty'); });"), 'used'));
  test('a skipped test proves nothing', () => assert.equal(verdict("test('x', { skip: 'no Python' }, () => {});"), 'skipped'));
  test('no test file at all', () => assert.equal(usesFile('no-such', CODE), 'unused'));
  test('only the named file is empty, and only in a copy', () => {
    const real = blockFilesDir(ID);
    assert.equal(real, join(FIXTURE, 'blocks', ID, 'files'));
    const copy = blockFilesDir(ID, { TEAMWAIN_BLOCKS_EMPTY_FILE: `${ID}/${CODE}` });
    assert.notEqual(copy, real);
    assert.equal(readFileSync(join(copy, 'plate_weight.py'), 'utf8'), '');
    assert.notEqual(readFileSync(join(real, 'plate_weight.py'), 'utf8'), '');
    assert.equal(blockFilesDir(ID, { TEAMWAIN_BLOCKS_EMPTY_FILE: 'other/files/a.py' }), real);
  });
});
