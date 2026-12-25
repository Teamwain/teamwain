// Ported from <upstream> scripts/deploy/lib/secrets-scope.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Which secrets the secrets check requires - PURE (the list of existing secrets is an input, no GCP call here).
//
// Lesson upstream: a check over the WHOLE registry stopped the deploy of every function whenever a secret of a function the automated
// deployer does not deploy anyway was missing. With `server: true` only functions the deployer may deploy count (same rule as the
// step builder: serverDeployBlocker). Without it (the owner's check before a manual batch) all functions count.
import { serverDeployBlocker } from './server-blocker.mjs';

/**
 * @param {{ functions: Array<{ name: string, secrets?: string[] }> }} registry
 * @param {{ server: boolean, map?: object, buildMigrated?: Set<string>|null }} opts  `server: false` = all functions
 * @returns {{ bound: Map<string, string[]>, skipped: Array<{ name: string, reason: string }>, skippedOnly: Set<string> }}
 *   `bound` = key -> checked functions binding it; `skippedOnly` = keys bound ONLY by skipped functions
 */
export function boundSecrets(registry, { server, map = null, buildMigrated = null }) {
  const bound = new Map();
  const skipped = [];
  const skippedKeys = new Set();
  for (const f of registry.functions) {
    // Without the map or the build-account list nothing is skipped (fail closed: a red check beats a function deployed without its key).
    const reason = server && map && buildMigrated ? serverDeployBlocker(f.name, { map, buildMigrated }) : null;
    if (reason) { skipped.push({ name: f.name, reason }); for (const k of f.secrets ?? []) skippedKeys.add(k); continue; }
    for (const k of f.secrets ?? []) {
      if (!bound.has(k)) bound.set(k, []);
      bound.get(k).push(f.name);
    }
  }
  return { bound, skipped, skippedOnly: new Set([...skippedKeys].filter((k) => !bound.has(k))) };
}

/**
 * Keys that must exist in the secret store: bound by checked functions + names defined in source (`defined`). A name defined in the
 * source of a function the deployer does not deploy is not required (`skippedOnly`) - otherwise the check would stay red for good.
 */
export function requiredSecrets(bound, defined, skippedOnly = new Set()) {
  return [...new Set([...bound.keys(), ...defined])].filter((k) => bound.has(k) || !skippedOnly.has(k)).sort();
}

/** The whole check over an injected list of existing secret names: what is required, missing, and unused. No network. */
export function checkSecrets({ registry, defined = [], present, server = false, map = null, buildMigrated = null }) {
  const { bound, skipped, skippedOnly } = boundSecrets(registry, { server, map, buildMigrated });
  const required = requiredSecrets(bound, defined, skippedOnly);
  const have = new Set(present);
  return {
    required, bound, skipped,
    missing: required.filter((k) => !have.has(k)).map((k) => ({ key: k, boundBy: bound.get(k) ?? [] })),
    unused: [...have].filter((k) => !required.includes(k)).sort(),
  };
}
