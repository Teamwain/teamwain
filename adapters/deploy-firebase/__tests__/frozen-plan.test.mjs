// T94q (#1008): the deploy plan stops when the locked copy of the frozen functions is broken. Before, only the CI gate looked at it. node --test, no network, synthetic project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textHash } from '../lib/frozen.mjs';
import { frozenPlanErrors } from '../lib/frozen-check.mjs';
import { loadAndFingerprint } from '../lib/context.mjs';
import { CONFIG, REGISTRY, makeProject } from './fixture.mjs';

const FROZEN = { dir: 'backend/src/frozen', manifest: 'deploy/frozen-snapshot.json', entries: ['backend/src/fnFrozen.ts'], srcDir: 'backend/src' };
const COPY = 'export const fnFrozen = () => 2;\n';
const functions = REGISTRY.functions.map((f) => ({ ...f, codebase: 'backend' }));
const configOf = (frozen) => ({ ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], ...(frozen ? { frozen } : {}) } } });
/** Three functions, each exported by a file of its own; the frozen one from the locked copy. */
const GOOD = {
  'firebase.json': { functions: [{ source: 'backend', codebase: 'backend' }] }, 'deploy/registry.json': { ...REGISTRY, functions },
  'backend/package-lock.json': '{}', 'backend/tsconfig.json': '{}',
  'backend/src/index.ts': "export { fnPublic } from './fnPublic';\nexport { fnCallable } from './fnCallable';\nexport { fnFrozen } from './frozen/fnFrozen';\n",
  'backend/src/frozen/fnFrozen.ts': COPY, 'deploy/frozen-snapshot.json': { files: [{ path: 'backend/src/frozen/fnFrozen.ts', sha256: textHash(COPY) }] },
};
const loadEndpoints = () => Object.fromEntries(functions.map((f) => [f.name, { trigger: f.trigger, secrets: f.secrets }]));
const plan = (over = {}, frozen = FROZEN) => loadAndFingerprint({ ctx: { root: makeProject({ ...GOOD, ...over }), config: configOf(frozen) }, loadEndpoints }).regErrors.map((e) => `${e.fn}: ${e.msg}`).join('\n');
const LEAK = { 'backend/src/frozen/fnFrozen.ts': "import { u } from '../util';\nexport const fnFrozen = () => u;\n" };

test('a copy in order lets the plan go on', () => assert.equal(plan(), ''));

test('a frozen function that reaches outside the copy, a live one that reaches in, an edited and a missing copy stop the plan', () => {
  assert.match(plan(LEAK), /fnFrozen: a frozen function reaches outside the locked copy/);
  assert.match(plan({ 'backend/src/fnCallable.ts': "import { fnFrozen } from './frozen/fnFrozen';\nexport const fnCallable = () => fnFrozen();\n" }), /fnCallable: a live function imports the locked frozen copy/);
  assert.match(plan({ 'backend/src/frozen/fnFrozen.ts': COPY.replace('2', '3') }), /differs from the manifest/);
  assert.match(plan({ 'backend/src/index.ts': GOOD['backend/src/index.ts'].replace('./frozen/', './') }), /reaches outside the locked copy/);
});

test('without the setting, or with no locked function, the plan is as it was', () => {
  assert.equal(plan(LEAK, null), '');
  assert.deepEqual(frozenPlanErrors({ root: '/nowhere', cfg: FROZEN, scans: null, reg: { functions: functions.map((f) => ({ ...f, class: 'normal' })) } }), []);
});
