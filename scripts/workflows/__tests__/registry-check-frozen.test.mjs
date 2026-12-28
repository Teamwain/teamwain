// T4g (#171): registry-check wired with the frozen-copy isolation (WEB-103) and the strict runtime-SA inventory. node --test, no network, synthetic project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRegistry } from '#adapters/deploy-firebase/lib/registry-format.mjs';
import { CONFIG, REGISTRY, makeProject } from '#adapters/deploy-firebase/__tests__/fixture.mjs';
import { FROZEN_OFF, main as registryCheck } from '../registry-check.mjs';

const FROZEN = { dir: 'backend/src/frozen', manifest: 'deploy/frozen-snapshot.json', entries: ['backend/src/fnFrozen.ts'], srcDir: 'backend/src' };
const withFrozen = { ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], frozen: FROZEN } } };
const GOOD = { ...REGISTRY, functions: REGISTRY.functions.map((f) => ({ ...f, codebase: 'backend' })) };
const run = async (root, args = []) => {
  const out = []; const err = [];
  const code = await registryCheck(args, { out: (t) => out.push(String(t)), err: (t) => err.push(String(t)), warn: (t) => err.push(String(t)), env: { TEAMWAIN_PROJECT_ROOT: root }, cwd: root });
  return { code, text: [...out, ...err].join('\n') };
};

test('without the frozen setting the check says so and never reports a frozen finding', async () => {
  const r = await run(makeProject({ 'deploy/registry.json': formatRegistry(GOOD) }));
  assert.equal(r.code, 0, r.text);
  assert.ok(r.text.includes(FROZEN_OFF));
  assert.doesNotMatch(r.text, /not ported yet/);
});

test('with the frozen setting: a frozen function that reaches outside the locked copy fails (exit 1) and names the function', async () => {
  const r = await run(makeProject({ 'teamwain.config.json': withFrozen, 'deploy/registry.json': formatRegistry(GOOD) }));
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /\[frozen\].*fnFrozen|fnFrozen.*\[frozen\]/s);
  assert.match(r.text, /reaches outside the locked copy backend\/src\/frozen\//);
});

test('with the frozen setting: a live function that imports the locked copy fails', async () => {
  const r = await run(makeProject({
    'teamwain.config.json': withFrozen, 'deploy/registry.json': formatRegistry(GOOD),
    'backend/src/frozen/x.ts': 'export const x = 1;\n',
    'backend/src/fnCallable.ts': "import { WEB_SA } from './sa';\nimport { x } from './frozen/x';\nexport const fnCallable = () => WEB_SA + x;\n",
  }));
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /a live function imports the locked frozen copy/);
});

test('the runtime-SA inventory is strict: a function whose code names no runtime account of the map fails', async () => {
  const r = await run(makeProject({ 'deploy/registry.json': formatRegistry(GOOD), 'backend/src/fnCallable.ts': 'export const fnCallable = () => 1;\n' }));
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /fnCallable/);
});
