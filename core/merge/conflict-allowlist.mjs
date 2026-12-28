// Ported from <upstream> scripts/release/lib/conflict-allowlist.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/release/lib/conflict-allowlist.mjs — JEDINÉ místo se seznamem souborů, ve kterých kapitán smí konflikt s masterem
// vyřešit sám (PR-CONFLICT-1b, docs/platform/release-train.md § kapitán). Všechno mimo seznam = konflikt v kódu = ship-blocked.
//
// Každé pravidlo = vzor cesty (glob: `*` uvnitř segmentu, `**` přes segmenty) + strategie. Strategie dělá
// scripts/release/lib/conflict-resolve.mjs; přidat soubor se známou strategií = jen nový řádek tady, bez změny logiky.
//
//   master     celý soubor z masteru (PR ho nemá měnit — otisky zapisuje nasazení, ne PR).
//   union      řádky obou stran, pořadí master → PR. Jen řádky tabulky (`| … |`) a prázdné řádky; ID řádku (1. buňka)
//              musí po sloučení zůstat jedinečné (obě strany upravily týž řádek = skutečný konflikt, ne union).
//   generated  konflikt smí ležet JEN ve vygenerovaných oblastech (bloky GENERATED, banner a značky ANCHOR-STATUS,
//              pole `anchor_status:` ve frontmatteru). Ty se vezmou z masteru a pak se přegenerují (docs-generate,
//              anchor-status z APP repa). Konflikt v ručním textu téhož souboru = ship-blocked.
//

/**
 * Project-specific rules (e.g. fingerprint files, generated docs) are not part of the core: the default list is empty,
 * so every conflict is "in code" and blocks until the caller passes its own `allowlist`.
 */
export const CONFLICT_ALLOWLIST = [];

/** Cesty, kde kapitán konflikt NIKDY neřeší a PR jen odloží (token kapitána nemá a nesmí mít právo `workflows`, #438). */
export const WORKFLOWS_PREFIX = '.github/workflows/';

/** Glob → RegExp: `**` libovolně segmentů (i žádný), `*` znaky uvnitř segmentu, `?` jeden znak. */
export function globToRegExp(glob, { ignoreCase = false } = {}) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i += 1;
      if (glob[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, ignoreCase ? 'i' : '');
}

/** Pravidlo pro cestu (první shoda), nebo null = mimo allowlist. */
export function matchRule(path, list = CONFLICT_ALLOWLIST) {
  return list.find((r) => globToRegExp(r.pattern).test(path)) ?? null;
}

export const isWorkflowPath = (path) => path.startsWith(WORKFLOWS_PREFIX);
