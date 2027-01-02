// Ported from <upstream> scripts/release/lib/head-derivation.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/head-derivation.mjs — SHIP-SHA-1 KROK 3 a 3b: odvozená hlava PR a „zastaralý“ master (docs/platform/release-train.md § Vazba review na SHA).
//
// Review se váže na přesné SHA (X, status release-train/review-sha). Hlava H, kterou kapitán vidí, je ale často X + merge masteru
// (Dorovnání, update-branch kapitána z dřívějšího běhu). Taková hlava je přijatá, když:
//   • H == X, NEBO
//   • H je merge commit s rodiči [P, M], P je přijatá hlava (rekurzivně, nejvýš 5 kroků), M je předkem aktuálního masteru
//     a `git merge-tree --write-tree P M` dá strom shodný se stromem H, s rozdíly jen v cestách z conflict-allowlist.mjs, a to takto:
//     strategie `master` (otisky) musí mít v H přesně blob z M, ostatní cesty smí lišit jen ty, které merge-tree hlásí jako konfliktní.
// Cokoli jiného (push po review, merge s ruční změnou kódu, merge cizí větve, příliš dlouhý řetěz) přijaté není.
//
// Funkce berou vložené `git(args, { allowFail })` (makeGit z conflict-resolve.mjs) nad klonem BEZ checkoutu: čtou jen objekty,
// žádný kód z PR se nespouští (merge-tree nepouští hooky ani filtry) a v prostředí není žádný token ani klíč.

import { createHash } from 'node:crypto';
import { matchRule, globToRegExp, CONFLICT_ALLOWLIST } from './conflict-allowlist.mjs';

export const MAX_DERIVATION_STEPS = 5;

// The base ref decides which merges count as "merge of the default branch". It must be an explicit remote-tracking ref
// of origin (or a local branch head in tests/local clones), always a FULL ref name — a short name like "main" or a missing/odd value (e.g. the string "undefined" resolving to an attacker's tag) must fail loud (review of PR #26).
const BASE_REF_RE = /^refs\/(?:remotes\/origin|heads)\/[A-Za-z0-9_][A-Za-z0-9._\/-]*$/;
export function assertBaseRef(base) {
  if (typeof base !== 'string' || !BASE_REF_RE.test(base) || base.includes('..') || base.endsWith('/') || base.endsWith('.lock')) {
    throw new Error(`invalid base ref ${JSON.stringify(base)} (expected refs/remotes/origin/<branch> or refs/heads/<branch>)`);
  }
  return base;
}
const SHA_RE = /^[0-9a-f]{40}$/;
// compare API vrací nejvýš 300 souborů; víc = neznámé, tedy zastaralé (fail closed).
export const COMPARE_FILES_CAP = 300;

/** Cesty mimo allowlist (conflict-allowlist.mjs). Prázdné pole = všechny cesty jsou povolené. */
export const pathsOutsideAllowlist = (paths, allowlist = CONFLICT_ALLOWLIST) => paths.filter((p) => matchRule(p, allowlist) === null);

/** Cesty, ve kterých se dva stromy liší; null = git selhal. */
function treeDiffPaths(git, a, b) {
  const r = git(['diff-tree', '-r', '--no-renames', '--name-only', '-z', a, b], { allowFail: true });
  return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : null;
}

/** Blob cesty v commitu: OID, 'absent' (cesta tam není), nebo null (git selhal). */
function blobAt(git, commit, path) {
  const r = git(['ls-tree', commit, '--', path], { allowFail: true });
  if (r.code !== 0) return null;
  const line = r.stdout.split('\n').find(Boolean);
  return line ? line.split(/\s+/)[2] ?? null : 'absent';
}

/** Konfliktní cesty z `git merge-tree --write-tree --name-only -z`: první pole je strom, pak cesty do prázdného pole, pak zprávy. */
function parseMergeTree(stdout) {
  const [tree, ...rest] = stdout.split('\0');
  const conflicted = [];
  for (const f of rest) { if (f === '') break; conflicted.push(f); }
  return { tree: (tree ?? '').trim(), conflicted };
}

