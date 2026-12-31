// Ported from <upstream> scripts/release/lib/train.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md); T2c2c: re-aligned from a323f90 (`cap` flag of KAPITAN-PLOVOUCI, POUCENI(#1366) newest valid [docs-skip]) — mechanical import catch-up, no new behaviour in teamwain
// scripts/release/lib/train.mjs — řazení a stropy kapitána sloučení, ČISTÉ funkce (bez sítě a disku).
//
// Pořadí: PR se štítkem `hotfix` (opravy produkce) → docs-only → kód bez sdílených modulů → PR se sdíleným modulem (nakonec).
// Uvnitř skupiny podle čísla PR.
// Stropy: nejvýš `maxPerWindow` PR na okno a nejvýš `maxSharedPerWindow` PR se sdíleným modulem; ostatní se odloží na další okno.
// VELKA-VLNA-1: dokud nedoběhne zbytek velké vlny (`waveRemainder`), PR se sdíleným modulem do okna nejde; ostatní PR beze změny.

export const KINDS = ['docs', 'code', 'shared'];
export const WAVE_DEFER_REASON = 'čeká na dokončení velké vlny (zbytek nasazení doběhne v dalším okně) — odloženo na další okno';

const isDocsFile = (file, cfg) => {
  const d = cfg.docsOnly;
  return d.files.includes(file) || d.prefixes.some((p) => file.startsWith(p)) || d.extensions.some((e) => file.endsWith(e));
};

const baseNoExt = (file) => file.split('/').pop().replace(/\.[^.]+$/, '');

const touchesShared = (file, cfg) => cfg.shared.basenames.includes(baseNoExt(file)) || cfg.shared.prefixes.some((p) => file.startsWith(p));

/**
 * Druh PR podle změněných souborů a titulku.
 * `shared` = sahá na sdílený modul (soubor ze seznamu) NEBO má v titulku [shared]. Soubory mají přednost před titulkem:
 * PR bez [shared] v titulku, které sdílený modul mění, se tak nemůže zařadit mezi obyčejné.
 * @returns { kind, sharedByFiles, sharedByTitle, missingTitleTag }
 */
export function classifyPr({ title, files }, cfg) {
  const sharedByFiles = files.some((f) => touchesShared(f, cfg));
  const sharedByTitle = title.includes(cfg.shared.titleTag);
  const docsOnly = files.length > 0 && files.every((f) => isDocsFile(f, cfg));
  // Titulek [shared] u PR čistě s dokumentací nic neznamená — docs-only zůstává docs-only, jen se to nahlásí.
  const kind = sharedByFiles || (sharedByTitle && !docsOnly) ? 'shared' : docsOnly ? 'docs' : 'code';
  return { kind, sharedByFiles, sharedByTitle, missingTitleTag: sharedByFiles && !sharedByTitle };
}

/**
 * Cesta „workflow“ (CAPTAIN-WF-1) obchází planWindow; při zbytku velké vlny z ní odpadnou PR se sdíleným modulem (kromě hotfixu).
 * POUCENI(#650): bez toho by `[shared]` PR, které zároveň mění workflow, prošlo značkou vlny. Test: __tests__/wave.test.mjs.
 * @returns { rest, deferred } — `deferred` s `kind: 'shared'` a důvodem WAVE_DEFER_REASON
 */
export function deferSharedForWave(prs, cfg, { waveRemainder = false } = {}) {
  if (!waveRemainder) return { rest: prs, deferred: [] };
  const isShared = (pr) => classifyPr(pr, cfg).kind === 'shared' && !(pr.labels ?? []).includes(cfg.labels.hotfix);
  return { rest: prs.filter((p) => !isShared(p)), deferred: prs.filter(isShared).map((p) => ({ ...p, kind: 'shared', reason: WAVE_DEFER_REASON })) };
}

