// Ported from <upstream> scripts/local-checks.mjs (P4 BRANA-RYCHLE: area selection, stamp policy) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Area → check map lives in the project's gate-risk file (`areas.checks`), the same file `core/gate` uses to select checks. One source.
import { loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { validateAreas } from '#core/gate/gate-risk.mjs';

/** Load `areas` from the gate-risk file. Errors go to the caller (with `--areas` the CLI exits 2). */
export function loadAreasConfig(root = projectRoot()) {
  const cfg = loadProjectFile('gateRisk', root);
  if (!cfg?.areas) throw new Error('gate-risk.json: missing section areas');
  validateAreas(cfg);
  return { names: Object.keys(cfg.areas.paths), checks: cfg.areas.checks };
}

/**
 * Switch `--areas=<csv>|all`. Returns { present, areas }: `areas === null` = all (switch missing or `all`).
 * Unknown area, empty value or bare `--areas` is an error, never a silent "all".
 */
export function parseAreasArg(argv, knownAreas) {
  const arg = argv.find((a) => a === '--areas' || a.startsWith('--areas='));
  if (arg === undefined) return { present: false, areas: null };
  const list = (arg.startsWith('--areas=') ? arg.slice('--areas='.length) : '').split(',').map((x) => x.trim()).filter(Boolean);
  if (list.length === 0) throw new Error('--areas vyžaduje hodnotu: --areas=<oblasti oddělené čárkou>|all');
  if (list.includes('all')) return { present: true, areas: null };
  const unknown = list.filter((x) => !knownAreas.includes(x));
  if (unknown.length) throw new Error(`neznámá oblast v --areas: ${unknown.join(', ')} (známé: ${knownAreas.join(', ')}, all)`);
  return { present: true, areas: [...new Set(list)] };
}

/** Does a check belong to the selection? `areas === null` = all; a check without a map entry always runs (fail closed); `*` = every area. */
export function isSelectedByAreas(name, areas, checksMap) {
  if (areas === null) return true;
  const req = checksMap?.[name];
  if (!Array.isArray(req) || req.length === 0) return true;
  return req.includes('*') || req.some((r) => areas.includes(r));
}

/**
 * Stamp and cache of the full gate are read and written ONLY when ALL checks run. A run with area selection neither writes nor reads a stamp;
 * `--docs-only` is its own stamp kind (`docs`); outside `--full` no stamps are used at all. A partial run (`--no-sibling` / `--no-emulator`) never uses them either.
 * @returns { mode: 'full' | 'docs' | null, useCache: boolean }
 */
export function stampPolicy({ full, docsOnly = false, areas = null, partial = false }) {
  if (!full || areas !== null || partial) return { mode: null, useCache: false };
  return { mode: docsOnly ? 'docs' : 'full', useCache: true };
}
