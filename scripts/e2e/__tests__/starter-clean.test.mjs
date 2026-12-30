// T6e: the starter data (templates/starter) carry no fact of any real project: the coupling inventory (the same patterns as the CI gate) finds nothing,
// and no personal name of the public-names test is in them. Zero is the only allowed count (there is no max file: a new hit is a failure).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../../coupling/coupling-check.mjs';
import { FORBIDDEN_NAMES } from '../../../core/__tests__/public-names.test.mjs';
import { STARTER_FILES } from '#core/init/starter.mjs';

const DIR = fileURLToPath(new URL('../../../templates/starter/', import.meta.url));

test('templates/starter has no coupling hit (identity, infra, Firebase / GCP, Telegram, names, data paths of a real project)', () => {
  assert.deepEqual(scan(DIR), []);
});

test('templates/starter has no personal name', () => {
  for (const f of readdirSync(DIR)) for (const w of FORBIDDEN_NAMES) assert.ok(!readFileSync(join(DIR, f), 'utf8').includes(w), `${f}: ${w}`);
});

test('the list of starter files and the directory agree (a new file needs an entry in STARTER_FILES)', () => {
  assert.deepEqual(readdirSync(DIR).sort(), STARTER_FILES.map((f) => f.template).sort());
});

test('no starter file holds a token or a key', () => {
  for (const f of readdirSync(DIR)) assert.ok(!/(ghp_|github_pat_|sk-ant-|AKIA|-----BEGIN)/.test(readFileSync(join(DIR, f), 'utf8')), f);
});
