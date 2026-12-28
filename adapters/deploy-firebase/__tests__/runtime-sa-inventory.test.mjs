// Ported from <upstream> scripts/deploy/runtime-sa-inventory.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - tests of the port (SPEED-3 upstream; the upstream test of the inventory lives inside runtime-sa.test.mjs).
// node --test, no network: a synthetic project (fixture.mjs); the inventory is READ-ONLY over the source.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { loadCodebases } from '../index.mjs';
import { CAPABILITIES, WIDE, inventory, markdown, stripComments } from '../lib/runtime-sa-inventory.mjs';
import { checkRuntimeSa } from '../lib/runtime-sa.mjs';
import { main } from '../bin/runtime-sa-inventory.mjs';
import { CONFIG, PROJECT_ID, REGISTRY, makeProject } from './fixture.mjs';
import { capture, project } from './cli-fixture.mjs';

const ctxOf = (root) => ({ root, config: CONFIG });
// the fixture codebase root is `backend`, so the registry records name that codebase (as in the registry-check CLI test)
const REG = { ...REGISTRY, functions: REGISTRY.functions.map((f) => ({ ...f, codebase: 'backend' })) };
const invOf = (root, markers = ['backend/src/sa.ts']) => inventory({ root, scans: loadCodebases(ctxOf(root)), reg: REG, markers });

test('capabilities: each pattern fires on its call and not on a comment; the wide set is the one of runtime-sa.mjs', () => {
  const hit = (cap, text) => CAPABILITIES[cap].re.test(stripComments(text));
  assert.ok(hit('storage', "const b = getStorage().bucket('x');"));
  assert.ok(hit('signBlob', 'file.getSignedUrl({})'));
  assert.ok(hit('authAdmin', 'await admin.auth().createUser({})'));
  assert.ok(hit('authAdmin', 'await getAuth().verifyIdToken(t, true)'), 'revocation check reads users');
  assert.ok(!hit('authAdmin', 'await getAuth().verifyIdToken(t)'), 'a plain verify does not');
  assert.ok(hit('pubsubPublish', "fetch('https://pubsub.googleapis.com/v1/projects/p/topics/t:publish')"));
  assert.ok(!hit('storage', "// getStorage() is used elsewhere\nconst x = 1;"));
  assert.ok(!hit('remoteConfig', '/* getRemoteConfig() */ const x = 1;'));
  assert.deepEqual([...WIDE].sort(), ['authAdmin', 'remoteConfig', 'secretManagerApi']);
  assert.ok(!('appProject' in CAPABILITIES), 'the product-only hint is not ported');
});

test('inventory over the synthetic project: closure files, secrets from the registry, markers + entryMarkers of the account constant, unknown = no exporting file', () => {
  const root = makeProject();
  const inv = invOf(root);
  assert.deepEqual(Object.keys(inv).sort(), REG.functions.map((f) => f.name).sort());
  assert.deepEqual(inv.fnPublic.secrets, REG.functions.find((f) => f.name === 'fnPublic').secrets ?? []);
  assert.ok(inv.fnPublic.markers.includes('backend/src/sa.ts'), 'the constant file is in the closure');
  assert.ok(inv.fnPublic.entryMarkers.includes('backend/src/sa.ts'), 'the defining file imports it directly');
  assert.ok(!inv.fnFrozen.markers.includes('backend/src/sa.ts'));
  assert.equal(inv.fnFrozen.unknown, false);
  const ghost = inventory({ root, scans: loadCodebases(ctxOf(root)), reg: { functions: [{ name: 'fnGhost', codebase: 'backend', class: 'normal' }] }, markers: [] });
  assert.equal(ghost.fnGhost.unknown, true);
});

test('a capability in the closure shows up with its file; checkRuntimeSa then demands a matching `needs` (the inventory feeds the check)', () => {
  const root = makeProject({ 'backend/src/util.ts': "export const u = 1;\nconst b = getStorage().bucket('x');\n" });
  const inv = invOf(root);
  assert.ok(inv.fnPublic.caps.includes('storage'));
  assert.deepEqual(inv.fnPublic.capFiles.storage, ['backend/src/util.ts']);
  assert.ok(!inv.fnCallable.caps.includes('storage'), 'fnCallable does not import util.ts');
  const map = JSON.parse(readFileSync(join(root, 'deploy/service-accounts.json'), 'utf8'));
  const errors = checkRuntimeSa({ map, registry: REG, projectId: PROJECT_ID, accountPrefix: 'acme-fn-', inventory: inv, constText: {} });
  assert.ok(errors.some((e) => e.fn === 'fnPublic' && /capability 'storage'/.test(e.msg)), JSON.stringify(errors));
});

test('markdown: one row per codebase/module group with the capability counts', () => {
  const md = markdown({ a: { codebase: 'backend', module: 'm', caps: ['storage'], unknown: false }, b: { codebase: 'backend', module: 'm', caps: ['authAdmin', 'storage'], unknown: false }, c: { codebase: 'edge', module: 'x', caps: [], unknown: true } });
  assert.match(md, /\| backend\/m \| 2 \| storage 2, authAdmin 1 \| 1 \| 0 \|/);
  assert.match(md, /\| edge\/x \| 1 \| - \| 0 \| 1 \|/);
});

test('CLI: table, --json, --fn, --map; a missing registry setting is exit 2; nothing is written', async () => {
  const p = project();
  const run = async (args) => { const c = capture(); const code = await main(['--config', p.config, ...args], c); return { code, text: c.text() }; };
  assert.equal((await run([])).code, 0);
  assert.match((await run([])).text, /\| group \| functions/);
  assert.deepEqual(Object.keys(JSON.parse((await run(['--json'])).text)).sort(), REGISTRY.functions.map((f) => f.name).sort());
  assert.equal(JSON.parse((await run(['--fn', 'fnPublic'])).text).module, 'core');
  assert.equal((await run(['--fn', 'nope'])).text, 'null');
  const map = await run(['--map']);
  assert.equal(map.code, 0, map.text);
  assert.match(map.text, /functions \(critical/);
  const none = project({ 'teamwain.config.json': { ...CONFIG, files: { ...CONFIG.files, functionsRegistry: undefined } } });
  const c = capture();
  assert.equal(await main(['--config', none.config], c), 2);
});
