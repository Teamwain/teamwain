// T73d (#839): the redaction runs in a browser too: no Node module, and its mirror of the token shapes equals the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PATTERNS as SOURCE } from '#core/security/secrets.mjs';
import { PATTERNS } from '../patterns.mjs';

test('the mirror of the token shapes equals core/security/secrets.mjs', () => {
  assert.deepEqual(PATTERNS.map((p) => [p.type, String(p.re)]), SOURCE.map((p) => [p.type, String(p.re)]));
});

test('core/redact imports nothing but its own files', () => {
  const dir = join(import.meta.dirname, '..');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mjs'))) {
    const source = readFileSync(join(dir, file), 'utf8');
    assert.ok(!/from '(?!\.\/)|\bimport\(|\bBuffer\.|\bprocess\./.test(source), file);
  }
});
