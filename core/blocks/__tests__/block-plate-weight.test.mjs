// T96i (#992): the sample for a block with finished code: `files/plate_weight.py` of the fixture block, tested by Python. A block in templates/blocks/ gets a file like this one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { blockFilesDir } from './block-dir.mjs';
import { findPython, runPython, unittestProblem } from './python-env.mjs';

const FILES = blockFilesDir('plate-weight');

test('plate_weight.py: its Python tests pass', (t) => {
  const found = findPython();
  if (found.why) return t.skip(found.why);
  assert.equal(unittestProblem(runPython(found, [join(import.meta.dirname, 'python', 'plate-weight.py')], [FILES])), null);
});
