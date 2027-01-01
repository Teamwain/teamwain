// Model tiers (T2l2, "prepared for other AI"): work is planned in tiers `small | medium | large`; which concrete model a tier means is project data (`dispatch.models`).
// New in the port (upstream names models directly). Backward compatible: a header may carry a tier OR an old model name (`haiku | sonnet | opus`); both resolve to the same concrete model.
// PURE: no I/O except `modelTiersOf` (reads the project's dispatch data file once per call).
import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';

export const TIERS = Object.freeze(['small', 'medium', 'large']);
/** Defaults = the upstream models (small = cheap mechanical work, medium = the default, large = the expensive one). */
export const DEFAULT_MODELS = Object.freeze({ small: 'haiku', medium: 'sonnet', large: 'opus' });

/** Valid `models` map: every tier maps to a non-empty string without whitespace; anything else = error text (fail closed). */
export function modelsProblem(models) {
  if (models === null || typeof models !== 'object' || Array.isArray(models)) return 'models musí být objekt { small, medium, large }';
  for (const k of Object.keys(models)) if (!TIERS.includes(k)) return `models: neznámá úroveň „${k}“ (${TIERS.join(' | ')})`;
  for (const t of TIERS) if (typeof models[t] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(models[t])) return `models.${t} musí být jméno modelu`;
  return null;
}

/** Tier → concrete model name; an old model name stays as it is (lower-cased only when it IS a tier); anything else is returned unchanged (validators reject it later). */
export function canonicalModel(x, models = DEFAULT_MODELS) {
  const v = String(x ?? '').trim();
  const lc = v.toLowerCase();
  return TIERS.includes(lc) ? (models?.[lc] ?? DEFAULT_MODELS[lc]) : v;
}

/** Tier of a tier name or of a concrete model name (case-insensitive); unknown = null. */
export function tierOf(x, models = DEFAULT_MODELS) {
  const lc = String(x ?? '').trim().toLowerCase();
  if (TIERS.includes(lc)) return lc;
  return TIERS.find((t) => String(models?.[t] ?? DEFAULT_MODELS[t]).toLowerCase() === lc) ?? null;
}

/** The project's tier map: `files.dispatch` › `models` merged over the defaults; no dispatch file = defaults; an invalid map throws (fail closed). */
export function modelTiersOf(root = projectRoot()) {
  if (!loadProjectConfig(root).files.dispatch) return { ...DEFAULT_MODELS };
  const own = loadProjectFile('dispatch', root)?.models;
  if (own === undefined) return { ...DEFAULT_MODELS };
  const merged = { ...DEFAULT_MODELS, ...(own !== null && typeof own === 'object' && !Array.isArray(own) ? own : {}) };
  const problem = modelsProblem(own !== null && typeof own === 'object' && !Array.isArray(own) ? merged : own);
  if (problem) throw new Error(`dispatch config: ${problem}`);
  return merged;
}