/**
 * DLUH-1A bod 5: výslovný seznam cest, kde smí ruční vyřešení konfliktu (merge masteru do PR) zachovat review — jen řádek `stav:`
 * ve frontmatteru registru zapojení. Mimo seznam = dnešní chování (změněno po review).
 * POUCENI(#1083): konflikt jen v `stav:` řádku Z-*.md bral PR štítek a chtěl nové chat-ok. Platí jen když hlava = čisté sloučení
 * (merge-tree) mimo konfliktní blok a `stav:` je přesně z jedné ze stran; jinak fail closed. Hlídá __tests__/dluh-1a-kapitan.test.mjs.
 */
// Project-specific (PM: 'docs/platform/zapojeni/Z-*.md'): the core default is empty, so no path gets this relief unless the caller passes `stavPaths`.
export const REVIEW_STAV_PATHS = [];
const STAV_RE = /^stav:/;
export const isStavPath = (path, stavPaths = REVIEW_STAV_PATHS) => stavPaths.some((g) => globToRegExp(g).test(path));

/** Text blobu cesty v commitu, nebo null (chybí / git selhal). */
function textAt(git, commit, path) {
  const r = git(['show', `${commit}:${path}`], { allowFail: true });
  return r.code === 0 ? r.stdout : null;
}

/**
 * Je `headText` přesně čisté sloučení (`mergedText` = blob z `git merge-tree`, s markery konfliktu) s každým konfliktním blokem
 * nahrazeným jedním řádkem `stav:` z jedné ze stran? Blok smí obsahovat JEN řádky `stav:` (strana PR, master i případná báze).
 * Mimo bloky musí hlava sedět řádek po řádku — změny druhé strany v jiných řádcích se tak nezahodí (recenze #1086, bod 2). Čistá funkce.
 */
export function stavOnlyText({ headText, mergedText }) {
  if (typeof headText !== 'string' || typeof mergedText !== 'string') return false;
  const out = [];
  let block = null;
  for (const line of mergedText.split('\n')) {
    if (block === null) {
      if (line.startsWith('<<<<<<< ')) block = { part: 'ours', ours: [], base: [], theirs: [] };
      else out.push({ line });
      continue;
    }
    if (line.startsWith('||||||| ')) block.part = 'base';
    else if (line === '=======') block.part = 'theirs';
    else if (line.startsWith('>>>>>>> ')) {
      const all = [...block.ours, ...block.base, ...block.theirs];
      if (block.ours.length !== 1 || block.theirs.length !== 1 || !all.every((l) => STAV_RE.test(l))) return false;
      out.push({ choice: [block.ours[0], block.theirs[0]] });
      block = null;
    } else block[block.part].push(line);
  }
  if (block !== null || !out.some((o) => o.choice)) return false;
  const head = headText.split('\n');
  if (head.length !== out.length) return false;
  return out.every((o, i) => (o.choice ? o.choice.includes(head[i]) : o.line === head[i]));
}

function stavOnlyResolution(git, { path, mergedTree, head }) {
  return stavOnlyText({ headText: textAt(git, head, path), mergedText: textAt(git, mergedTree, path) });
}

/**
 * Smí se strom hlavy lišit od čistého sloučení v cestě `path`? (jen cesty z conflict-allowlist.mjs a jen tak, jak je kapitán řeší)
 *   • strategie `master` (otisky): v H musí být přesně blob z M — ruční změna po review by tiše změnila, co okno nenasadí,
 *   • ostatní (union, generated): jen cesty, které merge-tree hlásí jako konfliktní; neměnná cesta musí sedět přesně (i pk_docs/**).
 * @returns null (smí) | text důvodu
 */
