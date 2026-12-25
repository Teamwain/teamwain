// T12a4 (#313): `ctx.dataRoot` = the trusted copy the project DATA is read from (endpoint scan in the gate); without it the data comes from `ctx.root`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readData } from '../lib/options.mjs';

const tree = (name) => {
  const dir = mkdtempSync(join(tmpdir(), 'data-root-'));
  mkdirSync(join(dir, 'deploy'));
  writeFileSync(join(dir, 'deploy', 'public-endpoints.json'), JSON.stringify({ endpoints: [{ name }] }));
  return dir;
};

test('readData takes the registry from ctx.dataRoot when set, from ctx.root otherwise', () => {
  const trusted = tree('trusted'); const pr = tree('pr');
  const config = { files: { publicEndpoints: 'deploy/public-endpoints.json' } };
  try {
    assert.equal(readData({ root: pr, config, dataRoot: trusted }, 'publicEndpoints').endpoints[0].name, 'trusted');
    assert.equal(readData({ root: pr, config }, 'publicEndpoints').endpoints[0].name, 'pr');
  } finally { rmSync(trusted, { recursive: true, force: true }); rmSync(pr, { recursive: true, force: true }); }
});
