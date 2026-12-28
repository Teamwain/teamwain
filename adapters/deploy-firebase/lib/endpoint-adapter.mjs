// adapters/deploy-firebase/lib/endpoint-adapter.mjs - the adapter side of the security scans (T2d1): `endpointScan(ctx)` and `probeTargets(ctx)`.
// The endpoint scan understands Firebase sources (`onCall` / `onRequest`), so it lives here; the core only prints the result and runs the probe.
// Project data = `files.publicEndpoints` (guards, public endpoints, HTTP checks, probe query strings); fail closed: not configured / missing /
// invalid / going through a symlink is an ERROR, never "clean" (readData).
import { projectRootOf, readData, resolveOptions, allowedHostsOf, functionUrl } from './options.mjs';
import { listRepoFiles } from '#core/security/files.mjs';
import { validateRegistryShape, entryProblems } from './endpoint-registry.mjs';
import { scanRepo } from './endpoint-scan.mjs';
import { loadHttpChecks } from './http-checks.mjs';

const FILE_KEY = 'publicEndpoints';
const QUERY_RE = /^\?[A-Za-z0-9_=&.%-]{1,200}$/;

function requireDoc(ctx) {
  const doc = readData(ctx, FILE_KEY);
  if (!doc) throw new Error(`files.${FILE_KEY} is not configured (the endpoint scan needs the guard names and the public endpoints; fail closed)`);
  const problems = validateRegistryShape(doc);
  if (problems.length > 0) throw new Error(`files.${FILE_KEY}: ${problems.join('; ')}`);
  return doc;
}

/**
 * Scan of every HTTP endpoint of the project: each has a guard that enforces something before the work, or an entry in the data file.
 * @returns {{ applicable: true, files: number, stats: object, byArea: object, red: string[], yellow: string[],
 *   endpoints: Array<{name, file, line, kind, protected, guard}>, registry: object[] }}
 */
export function endpointScanFor(ctx = {}) {
  const doc = requireDoc(ctx);
  const opts = resolveOptions(ctx);
  const root = projectRootOf(ctx);
  const res = scanRepo(root, doc, listRepoFiles(root), { codebaseRoots: opts.codebaseRoots });
  return {
    applicable: true,
    files: res.files,
    stats: res.stats,
    byArea: res.byArea,
    red: res.red,
    yellow: res.yellow,
    endpoints: res.found.map((e) => ({ name: e.name, file: e.file, line: e.line, kind: e.kind, protected: e.protected, guard: e.guard })),
    registry: doc.endpoints,
  };
}

/**
 * What the probe may call: functions of the inventory with their URL (`functionUrlTemplate`), the HTTP checks of the data file, the hosts the
 * probe is allowed to reach (the template host + `allowedHosts`) and the query strings of get-safe endpoints that need one (`probeQuery`).
 */
export async function probeTargetsFor(ctx = {}, inventory) {
  const doc = requireDoc(ctx);
  const opts = resolveOptions(ctx);
  const query = doc.probeQuery ?? {};
  if (!query || typeof query !== 'object' || Array.isArray(query) || Object.entries(query).some(([k, v]) => !/^[A-Za-z0-9_]+$/.test(k) || typeof v !== 'string' || !QUERY_RE.test(v))) {
    throw new Error(`files.${FILE_KEY}: probeQuery must map function names to a query string like "?x=y"`);
  }
  for (const e of doc.endpoints) { const p = entryProblems(e); if (p.length > 0) throw new Error(`files.${FILE_KEY}: endpoint ${e?.name ?? '?'}: ${p.join('; ')}`); }
  const units = await inventory(ctx);
  return {
    functions: units.map((u) => ({ name: u.name, class: u.class, trigger: u.trigger ?? null, url: functionUrl(opts, u.name) })),
    hosts: [...allowedHostsOf(opts)].sort(),
    checks: loadHttpChecks(doc, opts).map(([name, url, expectStatus, kind]) => ({ name, url, expectStatus, ...(kind ? { kind } : {}) })),
    getQuery: query,
  };
}
