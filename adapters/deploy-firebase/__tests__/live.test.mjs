// compareLive (pure comparison of the registry with the LIVE configuration) - node --test, no network: the live data are an input.
// Ported from <upstream> scripts/deploy/__tests__/mk1a-live.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md);
// only the compareLive / FIREBASE_RESERVED_ENV part - reading the live state from GCP, unbinding, backups and schedulers are T2e3c.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareLive, FIREBASE_RESERVED_ENV } from '../lib/live.mjs';

const PROJ = 'demo-project';
const COMPUTE = '111111111111-compute@developer.gserviceaccount.com';
const ADMIN = `fn-admin@${PROJ}.iam.gserviceaccount.com`;
const BUILD = `fn-build@${PROJ}.iam.gserviceaccount.com`;
const RUNTIME = {
  computeSa: COMPUTE,
  accounts: { 'fn-admin': { email: ADMIN } },
  functions: { platform_humanApi: { current: 'fn-admin', target: 'fn-admin' }, mediaGenerateVideo: { current: 'fn-admin', target: 'fn-admin' } },
};
const REG = { functions: [
  { name: 'mediaGenerateVideo', class: 'normal', secrets: [] },
  { name: 'pipelineExecutePlan', class: 'normal', secrets: [] },
  { name: 'agentHealthCheck', class: 'frozen', secrets: [] },
  { name: 'platform_humanApi', class: 'normal', secrets: ['GATEWAY_SECRET'] },
] };
const BUILD_FNS = new Set(['platform_humanApi']);

test('compareLive: ŽIVĚ NAVÍC, ODVÁZAT, env navíc, build a SA ve shodě = bez rozdílu', () => {
  const live = new Map([
    ['mediaGenerateVideo', { state: 'ACTIVE', serviceAccount: ADMIN, buildServiceAccount: COMPUTE, secrets: [{ key: 'FAL_KEY', version: '2' }], envKeys: ['FIREBASE_CONFIG', 'LEGACY_X'] }],
    ['platform_humanApi', { state: 'ACTIVE', serviceAccount: ADMIN, buildServiceAccount: BUILD, secrets: [{ key: 'GATEWAY_SECRET', version: '5' }], envKeys: [] }],
  ]);
  const r = compareLive({ registry: REG, live, runtimeSa: RUNTIME, buildAccount: 'fn-build', buildFns: BUILD_FNS, projectId: PROJ });
  assert.ok(r.lines.includes('mediaGenerateVideo: LIVE EXTRA: FAL_KEY v2'));
  assert.ok(r.lines.includes('mediaGenerateVideo: ENV EXTRA: LEGACY_X (name only)'));
  assert.ok(!r.lines.some((l) => l.includes('FIREBASE_CONFIG')), 'a key reserved by Firebase is not reported');
  assert.deepEqual(r.unbind, [{ name: 'mediaGenerateVideo', keys: ['FAL_KEY'] }]);
  assert.ok(!r.lines.some((l) => l.startsWith('platform_humanApi')), 'a matching function reports nothing');
  assert.deepEqual(r.pins, [{ key: 'FAL_KEY', fn: 'mediaGenerateVideo', version: '2' }, { key: 'GATEWAY_SECRET', fn: 'platform_humanApi', version: '5' }]);
  assert.equal(r.diffs, r.lines.length);
});

test('compareLive: ŽIVĚ CHYBÍ, špatný runtime účet a build účet', () => {
  const live = new Map([['platform_humanApi', { state: 'ACTIVE', serviceAccount: 'cizi@x.iam.gserviceaccount.com', buildServiceAccount: COMPUTE, secrets: [], envKeys: [] }]]);
  const r = compareLive({ registry: REG, live, runtimeSa: RUNTIME, buildAccount: 'fn-build', buildFns: BUILD_FNS, projectId: PROJ });
  assert.ok(r.lines.includes('platform_humanApi: LIVE MISSING: GATEWAY_SECRET'));
  assert.ok(r.lines.some((l) => l.startsWith('platform_humanApi: LIVE SA cizi@')));
  assert.ok(r.lines.some((l) => l.startsWith('platform_humanApi: LIVE BUILD')));
  assert.deepEqual(r.unbind, [], 'nothing to unbind, the registry binds the key');
});

test('compareLive: funkce jen v produkci se tu nehlásí (řeší plan)', () => {
  const live = new Map([['neznama', { state: 'ACTIVE', serviceAccount: '', buildServiceAccount: '', secrets: [{ key: 'X', version: '1' }], envKeys: [] }]]);
  const r = compareLive({ registry: REG, live, runtimeSa: RUNTIME });
  assert.equal(r.diffs, 0);
});

test('FIREBASE_RESERVED_ENV obsahuje jen klíče, které nastavuje Firebase', () => {
  assert.ok(FIREBASE_RESERVED_ENV.has('FUNCTION_TARGET'));
  assert.ok(!FIREBASE_RESERVED_ENV.has('FAL_KEY'));
});

// New (T2e3b): project specifics come from the call, not from constants.
test('compareLive: účet zadaný jen jménem se rozbalí přes projectId; reservedEnv projektu není ztráta', () => {
  const live = new Map([['platform_humanApi', { state: 'ACTIVE', serviceAccount: ADMIN, buildServiceAccount: BUILD, secrets: [{ key: 'GATEWAY_SECRET', version: '1' }], envKeys: ['PROJECT_MARKER', 'LEGACY_X'] }]]);
  const args = { registry: REG, live, runtimeSa: { ...RUNTIME, accounts: {} }, buildAccount: 'fn-build', buildFns: BUILD_FNS };
  const withProject = compareLive({ ...args, projectId: PROJ, reservedEnv: ['PROJECT_MARKER'] });
  assert.deepEqual(withProject.lines, ['platform_humanApi: ENV EXTRA: LEGACY_X (name only)']);
  const wrongProject = compareLive({ ...args, projectId: 'other-project' });
  assert.ok(wrongProject.lines.some((l) => l.includes('LIVE BUILD')), 'a build account of another project does not match');
  assert.ok(!FIREBASE_RESERVED_ENV.has('PM_CONFIG_SOURCE'), 'no project-specific marker in the shared set');
});
