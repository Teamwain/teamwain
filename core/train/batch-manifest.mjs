// Ported from <upstream> scripts/release/lib/batch-manifest.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Batch manifest + the invariant "default branch = tested tree", pure functions; logic 1:1.
const SHA_RE = /^[0-9a-f]{40}$/;

export function buildManifest({ run, base, entries, kind = 'code' }) {
  const m = {
    v: 1,
    run: String(run),
    branch: `release/batch-${run}`,
    base,
    kind,
    entries: entries.map(({ n, head, tree, commit, resolved }) => ({ n, head, tree, commit, ...(resolved?.length ? { resolved } : {}) })),
    count: entries.length,
    tip: entries.length ? entries.at(-1).commit : null,
    tree: entries.length ? entries.at(-1).tree : null,
  };
  const v = validateManifest(m);
  if (!v.ok) throw new Error(`manifest dávky je neplatný: ${v.problems.join('; ')}`);
  return m;
}

/** @returns { ok, problems[] } — tvar manifestu; finish mu nevěří naslepo (přichází přes výstupy jobů). */
export function validateManifest(m) {
  const problems = [];
  if (!m || typeof m !== 'object') return { ok: false, problems: ['manifest není objekt'] };
  if (m.v !== 1) problems.push('verze manifestu není 1');
  if (!SHA_RE.test(m.base ?? '')) problems.push('base není sha');
  if (!/^release\/batch-[\w.-]+$/.test(m.branch ?? '')) problems.push('branch nemá tvar release/batch-<běh>');
  if (!Array.isArray(m.entries) || m.entries.length === 0) problems.push('entries je prázdné');
  else {
    const seen = new Set();
    m.entries.forEach((e, i) => {
      if (!Number.isInteger(e.n) || e.n <= 0) problems.push(`entries[${i}].n není číslo PR`);
      if (seen.has(e.n)) problems.push(`PR #${e.n} je v dávce dvakrát`);
      seen.add(e.n);
      for (const k of ['head', 'tree', 'commit']) if (!SHA_RE.test(e[k] ?? '')) problems.push(`entries[${i}].${k} není sha`);
    });
    if (m.tree !== m.entries.at(-1).tree) problems.push('tree není strom posledního prefixu');
    if (m.tip !== m.entries.at(-1).commit) problems.push('tip není commit posledního prefixu');
    if (m.count !== m.entries.length) problems.push('count nesedí s počtem entries');
  }
  return { ok: problems.length === 0, problems };
}

/** Prefix k (1..n): { commit, tree, entries } — commit a strom, které brána nad prefixem testuje. */
export function prefixOf(m, k) {
  if (!Number.isInteger(k) || k < 1 || k > m.entries.length) throw new Error(`prefix ${k} mimo dávku o ${m.entries.length} PR`);
  const e = m.entries[k - 1];
  return { commit: e.commit, tree: e.tree, entries: m.entries.slice(0, k) };
}

/**
 * Kontrola po posledním sloučení: strom masteru musí být přesně strom otestovaného prefixu.
 * @returns { ok, expected, actual, reason? }
 */
export function checkInvariant({ masterTree, expectedTree }) {
  if (!SHA_RE.test(masterTree ?? '') || !SHA_RE.test(expectedTree ?? '')) return { ok: false, expected: expectedTree ?? null, actual: masterTree ?? null, reason: 'strom masteru nebo dávky se nepodařilo zjistit' };
  if (masterTree !== expectedTree) return { ok: false, expected: expectedTree, actual: masterTree, reason: `strom masteru ${masterTree.slice(0, 8)} není strom otestované dávky ${expectedTree.slice(0, 8)}` };
  return { ok: true, expected: expectedTree, actual: masterTree };
}

/**
 * Může se začít slučovat? master == base dávky a hlavičky PR prvních `m` položek jsou ty, které viděl prepare.
 * VLAK-SAMOOPRAVA-1 (#1527): master pohnutý od base smí projít jen s `drift` = výsledek kontroly driftu (batch-finish.mjs masterDrift)
 * pro PŘESNĚ tenhle master (drift.ok, drift.to === masterSha). Cokoli jiného = STOP `master` jako dřív (fail closed).
 * @param heads  { [n]: sha hlavičky PR teď }
 * @param drift  null | { ok: true, from, to, files[] } | { ok: false, reason }
 * @returns { ok: true, drift? } | { ok: false, kind: 'master' | 'head', n?, reason }
 */
export function preflight({ manifest, merge, masterSha, heads, drift = null }) {
  const moved = masterSha !== manifest.base;
  if (moved && !(drift?.ok === true && drift.from === manifest.base && drift.to === masterSha && Array.isArray(drift.files) && drift.files.length > 0)) {
    return { ok: false, kind: 'master', reason: `master se pohnul během brány (${manifest.base.slice(0, 8)} → ${String(masterSha).slice(0, 8)})${drift?.ok === false && drift.reason ? ` — ${drift.reason}` : ''}` };
  }
  for (const e of manifest.entries.slice(0, merge)) {
    if (heads[e.n] !== e.head) return { ok: false, kind: 'head', n: e.n, reason: `hlavička PR se změnila po bráně (${e.head.slice(0, 8)} → ${String(heads[e.n] ?? '?').slice(0, 8)})` };
  }
  return moved ? { ok: true, drift: { from: drift.from, to: drift.to, files: drift.files } } : { ok: true };
}

/**
 * VLAK-SAMOOPRAVA-1 (#1527): trojcestné sloučení driftu masteru do otestovaného stromu, cesta po cestě (= `git merge-tree` pro cesty,
 * které master změnil a nic jiného). Položka stromu = { mode, type, sha } nebo null (cesta tam není).
 * Čisté jen tehdy, když otestovaný strom má na každé cestě driftu přesně to, co base (dávka ji nezměnila); pak výsledek = verze z nového masteru.
 * @param paths   cesty, které master od base změnil
 * @param at      (strom 'base' | 'master' | 'tested', cesta) → položka | null
 * @returns { ok: true, entries: [{ path, mode, type, sha|null }] } (sha null = smazat) | { ok: false, reason }
 */
export function overlayDrift(paths, at) {
  const same = (a, b) => (a === null && b === null) || (a !== null && b !== null && a.sha === b.sha && a.mode === b.mode);
  const entries = [];
  for (const path of paths) {
    const b = at('base', path);
    const t = at('tested', path);
    const n = at('master', path);
    if ([b, t, n].some((x) => x === undefined)) return { ok: false, reason: `položku ${path} nejde přečíst` };
    if (!same(b, t)) return { ok: false, reason: `konflikt: ${path} změnil master i dávka` };
    if (same(b, n)) continue;
    entries.push(n ? { path, mode: n.mode, type: n.type, sha: n.sha } : { path, mode: b.mode, type: b.type, sha: null });
  }
  return { ok: true, entries };
}

/**
 * Brána musela testovat přesně ten strom, který slibuje manifest (job brány vypisuje `git rev-parse HEAD^{tree}` PŘED kódem z PR).
 * @param tests  [{ prefix, result, tree? }] z bisect()
 * @returns { ok: true } | { ok: false, reason }
 */
export function verifyTests(manifest, tests) {
  for (const t of tests) {
    const want = prefixOf(manifest, t.prefix).tree;
    if (!t.tree) return { ok: false, reason: `brána nad prefixem ${t.prefix} nehlásí strom, který testovala` };
    if (t.tree !== want) return { ok: false, reason: `brána nad prefixem ${t.prefix} testovala strom ${t.tree.slice(0, 8)}, manifest slibuje ${want.slice(0, 8)}` };
  }
  return { ok: true };
}
