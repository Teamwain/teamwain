// Ported from <upstream> scripts/deploy/__tests__/child-env.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { childEnv } from '../lib/child-env.mjs';
import { loadEndpoints } from '../host/endpoints-loader.mjs';

test('childEnv drops tokens and GIT_*, keeps allowlist, does not mutate input', () => {
  const env = {
    GH_TOKEN: 'a', GITHUB_TOKEN: 'b', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'c', GOOGLE_APPLICATION_CREDENTIALS: 'd',
    CLOUDSDK_AUTH_ACCESS_TOKEN: 'e', GIT_DIR: 'f', PATH: '/bin', HOME: '/h', NODE_OPTIONS: '--x', Path: 'C:\\w',
  };
  const copy = { ...env };
  const out = childEnv(env);
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS', 'CLOUDSDK_AUTH_ACCESS_TOKEN', 'GIT_DIR']) assert.equal(k in out, false, k);
  for (const k of ['PATH', 'HOME', 'NODE_OPTIONS', 'Path']) assert.equal(out[k], env[k], k);
  assert.deepEqual(env, copy);
  assert.equal(childEnv({}, { extra: { X: '1' } }).X, '1');
});

test('loadEndpoints child process does not see GH_TOKEN', () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-endpoints-'));
  mkdirSync(join(dir, 'lib'));
  const marker = join(dir, 'marker.txt');
  writeFileSync(join(dir, 'lib', 'index.js'),
    `require('fs').writeFileSync(${JSON.stringify(marker)}, String('GH_TOKEN' in process.env));\n` +
    `const f = () => 1; f.__endpoint = { platform: 'gcfv2', id: 'x' }; exports.x = f;\n`);
  const prev = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'x';
  try {
    const out = loadEndpoints(dir, { requireFresh: false });
    assert.ok(out.x);
    assert.equal(readFileSync(marker, 'utf8'), 'false');
  } finally {
    if (prev === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = prev;
  }
});

test('loadEndpoints child process sees an empty HOME without ADC and the temp HOME is removed afterwards', { skip: process.platform === 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-endpoints-home-'));
  const fakeHome = join(root, 'home');
  const adc = join('.config', 'gcloud', 'application_default_credentials.json');
  mkdirSync(join(fakeHome, '.config', 'gcloud'), { recursive: true });
  writeFileSync(join(fakeHome, adc), '{}');
  const dir = join(root, 'tree');
  mkdirSync(join(dir, 'lib'), { recursive: true });
  const marker = join(root, 'marker.json');
  writeFileSync(join(dir, 'lib', 'index.js'),
    `const os = require('os'), path = require('path');\n` +
    `require('fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ adc: require('fs').existsSync(path.join(os.homedir(), ${JSON.stringify(adc)})), home: process.env.HOME }));\n` +
    `const f = () => 1; f.__endpoint = { platform: 'gcfv2', id: 'x' }; exports.x = f;\n`);
  const prev = process.env.HOME;
  process.env.HOME = fakeHome;
  try {
    assert.ok(existsSync(join(homedir(), adc)), 'precondition: the fake HOME has the ADC file');
    assert.ok(loadEndpoints(dir, { requireFresh: false }).x);
    const seen = JSON.parse(readFileSync(marker, 'utf8'));
    assert.equal(seen.adc, false);
    assert.notEqual(seen.home, fakeHome);
    assert.equal(existsSync(seen.home), false, 'temporary HOME is gone after loadEndpoints');
  } finally {
    if (prev === undefined) delete process.env.HOME; else process.env.HOME = prev;
    rmSync(root, { recursive: true, force: true });
  }
});
