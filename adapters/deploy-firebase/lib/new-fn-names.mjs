// New in the teamwain port (not in upstream): the list of the new-function candidates AT A GIT REF, read through an injected reader.
// Upstream's `namesAtRef` (scripts/release/newfn-request.mjs) read three fixed files with `git show`; here the paths come from the project config (`files.functionsRegistry`, `files.runtimeSa`,
// `files.buildMigrated`) and the reader is a parameter (`read(path) -> text`: a `git show <ref>:<path>`, the contents API of the default branch or a checkout file), so the core asks the
// adapter (`newFunctions`) and never learns the format of the registry / the account map. PURE (the reader does the I/O).
import { newFunctionCandidates } from './new-fn.mjs';

/** The three data paths of the config, or throws (fail closed) when one is missing. */
export function dataFilesOf(config) {
  const f = config?.files ?? {};
  const out = { registry: f.functionsRegistry, map: f.runtimeSa, migrated: f.buildMigrated };
  for (const [k, v] of Object.entries(out)) if (typeof v !== 'string' || !v) throw new Error(`files.${{ registry: 'functionsRegistry', map: 'runtimeSa', migrated: 'buildMigrated' }[k]} is not configured - the new functions cannot be listed`);
  return out;
}

const parse = (text, what) => { try { return JSON.parse(text); } catch (e) { throw new Error(`${what}: not valid JSON (${String(e.message).slice(0, 60)})`); } };

/**
 * @param read   `async (path) -> text` (sync is fine too); a read error propagates (fail closed)
 * @returns `{ candidates: string[] (alphabetical), migrated: string[] (the build-account list) }`
 */
export async function newFunctionsAt({ config, read }) {
  const files = dataFilesOf(config);
  const registry = parse(await read(files.registry), files.registry);
  const map = parse(await read(files.map), files.map);
  const migrated = parse(await read(files.migrated), files.migrated);
  if (!Array.isArray(migrated?.functions) || !migrated.functions.length) throw new Error(`${files.migrated} has no function list`);
  return { candidates: newFunctionCandidates({ registry, map, buildMigrated: new Set(migrated.functions) }), migrated: [...migrated.functions] };
}
