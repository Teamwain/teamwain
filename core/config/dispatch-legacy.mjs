// T94m (#968): older notations of the Dispatcher data (`files.dispatch`) read as today's. PURE and dependency-free: core/config/index.mjs uses it for EVERY reader of the file, so no reader sees another shape.
// Only an unambiguous notation is converted; anything else is left as written and reported by core/config/dispatch-shape.mjs (doctor and the start of the Dispatcher). Never throws, never guesses.
import { posix } from 'node:path';

export const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Absolute path without `..` (the notation of `sign.keyFile` / `commands.keyFile`). */
export const isAbsPath = (v) => typeof v === 'string' && /^\/[A-Za-z0-9_./-]+$/.test(v) && !v.split('/').includes('..');

/** The registry of repos used to be a file of its own next to the Dispatcher data; today it is the section `factoryRepos`. */
export const LEGACY_REGISTRY = 'factory-repos.json';
export const legacyRegistryPath = (dispatchPath) => posix.join(posix.dirname(dispatchPath), LEGACY_REGISTRY);

/** Role names of the older role map -> today's keys of `dispatch.roles`. */
export const LEGACY_ROLES = Object.freeze({ implementator: 'implementer', opravar: 'fixer', recenzentB: 'reviewerB', 'recenzent-b': 'reviewerB' });

const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : isPlain(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
export const sameData = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** `{ "opravar": "acc" }` -> `{ "fixer": { "account": "acc" } }`; null = nothing to convert, or two names of one role that disagree (ambiguous). */
function upgradeRoles(roles) {
  if (!isPlain(roles)) return null;
  const out = {};
  for (const [k, v] of Object.entries(roles)) {
    const key = Object.hasOwn(LEGACY_ROLES, k) ? LEGACY_ROLES[k] : k;
    const value = typeof v === 'string' ? { account: v } : v;
    if (Object.hasOwn(out, key) && !sameData(out[key], value)) return null;
    out[key] = value;
  }
  return sameData(out, roles) ? null : out;
}

const digits = (v) => (typeof v === 'string' && /^[1-9][0-9]{0,14}$/.test(v) ? Number(v) : v);

/**
 * @param {any} raw the parsed file  @param {{ data?: object, error?: string }|null} [registry] the older registry file, when it exists
 * @returns {{ data: any, used: string[] }} `used` = the older notations that were converted (names of fields only)
 */
export function upgradeDispatch(raw, registry = null) {
  if (!isPlain(raw)) return { data: raw, used: [] };
  const data = { ...raw }; const used = [];
  if (isPlain(raw.identity)) {
    const id = { ...raw.identity };
    for (const k of ['appId', 'installationId']) if (digits(id[k]) !== id[k]) { id[k] = digits(id[k]); used.push(`identity.${k}`); }
    if (id.mode === 'app' && id.keyFileEnv === undefined && isAbsPath(id.keyFile)) used.push('identity.keyFile'); // read as it is by dispatch-identity.mjs
    data.identity = id;
  }
  const roles = upgradeRoles(raw.roles);
  if (roles) { data.roles = roles; used.push('roles'); }
  if (raw.factoryRepos === undefined && isPlain(registry?.data)) { data.factoryRepos = registry.data; used.push('factoryRepos'); }
  return { data, used };
}
