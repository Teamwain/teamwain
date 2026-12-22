// Shared by the batch commands (T2c2c): the manifest comes through job outputs; every consumer validates its shape first (fail closed).
// Note (review PR #72): upstream has no signature of the manifest between prepare → decide → finish; a port-only HMAC was removed again
// (rule 6 — no new behaviour in teamwain). The weakness is recorded for PM in docs/rozhodnuti/T2c2c-davky.md.
import { validateManifest } from '#core/train/batch-manifest.mjs';
import { parseJson } from './common.mjs';

/** Manifest from `env.MANIFEST` with a valid shape. @returns { ok: true, manifest } | { ok: false, reason } */
export function readManifest(env) {
  const manifest = parseJson(env.MANIFEST, null);
  const v = validateManifest(manifest);
  return v.ok ? { ok: true, manifest } : { ok: false, reason: v.problems.join('; ') };
}
