// Ported from <upstream> scripts/security/lib/registry.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-registry.mjs - the endpoint part of the security data file (`files.publicEndpoints`): the public
// endpoints, the guard names and the comparison of the found endpoints with them. Pure functions; the file is read by the adapter (readData).
// The secret allowlist of the same file is the core's (core/security/registry.mjs); the dependency allowlist belongs to T2d2.

/** Druhy ochrany veřejného endpointu. `none` = nic jsme nenašli (nález pro audit, vždy s `reviewed: false`). */
export const PROTECTIONS = ['rateLimit', 'appCheck', 'signature', 'oidc', 'readOnlyPublic', 'ssrPage', 'none'];
export const PROBES = ['skip', 'get-safe'];

/** Shape of the endpoint part of the file (`secretAllowlist` is the core's, `auditAllowlist` belongs to T2d2). Tvar celého souboru (ne jednotlivých zápisů — ty se hlásí zvlášť jako červená (c)). */
export function validateRegistryShape(reg) {
  const out = [];
  if (!reg || typeof reg !== 'object') return ['soubor není objekt'];
  for (const k of ['guards', 'endpoints']) if (!Array.isArray(reg[k])) out.push(`chybí pole ${k}`);
  if (Array.isArray(reg.guards) && (reg.guards.length === 0 || reg.guards.some((g) => typeof g !== 'string' || !/^\w+$/.test(g)))) out.push('guards: neprázdný seznam jmen funkcí');
  for (const k of ['guardWrappers', 'endpointFactories', 'resultGuards', 'returnGuards', 'rethrowFunctions']) {
    if (reg[k] !== undefined && (!Array.isArray(reg[k]) || reg[k].some((g) => typeof g !== 'string' || !/^\w+$/.test(g)))) out.push(`${k}: seznam jmen funkcí`);
  }
  for (const k of ['resultGuards', 'returnGuards']) {
    for (const g of reg[k] ?? []) if (!(reg.guards ?? []).includes(g)) out.push(`${k}: „${g}“ musí být i v guards`);
  }
  return out;
}

/** Problémy jednoho zápisu v `endpoints[]` (červená (c)): prázdné pole = zápis je v pořádku. */
export function entryProblems(e) {
  const out = [];
  if (!e || typeof e !== 'object') return ['zápis není objekt'];
  if (typeof e.name !== 'string' || e.name === '') out.push('chybí name');
  if (typeof e.file !== 'string' || e.file === '') out.push('chybí file');
  if (typeof e.reason !== 'string' || e.reason.trim().length < 10) out.push('chybí reason (aspoň 10 znaků — proč je endpoint veřejný)');
  if (!Array.isArray(e.protection) || e.protection.length === 0) out.push('chybí protection (neprázdné pole)');
  else {
    const bad = e.protection.filter((p) => !PROTECTIONS.includes(p));
    if (bad.length > 0) out.push(`neznámá protection: ${bad.join(', ')} (povoleno: ${PROTECTIONS.join(', ')})`);
    if (e.protection.includes('none') && e.protection.length > 1) out.push('protection „none“ nejde kombinovat s dalšími');
    if (e.protection.includes('none') && e.reviewed !== false) out.push('protection „none“ smí mít jen zápis s reviewed: false');
  }
  if (typeof e.reviewed !== 'boolean') out.push('reviewed musí být true/false');
  if (!PROBES.includes(e.probe)) out.push(`probe musí být ${PROBES.join(' | ')}`);
  return out;
}

const keyOf = (file, name) => `${file}#${name}`;

/**
 * Area of an endpoint for the summary: the first three path segments (`backend/src/api`); in a codebase root that ends with `/*`
 * (one codebase per module dir, `mods/*`) the first two (`mods/mail`). `wildRoots` = those roots without the `/*`.
 */
export function areaOf(file, wildRoots = []) {
  const p = file.split('/');
  if (wildRoots.includes(p[0])) return p.slice(0, 2).join('/');
  return p.slice(0, 3).join('/');
}

/**
 * Porovná nalezené endpointy s registrem.
 * Červená: (a) nechráněný endpoint bez zápisu · (b) zápis, jehož endpoint už neexistuje · (c) vadný zápis / duplicita ·
 * (d) nerozpoznané použití onCall/onRequest/tovární funkce (endpoint by šel skrýt).
 * Žlutá (jen varování): zápis u endpointu, který už strážce má.
 * @param found výstup findEndpoints (všechny soubory) @param registry načtený registr
 */
export function evaluate(found, registry, problems = [], wildRoots) {
  const red = [];
  const yellow = [];
  const byKey = new Map();
  const seen = new Set();
  for (const e of registry.endpoints) {
    const k = keyOf(e?.file, e?.name);
    for (const p of entryProblems(e)) red.push(`(c) registr ${e?.file ?? '?'}#${e?.name ?? '?'}: ${p}`);
    if (seen.has(k)) red.push(`(c) registr: zápis ${k} je dvakrát`);
    seen.add(k);
    byKey.set(k, e);
  }
  for (const p of problems) red.push(`(d) ${p.file}:${p.line} ${p.text}`);
  const foundKeys = new Set();
  const stats = { total: found.length, protected: 0, publicInRegistry: 0, reviewedFalse: 0, noneProtection: 0 };
  const byArea = {};
  for (const ep of found) {
    const k = keyOf(ep.file, ep.name);
    foundKeys.add(k);
    const area = (byArea[areaOf(ep.file, wildRoots)] ??= { total: 0, protected: 0, registry: 0, reviewedFalse: 0 });
    area.total += 1;
    const entry = byKey.get(k);
    if (ep.protected) {
      stats.protected += 1;
      area.protected += 1;
      if (entry) yellow.push(`zápis ${k} je zbytečný — endpoint už má strážce „${ep.guard}“ (smažte zápis)`);
      continue;
    }
    if (!entry) {
      red.push(`(a) ${ep.file}:${ep.line} ${ep.name} (${ep.kind}): ${ep.reason}; endpoint není v the public-endpoints data file`);
      continue;
    }
    stats.publicInRegistry += 1;
    area.registry += 1;
    if (entry.reviewed === false) { stats.reviewedFalse += 1; area.reviewedFalse += 1; }
    if (Array.isArray(entry.protection) && entry.protection.includes('none')) stats.noneProtection += 1;
  }
  for (const [k, e] of byKey) if (!foundKeys.has(k)) red.push(`(b) registr: ${e.file}#${e.name} už neexistuje (smažte zápis)`);
  return { red, yellow, stats, byArea };
}
