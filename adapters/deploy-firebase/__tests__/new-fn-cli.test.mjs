// CLI parts of the new-function deploy (T2g4b3): the one-run list check (verifyRequest), the optional adapter function `newFunctions`, admin-notify messages, state dir.
// No network, no process. Ported from the upstream new-fn-list / admin-notify tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listHash, NF_CONTEXT, NF_CREATOR } from '#core/train/newfn-approval.mjs';
import { verifyRequest } from '../bin/new-fn-deploy.mjs';
import { adminParts, adminMessage } from '../bin/admin-notify.mjs';
import { newFunctionsAt, dataFilesOf } from '../lib/new-fn-names.mjs';
import { stateDirOf } from '../lib/state-dir.mjs';
import { makeProject, CONFIG } from './fixture.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SHA = 'e'.repeat(40);
const NAMES = ['fnA', 'fnB'];
const H = listHash(NAMES);
const ok = [{ context: NF_CONTEXT, state: 'success', description: `Schváleno klepnutím (2 funkcí) h=${H}`, creator: { login: NF_CREATOR } }];
const deps = (over = {}) => ({ namesAt: async () => NAMES, onMaster: async () => true, statusesAt: async () => ok, ...over });

test('verifyRequest: one name without a hash = the manual approval; a list needs the hash and the tap', async () => {
  assert.equal((await verifyRequest({ functions: 'fnA', ...deps() })).ok, true);
  assert.equal((await verifyRequest({ functions: 'fnA,fnB', ...deps() })).ok, false, 'a list without a hash');
  assert.equal((await verifyRequest({ functions: 'fnA,fnB', h: H, sha: SHA, ...deps() })).ok, true);
  assert.equal((await verifyRequest({ functions: 'fnA,fnC', h: H, sha: SHA, ...deps() })).ok, false);
  assert.equal((await verifyRequest({ functions: 'fnA,fnB', h: H, sha: SHA, ...deps({ statusesAt: async () => [] }) })).ok, false);
});

test('adminMessage: a failed guard, a missing permission, approval, success and a dry run each get their verdict', () => {
  const base = { GUARD_RESULT: 'success', DRY_RUN: 'false', FUNCTIONS: 'a', DEPLOY_RESULT: 'success', DEPLOYED: 'a', APPROVAL_RESULT: 'success' };
  assert.match(adminMessage({ ...base, GUARD_RESULT: 'failure' }), /^🔴.*kontrola vstupů selhala/);
  assert.match(adminMessage({ ...base, PREFLIGHT_RESULT: 'failure' }), /chybí oprávnění/);
  assert.match(adminMessage({ ...base, APPROVAL_RESULT: 'failure', RETRY_HINT: 'x' }), /^🟡/);
  assert.match(adminMessage(base), /^✅.*nasazeno a potvrzeno smoke/);
  assert.match(adminMessage({ ...base, DRY_RUN: 'true' }), /dry-run hotový/);
  assert.match(adminMessage({ ...base, DEPLOY_RESULT: 'failure' }), /deploy skončil chybou/);
  assert.match(adminParts({ ...base, RUN_URL: 'https://x/run/1' }).text, /https:\/\/x\/run\/1$/);
});

test('newFunctionsAt: candidates come from the files named in the config, read through the injected reader', async () => {
  const root = makeProject();
  const files = dataFilesOf(CONFIG);
  assert.deepEqual(Object.keys(files), ['registry', 'map', 'migrated']);
  assert.throws(() => dataFilesOf({ files: {} }), /not configured/);
  const read = async (p) => readFileSync(join(root, p), 'utf8');
  const r = await newFunctionsAt({ config: CONFIG, read });
  assert.deepEqual(r.candidates, [], 'all functions of the fixture are in the build-account list');
  assert.ok(Array.isArray(r.migrated) && r.migrated.length);
  await assert.rejects(newFunctionsAt({ config: CONFIG, read: async () => { throw new Error('missing'); } }), /missing/);
});

test('stateDirOf: the flag wins, otherwise a directory by the repository name', () => {
  assert.equal(stateDirOf(['--state-dir', '/x/y'], CONFIG), '/x/y');
  assert.match(stateDirOf([], CONFIG), /demo/);
});

// parity: #1084: verifyRequest — jedno jméno bez otisku = ruční cesta; seznam / otisk = přesně schválená žádost, jinak odmítnuto
