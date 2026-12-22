// Ported from <upstream> scripts/release/lib/batch-finish.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — part: master drift (VLAK-SAMOOPRAVA-1, #1527).
// Generalised: the allowlist of paths a moving default branch may change is the project's (`allowlist` param, no default = nothing is allowed = fail closed).
import { overlayDrift } from './batch-manifest.mjs';
import { COMPARE_FILES_CAP, masterDriftAllowed } from '#core/merge/head-derivation.mjs';

/** Položka stromu na cestě { mode, type, sha }, null = cesta tam není; průchod po složkách s cache podle sha stromu. Chyba API / oříznutý strom vyhodí. */
export async function treeEntryAt(gh, cache, tree, path) {
  const parts = path.split('/');
  let cur = tree;
  for (let i = 0; i < parts.length; i += 1) {
    if (!cache.has(cur)) cache.set(cur, gh.call('GET', `/git/trees/${cur}`));
    const t = await cache.get(cur);
    if (t?.truncated || !Array.isArray(t?.tree)) throw new Error(`strom ${String(cur).slice(0, 8)} nejde přečíst celý`);
    const e = t.tree.find((x) => x.path === parts[i]);
    if (!e) return null;
    if (i === parts.length - 1) { if (e.type === 'tree') throw new Error(`${path} je složka`); return { mode: e.mode, type: e.type, sha: e.sha }; }
    if (e.type !== 'tree') return null;
    cur = e.sha;
  }
  return null;
}

/**
 * VLAK-SAMOOPRAVA-1 (#1527): master se během brány pohnul z `manifest.base` na `master`. Smí se slučovat bez nové brány? Jen když master je potomek base,
 * změnil jen cesty z allowlistu `masterDriftAllowed` (stejný allowlist jako KROK 3b), žádnou z nich nemění PR z prefixu (`/pulls/N/files`) a otestovaný strom
 * každé položky má na nich totéž co base (overlayDrift = čisté `merge-tree`). Strom položky pak = otestovaný strom + drift (Git Data API, ověřený zpětně).
 * POUCENI(#1527): 20. 11. otisky po ručním deploy-admin zastavily dávku po hodinové bráně (STOP master) a 2 h se nic nesloučilo; nejistota = STOP jako dřív.
 * @returns { ok: true, from, to, files, trees: { [n]: sha stromu } } | { ok: false, reason } — nikdy nevyhazuje (fail closed)
 */
export async function masterDrift(gh, { manifest, m, master, allowlist }) {
  const no = (reason) => ({ ok: false, reason });
  try {
    const from = manifest.base;
    const allowed = await masterDriftAllowed(gh, master.sha, from, allowlist);
    if (!allowed.ok) return no(allowed.reason);
    const cmp = await gh.call('GET', `/compare/${from}...${master.sha}`);
    if (cmp?.status !== 'ahead' || Number(cmp?.behind_by) !== 0) return no('base dávky není předek masteru');
    const files = cmp.files ?? [];
    if (!files.length || files.length >= COMPARE_FILES_CAP) return no(`výpis změn masteru je ${files.length ? 'oříznutý' : 'prázdný'}`);
    const paths = [...new Set(files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean))];
    const prefix = manifest.entries.slice(0, m);
    for (const e of prefix) {
      const both = (await gh.paginate(`/pulls/${e.n}/files`, { strict: true })).flatMap((f) => [f.filename, f.previous_filename]).filter((p) => p && paths.includes(p));
      if (both.length) return no(`master i PR #${e.n} mění ${both.slice(0, 3).join(', ')}`);
    }
    const cache = new Map();
    const at = async (tree) => new Map(await Promise.all(paths.map(async (p) => [p, await treeEntryAt(gh, cache, tree, p)])));
    const fixed = { base: await at((await gh.call('GET', `/git/commits/${from}`)).tree.sha), master: await at(master.tree) };
    const trees = {};
    for (const e of prefix) {
      const tested = await at(e.tree);
      const ov = overlayDrift(paths, (k, p) => (k === 'tested' ? tested : fixed[k]).get(p));
      if (!ov.ok) return no(ov.reason);
      const t = ov.entries.length ? (await gh.call('POST', '/git/trees', { base_tree: e.tree, tree: ov.entries }))?.sha : e.tree;
      if (!/^[0-9a-f]{40}$/.test(t ?? '')) return no('strom s driftem se nepodařilo vytvořit');
      const got = await at(t);
      if (paths.some((p) => JSON.stringify(got.get(p)) !== JSON.stringify(fixed.master.get(p)))) return no(`strom s driftem pro #${e.n} nemá cesty z nového masteru`);
      trees[e.n] = t;
    }
    return { ok: true, from, to: master.sha, files: paths, trees };
  } catch (err) {
    return no(`drift masteru nejde ověřit (${String(err?.message ?? err).slice(0, 120)})`);
  }
}
