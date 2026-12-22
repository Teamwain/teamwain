// core/security/registry.mjs - the generic part of the security data file (`files.publicEndpoints`): the secret allowlist.
// Ported from <upstream> scripts/security/lib/registry.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); the endpoint part (guards, endpoints) is
// Firebase-specific and lives in adapters/deploy-firebase/lib/endpoint-registry.mjs. Fail closed: a configured file that is missing,
// is not JSON, goes outside the project root / through a symlink (loadProjectFile) or has no `secretAllowlist` array is an ERROR, never "clean".
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';

export const REGISTRY_KEY = 'publicEndpoints';

/** Problems of the allowlist shape (an entry itself is checked by `isAllowed`: file + type + fingerprint + reason of 10+ characters). */
export function secretAllowlistProblems(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['the file is not an object'];
  if (!Array.isArray(doc.secretAllowlist)) return ['the secretAllowlist array is missing'];
  return [];
}

/**
 * Allowlist of the project at `root`. Not configured (`files.publicEndpoints` absent) = empty allowlist (nothing is relieved: the strict side);
 * configured = it must load and be valid.
 * @returns {{ allowlist: object[], source: string|null }}
 */
export function loadSecretAllowlist(root) {
  const config = loadProjectConfig(root);
  const rel = config.files?.[REGISTRY_KEY];
  if (!rel) return { allowlist: [], source: null };
  const doc = loadProjectFile(REGISTRY_KEY, root);
  const problems = secretAllowlistProblems(doc);
  if (problems.length > 0) throw new Error(`files.${REGISTRY_KEY} (${rel}): ${problems.join('; ')}`);
  return { allowlist: doc.secretAllowlist, source: rel };
}

/** Longest validity of a dependency-audit exception (days). Upstream constant (scripts/security/lib/registry.mjs). */
export const MAX_AUDIT_ALLOW_DAYS = 30;

/**
 * Dependency-audit exceptions of the project at `root` (`auditAllowlist` of `files.publicEndpoints`, bound to an advisory, not a package).
 * Not configured = empty list (nothing is relieved: the strict side); configured = the file must load and `auditAllowlist` must be an array.
 * @returns {{ allowlist: object[], source: string|null }}
 */
export function loadAuditAllowlist(root) {
  const config = loadProjectConfig(root);
  const rel = config.files?.[REGISTRY_KEY];
  if (!rel) return { allowlist: [], source: null };
  const doc = loadProjectFile(REGISTRY_KEY, root);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error(`files.${REGISTRY_KEY} (${rel}): the file is not an object`);
  if (!Array.isArray(doc.auditAllowlist)) throw new Error(`files.${REGISTRY_KEY} (${rel}): the auditAllowlist array is missing`);
  return { allowlist: doc.auditAllowlist, source: rel };
}