/** Výstup diffu nad tímto limitem = neznámé (fail closed). */
export const PATCH_MAX_BYTES = 5 * 1024 * 1024;
const PATCH_DIFF_ARGS = ['diff', '-U0', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--binary'];

/** Otisk diffu `a..b` bez kontextu: sha1 řádků bez `@@` a `index` (čísla řádků pryč, mezery ZŮSTÁVAJÍ — `git patch-id` je zahazuje).
 * null = prázdný diff, binární soubor, příliš velký výstup nebo chyba gitu. */
function patchIdU0(git, a, b) {
  const d = git([...PATCH_DIFF_ARGS, a, b], { allowFail: true });
  if (d.code !== 0 || !d.stdout.trim() || Buffer.byteLength(d.stdout) > PATCH_MAX_BYTES) return null;
  if (/^(GIT binary patch|Binary files )/m.test(d.stdout)) return null;
  const kept = d.stdout.split('\n').filter((l) => !l.startsWith('@@') && !l.startsWith('index ')).join('\n');
  return createHash('sha1').update(kept).digest('hex');
}

/**
 * BRANA-RIZ-2A: změnil merge `head` = [p, m] samotné změny PR? Porovná patch-id `diff -U0 m head` (PR proti masteru po vyřešení)
 * s `diff -U0 B p` (to, co viděl recenzent; B = merge-base p m). Bez kontextu posun sousedních řádků masterem shodu neruší,
 * ale zahozená změna masteru je v `m..head` řádek `-` → neshoda. Čísla řádků patch-id ignoruje. Čistá funkce nad objekty klonu.
 * @returns { ok: true } | { ok: false, reason }
 */
export function samePrPatch(git, { p, m, head }) {
  const mb = git(['merge-base', p, m], { allowFail: true });
  const b = mb.code === 0 ? mb.stdout.trim() : '';
  if (!SHA_RE.test(b)) return { ok: false, reason: 'merge-base nejde zjistit' };
  const reviewed = patchIdU0(git, b, p);
  const now = patchIdU0(git, m, head);
  if (reviewed === null || now === null) return { ok: false, reason: 'patch-id nejde spočítat (prázdný, binární nebo příliš velký diff)' };
  return reviewed === now ? { ok: true } : { ok: false, reason: 'změny PR proti masteru se po vyřešení konfliktu liší' };
}

function diffNotAllowed(git, { path, m, head, conflicted, allowlist, mergedTree, stavPaths }) {
  if (isStavPath(path, stavPaths)) return conflicted.has(path) && stavOnlyResolution(git, { path, mergedTree, head }) ? null : `${path} (víc než řádek stav)`;
  const rule = matchRule(path, allowlist);
  if (!rule) return `${path} (mimo allowlist)`;
  if (rule.strategy === 'master') {
    const a = blobAt(git, head, path);
    const b = blobAt(git, m, path);
    return a !== null && a === b ? null : `${path} (verze z masteru se po review změnila)`;
  }
  return conflicted.has(path) ? null : `${path} (bez konfliktu s masterem, ruční změna)`;
}

/**
 * Jeden krok odvození: je `commit` merge masteru do rodiče P bez ruční změny mimo to, co kapitán při konfliktu řeší?
 * BRANA-RIZ-2A: konfliktní cesty vyřešené ručně projdou, když se změny PR nezměnily (`samePrPatch`) → `via: 'same-patch'`.
 * @returns { ok: true, parent, via? } | { ok: false, reason }
 */
export function derivationStep(git, commit, opts) {
  const { base, allowlist = CONFLICT_ALLOWLIST, stavPaths = REVIEW_STAV_PATHS } = opts;
  // Port fix (T2r2 review): core has no project allowlist, so it cannot tell `strategy: 'master'` paths apart.
  // Same-patch relief therefore needs an allowlist passed explicitly by the caller (project config); otherwise fail closed.
  const samePatchAllowed = Array.isArray(opts.allowlist);
  assertBaseRef(base);
  const rl = git(['rev-list', '--parents', '-n', '1', commit], { allowFail: true });
  if (rl.code !== 0) return { ok: false, reason: `commit ${commit.slice(0, 8)} nejde přečíst` };
  const [, ...parents] = rl.stdout.trim().split(/\s+/);
  if (parents.length !== 2) return { ok: false, reason: `${commit.slice(0, 8)} není merge commit se dvěma rodiči (je to nový commit po review)` };
  const [p, m] = parents;
  const anc = git(['merge-base', '--is-ancestor', m, base], { allowFail: true });
  if (anc.code !== 0) return { ok: false, reason: `${commit.slice(0, 8)} slučuje ${m.slice(0, 8)}, což není master` };
  // Kód 1 = konflikty (strom s markery se i tak vrací v prvním poli); cokoli jiného je chyba.
  const mt = git(['merge-tree', '--write-tree', '--name-only', '-z', p, m], { allowFail: true });
  const { tree, conflicted } = parseMergeTree(mt.stdout);
  if (![0, 1].includes(mt.code) || !SHA_RE.test(tree)) return { ok: false, reason: `merge-tree ${p.slice(0, 8)} + ${m.slice(0, 8)} selhal` };
  const headTree = git(['rev-parse', `${commit}^{tree}`], { allowFail: true }).stdout.trim();
  if (!SHA_RE.test(headTree)) return { ok: false, reason: `strom ${commit.slice(0, 8)} nejde zjistit` };
  if (tree !== headTree) {
    const diff = treeDiffPaths(git, tree, headTree);
    if (diff === null) return { ok: false, reason: `rozdíl stromů ${commit.slice(0, 8)} nejde zjistit` };
    const set = new Set(conflicted);
    const checked = diff.map((path) => ({ path, why: diffNotAllowed(git, { path, m, head: commit, conflicted: set, allowlist, mergedTree: tree, stavPaths }) })).filter((c) => c.why);
    const badPaths = checked.map((c) => c.path);
    const bad = checked.map((c) => c.why);
    // POUCENI(#1823): ruční vyřešení konfliktu bralo schválení, i když změny PR zůstaly řádek po řádku stejné.
    // Uvolní jen cesty, které merge-tree hlásí jako konfliktní (ne otisky — strategie master), a jen při shodném patch-id -U0; jinak fail closed.
    const relievable = samePatchAllowed && badPaths.length > 0 && badPaths.every((path) => set.has(path) && matchRule(path, allowlist)?.strategy !== 'master');
    if (relievable && samePrPatch(git, { p, m, head: commit }).ok) return { ok: true, parent: p, via: 'same-patch' };
    if (bad.length) return { ok: false, reason: `merge ${commit.slice(0, 8)} se liší od čistého sloučení v ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` (+${bad.length - 3})` : ''} (ruční změna po review)` };
  }
  return { ok: true, parent: p };
}

/**
 * Je hlava přijatá vůči zrevidovanému SHA? `master` = ref aktuálního masteru v klonu (refs/remotes/origin/master).
 * @returns { ok: true, via: 'reviewed' | 'derived', steps, samePatchSteps? } | { ok: false, reason }
 */
export function isAcceptedHead(git, { head, reviewed, base, maxSteps = MAX_DERIVATION_STEPS, allowlist, stavPaths = REVIEW_STAV_PATHS }) {
  assertBaseRef(base);
  if (!SHA_RE.test(head ?? '') || !SHA_RE.test(reviewed ?? '')) return { ok: false, reason: 'neplatné SHA hlavy nebo review' };
  if (head === reviewed) return { ok: true, via: 'reviewed', steps: 0 };
  let cur = head;
  let samePatchSteps = 0;
  for (let step = 1; step <= maxSteps; step += 1) {
    const r = derivationStep(git, cur, { base, allowlist, stavPaths });
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.via === 'same-patch') samePatchSteps += 1;
    // `samePatchSteps` only when > 0: the result shape stays the same for existing callers (BRANA-RIZ-2A).
    if (r.parent === reviewed) return { ok: true, via: 'derived', steps: step, ...(samePatchSteps ? { samePatchSteps } : {}) };
    cur = r.parent;
  }
  return { ok: false, reason: `hlava je od zrevidovaného ${reviewed.slice(0, 8)} dál než ${maxSteps} kroků odvození` };
}

