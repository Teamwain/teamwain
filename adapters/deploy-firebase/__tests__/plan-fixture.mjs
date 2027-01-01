// Helpers of the plan CLI tests (T2g4b0): a sample project with firebase.json, stored fingerprints and a FAKE endpoint loader (no build process, no network).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadAndFingerprint } from '../lib/context.mjs';
import { FINGERPRINT_FORMAT, hashesOnly } from '../lib/fingerprint.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { CONFIG, REGISTRY, makeProject } from './fixture.mjs';
import { project } from './cli-fixture.mjs';

/** Declarations as the build would report them (the shape only has to match the registry: trigger kind). */
export const loadEndpointsFake = () => Object.fromEntries(REGISTRY.functions.map((f) => [f.name, { trigger: f.trigger, secrets: f.secrets ?? [], region: ['europe-west3'] }]));

export const CFG = { ...CONFIG,
  adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], codebaseRoots: ['backend'], codebaseNames: { backend: 'default' } } },
  files: { ...CONFIG.files, fingerprintsDir: 'deploy/fingerprints' } };
export const FIREBASE_JSON = { functions: [{ source: 'backend', codebase: 'default' }] };

/** The stored fingerprint of the CURRENT tree of `root` (every function unchanged). */
export function currentBaseline(root, over = {}) {
  const r = loadAndFingerprint({ ctx: { root, config: parseProjectConfig(CFG) }, loadEndpoints: loadEndpointsFake });
  return { codebase: 'default', format: FINGERPRINT_FORMAT, commit: 'abc1234', recordedAt: '2026-12-01T00:00:00Z', functions: hashesOnly(r.fingerprints), ...over };
}

/** A project whose stored fingerprints match its code; `over` adds / replaces files; `mutate(root)` may change the code afterwards. */
export function planProject({ over = {}, baseline = true, baselineOver = {}, mutate = null } = {}) {
  const p = project({ 'teamwain.config.json': CFG, 'firebase.json': FIREBASE_JSON, ...over });
  if (baseline) write(p.root, 'deploy/fingerprints/default.json', currentBaseline(p.root, baselineOver));
  if (mutate) mutate(p.root);
  return p;
}

export function write(root, rel, data) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`);
}
export { makeProject };
