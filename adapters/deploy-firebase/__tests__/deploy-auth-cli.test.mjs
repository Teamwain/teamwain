// CLI deploy-auth (T2g4b0): `classify` and `probe` in-process (no process spawn, no network, no ADC). The token comes from the caller's environment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../bin/deploy-auth.mjs';
import { capture } from './cli-fixture.mjs';

const KROK9 = '\nError: Failed to authenticate, have you run firebase login?\n';
const AFTER_START = "\n=== Deploying to 'acme-demo'...\n\ni  deploying functions\nError: Failed to authenticate, have you run firebase login?\n";
const KROK36 = "=== Deploying to 'acme-demo'...\nError: Error generating the service identity for pubsub.googleapis.com\n";
const TOUCHED = `${KROK36}i  functions: updating Node.js 22 (2nd Gen) function fnA(europe-west3)...\n`;
const sleeps = [];
const sleep = async (ms) => { sleeps.push(ms); };
async function run(args, deps = {}) { const c = capture(); const code = await main(args, { sleep, stdout: c.stdout, stderr: c.stderr, ...deps }); return { code, ...c }; }

test('CLI classify: exit 0 jen pro selhání přihlášení před nasazením; chybějící soubor = 1; bez argumentu = 2', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-auth-'));
  const f = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
  assert.equal((await run(['classify', f('a.log', KROK9)])).code, 0);
  assert.equal((await run(['classify', f('b.log', AFTER_START)])).code, 1);
  assert.equal((await run(['classify', f('c.log', KROK36)])).code, 0);
  assert.equal((await run(['classify', f('d.log', TOUCHED)])).code, 1);
  assert.equal((await run(['classify', join(dir, 'neni.log')])).code, 1);
  assert.equal((await run(['classify'])).code, 2);
  assert.equal((await run(['nesmysl'])).code, 2);
  assert.equal((await run([])).code, 2);
  assert.equal((await run(['probe', '--attempts', '9'])).code, 2);
});

test('probe: a token in the caller environment = exit 0, one attempt, no wait; the token is never printed', async () => {
  sleeps.length = 0;
  const r = await run(['probe', '--label', 'Step 3/16'], { env: { GCP_ACCESS_TOKEN: 'secret-token-0123456789' } });
  assert.equal(r.code, 0);
  assert.match(r.out.join('\n'), /Login OK \(Step 3\/16\): attempt 1\/3/);
  assert.ok(!r.text().includes('secret-token-0123456789'));
  assert.deepEqual(sleeps, []);
});

test('probe: no token = every attempt fails, the pauses are taken, exit 1 with the ::error:: line (nothing is deployed)', async () => {
  sleeps.length = 0;
  const r = await run(['probe', '--attempts', '3', '--pause', '7'], { env: {} });
  assert.equal(r.code, 1);
  assert.equal(r.out.filter((l) => l.startsWith('Login failed')).length, 3);
  assert.match(r.out.join('\n'), /GCP_ACCESS_TOKEN is empty or not set/);
  assert.match(r.out.join('\n'), /::error::Login to GCP failed even after 3 attempts - the step is NOT started/);
  assert.deepEqual(sleeps, [7000, 7000]);
});

test('probe: --token-env names another variable; a bad name, attempts, pause = exit 2 before anything runs', async () => {
  assert.equal((await run(['probe', '--token-env', 'MY_TOKEN'], { env: { MY_TOKEN: 'abc' } })).code, 0);
  assert.equal((await run(['probe', '--token-env', 'MY_TOKEN'], { env: { GCP_ACCESS_TOKEN: 'abc' } })).code, 1, 'the default variable is NOT used when another is named');
  for (const bad of [['--token-env', 'bad name'], ['--token-env', 'lower'], ['--attempts', '0'], ['--attempts', 'x'], ['--pause', '-1'], ['--pause', '999']]) {
    assert.equal((await run(['probe', ...bad], { env: { GCP_ACCESS_TOKEN: 'abc' } })).code, 2, bad.join(' '));
  }
});