/**
 * KROK 3b: pohnul-li se master od brány jen o cesty z allowlistu (přegenerované docs, otisky), sloučený strom se od otestovaného
 * liší jen v nich — schválení tím nezastará. Compare `gatedSha...base` = změny masteru od společného základu.
 * @returns { ok: true } | { ok: false, reason }
 */
export async function masterDriftAllowed(gh, base, gatedSha, allowlist = CONFLICT_ALLOWLIST) {
  const cmp = await gh.call('GET', `/compare/${gatedSha}...${base}`);
  const files = cmp.files ?? [];
  if (files.length >= COMPARE_FILES_CAP) return { ok: false, reason: `master se změnil v ${COMPARE_FILES_CAP}+ souborech` };
  const paths = files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
  const bad = pathsOutsideAllowlist(paths, allowlist);
  if (bad.length) return { ok: false, reason: `master mezitím změnil ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` (+${bad.length - 3})` : ''}` };
  return { ok: true };
}

/**
 * Je strom `e` PŘESNĚ strom čistého sloučení `git merge-tree --write-tree v m`? (bez allowlistu: tohle je merge commit, který kapitán sám vyrobil
 * `update-branch`em — cokoli jiného je commit pushnutý po něm, SHIP-SHA-1 re-review N1.) Konflikt (kód 1) = neshoda.
 * `git` = klon bez checkoutu s objekty v, m a e.
 * @returns { ok: true } | { ok: false, reason }
 */
