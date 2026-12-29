// The locked copy of the frozen functions checked over the code of the project (WEB-103 upstream, T4g #171). One place for the CI gate (scripts/workflows/registry-check.mjs) and, since T94q (#1008), the deploy plan
// (context.mjs): a deploy must stop too when a frozen function reaches outside its copy. The pure rules are in frozen.mjs.
import { relative, sep } from 'node:path';
import { checkFrozenIsolation, checkSnapshotIntegrity, presentFiles, readManifest } from './frozen.mjs';
import { indexCore, transitiveFiles } from './graph.mjs';

const posix = (p) => p.split(sep).join('/');

/** What the closure of each function reaches (the files of the `code` fingerprint: the exporting file transitively + the `index.ts` core), relative to the root. */
export function functionClosures(root, scans) {
  const closures = new Map();
  for (const s of scans) {
    const core = indexCore(s.src, s.forward).files;
    for (const [name, file] of s.exports) closures.set(name, [...new Set([...transitiveFiles(file, s.forward), ...core])].map((f) => posix(relative(root, f))));
  }
  return closures;
}

/** WEB-103: isolation of the frozen functions + the integrity of the copy; `[]` when the project has no snapshot. */
export function frozenErrors({ root, cfg, scans, reg }) {
  if (!cfg) return [];
  const frozen = new Set(reg.functions.filter((f) => f.class === 'frozen').map((f) => f.name));
  return [
    ...checkFrozenIsolation({ frozen, closures: functionClosures(root, scans), frozenDir: cfg.dir }),
    ...checkSnapshotIntegrity({ manifest: readManifest(root, cfg), present: presentFiles(root, cfg), cfg }),
  ];
}

/** For the deploy plan: a project that locks no function is left as it was. */
export const frozenPlanErrors = (o) => (o.reg.functions?.some((f) => f.class === 'frozen') ? frozenErrors(o) : []);