/**
 * @param prs  [{ number, title, files: string[], draft?, labels?: string[] }] — už vyfiltrované na `ready-to-ship`
 * @param opts.waveRemainder  true = velká vlna má zbytek (lib/wave.mjs): [shared] PR se odloží, hotfix ne (oprava produkce nečeká)
 * @returns { order: [{...pr, kind, rank}], deferred: [{...pr, kind, reason}] }
 */
export function planWindow(prs, cfg, { waveRemainder = false } = {}) {
  const rankOf = { docs: 0, code: 1, shared: 2 };
  const hot = (pr) => (pr.labels ?? []).includes(cfg.labels.hotfix);
  const classified = prs.map((pr) => ({ ...pr, ...classifyPr(pr, cfg), hotfix: hot(pr) }))
    .sort((a, b) => Number(b.hotfix) - Number(a.hotfix) || rankOf[a.kind] - rankOf[b.kind] || a.number - b.number);
  const { maxPerWindow, maxSharedPerWindow } = cfg.limits;
  const order = [];
  const deferred = [];
  let shared = 0;
  for (const pr of classified) {
    if (pr.kind === 'shared' && waveRemainder && !pr.hotfix) {
      deferred.push({ ...pr, reason: WAVE_DEFER_REASON });
      continue;
    }
    if (pr.kind === 'shared' && shared >= maxSharedPerWindow) {
      deferred.push({ ...pr, reason: `v okně smí být nejvýš ${maxSharedPerWindow} PR se sdíleným modulem — odloženo na další okno` });
      continue;
    }
    if (order.length >= maxPerWindow) {
      deferred.push({ ...pr, cap: true, reason: `strop ${maxPerWindow} PR na okno — odloženo na další okno` }); // KAPITAN-PLOVOUCI: cap = deferred only because of the cap
      continue;
    }
    if (pr.kind === 'shared') shared += 1;
    order.push({ ...pr, rank: order.length + 1 });
  }
  return { order, deferred };
}

const DOCS_SKIP = /\[docs-skip\]\s*(.*)$/i;

/**
 * [docs-skip] musí být v PŘEDMĚTU squash commitu (claude.md, záludnost 56). Když ho nese některý commit PR, ale titulek PR
 * ne, doplní se z NEJNOVĚJŠÍHO commitu, jehož důvod má aspoň 5 slov (DOCS-RULES). Starší WIP commit s krátkým důvodem tedy PR neblokuje.
 * `problem` se vrací jen tehdy, když [docs-skip] nese nějaký commit, ale žádný nemá platný důvod.
 * POUCENI(#1366): krátký důvod v dřívějším WIP commitu nesmí PR zablokovat — bere se nejnovější platný [docs-skip] (#1313).
 * @param title         titulek PR
 * @param commitSubjects předměty commitů PR (první řádky, od nejstaršího)
 * @returns { title, changed, problem? }
 */
export function ensureDocsSkip(title, commitSubjects) {
  if (/\[docs-skip\]/i.test(title)) return { title, changed: false };
  let newestInvalid = null;
  for (let i = commitSubjects.length - 1; i >= 0; i -= 1) {
    const subject = commitSubjects[i];
    const m = subject.match(DOCS_SKIP);
    if (!m) continue;
    const reason = m[1].replace(/\s*\(#\d+\)\s*$/, '').trim();
    if (reason.split(/\s+/).filter(Boolean).length < 5) { newestInvalid ??= subject; continue; }
    return { title: `${title.replace(/\s+$/, '')} [docs-skip] ${reason}`, changed: true };
  }
  if (newestInvalid !== null) return { title, changed: false, problem: `[docs-skip] v commitu nemá důvod aspoň z 5 slov: „${newestInvalid}“` };
  return { title, changed: false };
}

/** Předmět squash commitu: titulek + (#číslo), jako dělá GitHub. */
export const squashSubject = (title, number) => (/\(#\d+\)\s*$/.test(title) ? title : `${title} (#${number})`);