export function mergeTreeMatches(git, { v, m, e }) {
  const mt = git(['merge-tree', '--write-tree', '--name-only', '-z', v, m], { allowFail: true });
  const { tree } = parseMergeTree(mt.stdout);
  if (mt.code !== 0 || !SHA_RE.test(tree)) return { ok: false, reason: mt.code === 1 ? `čisté sloučení ${v.slice(0, 8)} + ${m.slice(0, 8)} má konflikt` : `merge-tree ${v.slice(0, 8)} + ${m.slice(0, 8)} selhal` };
  const eTree = git(['rev-parse', `${e}^{tree}`], { allowFail: true }).stdout.trim();
  if (!SHA_RE.test(eTree)) return { ok: false, reason: `strom ${e.slice(0, 8)} nejde zjistit` };
  return eTree === tree ? { ok: true } : { ok: false, reason: `strom ${e.slice(0, 8)} není strom čistého sloučení (liší se ${(treeDiffPaths(git, tree, eTree) ?? ['?']).slice(0, 3).join(', ')})` };
}

/**
 * DLUH-1A bod 4: smí se PR po bráně nad lokálním sloučením s `testedMaster` sloučit do masteru `now`? Jen když `now` je potomek
 * `testedMaster` a změnil VÝHRADNĚ cesty z conflict-allowlist.mjs (otisky, vygenerované docs), které PR samo nemění.
 * POUCENI(#1083): odvozená platnost brány jen pro výslovný seznam cest; cokoli jiného, výpis nečitelný nebo průnik s PR = fail closed.
 * @returns { ok: true } | { ok: false, reason }
 */
export async function testedMasterDrift(gh, n, testedMaster, now, allowlist = CONFLICT_ALLOWLIST) {
  if (!SHA_RE.test(now ?? '') || !SHA_RE.test(testedMaster ?? '')) return { ok: false, reason: 'master nejde přečíst' };
  try {
    const cmp = await gh.call('GET', `/compare/${testedMaster}...${now}`);
    if (cmp?.status !== 'ahead' || Number(cmp?.behind_by) !== 0) return { ok: false, reason: 'testovaný master není předek aktuálního' };
    const files = cmp.files ?? [];
    if (files.length === 0 || files.length >= COMPARE_FILES_CAP) return { ok: false, reason: `výpis změn masteru je ${files.length ? 'oříznutý' : 'prázdný'}` };
    const changed = new Set(files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean));
    const bad = pathsOutsideAllowlist([...changed], allowlist);
    if (bad.length) return { ok: false, reason: `master mezitím změnil ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` (+${bad.length - 3})` : ''}` };
    const mine = (await gh.paginate(`/pulls/${n}/files`)).flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
    const both = mine.filter((p) => changed.has(p));
    if (both.length) return { ok: false, reason: `master i PR mění ${both.slice(0, 3).join(', ')}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `posun masteru nejde ověřit (${String(err?.message ?? err).slice(0, 100)})` };
  }
}
