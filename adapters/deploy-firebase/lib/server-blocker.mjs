// Ported from <upstream> scripts/release/lib/window-plan.mjs (serverDeployBlocker, buildAccountReason) @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// One rule for "may the automated deployer deploy this function?" - shared by the step builder and the secrets check, PURE.
// `map` is the runtime-account file (files.runtimeSa): `{ accounts: { <account>: { wideRights?, deployerActAs? } }, functions: { <name>: { current, target } } }`.

/** Reason for a function outside the build-account list (a new function): its first deploy is a separate manual path. */
export const NEW_FUNCTION_REASON = 'new function: the build account is still the default compute account - first deploy goes through the new-function path, function =';

/** Shared build-account check; `buildMigrated` is a Set of names, null = check off (no list configured). */
export function buildAccountReason(name, buildMigrated) {
  if (!buildMigrated || buildMigrated.has(name)) return null;
  return `${NEW_FUNCTION_REASON} ${name}`;
}

/**
 * May the automated deployer deploy the function? Returns the reason it may not (manual path), or null. A function missing from the
 * map returns null here - the caller decides it (the step builder reports it as an error, the secrets check does not skip it).
 */
export function serverDeployBlocker(name, { map, buildMigrated = null }) {
  const m = map.functions?.[name];
  if (!m) return null;
  const account = map.accounts?.[m.target];
  if (m.current !== m.target) return `first move of the runtime account ${m.current} -> ${m.target} is manual only (owner)`;
  if (account?.wideRights) return `${m.target} (wide rights) is deployed only by the dedicated admin path`;
  if (!account?.deployerActAs) return `account ${m.target} has no actAs for the deployer`;
  return buildAccountReason(name, buildMigrated);
}
