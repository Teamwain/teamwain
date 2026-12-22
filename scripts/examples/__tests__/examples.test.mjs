import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseProjectConfig } from '../../../core/config/index.mjs';

const EXAMPLES = resolve(import.meta.dirname, '..', '..', '..', 'examples');

for (const name of readdirSync(EXAMPLES)) {
  test(`example ${name} passes validation`, () => {
    const raw = JSON.parse(readFileSync(resolve(EXAMPLES, name, 'teamwain.config.json'), 'utf8'));
    assert.equal(parseProjectConfig(raw).schemaVersion, 1);
  });
}
