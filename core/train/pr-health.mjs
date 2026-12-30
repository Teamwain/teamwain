// Ported from <upstream> scripts/release/lib/pr-health.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — conflict watcher (AE): a PR labelled ready-to-ship in conflict with the default branch. Port: `prHealthConfig(repair, train)` replaces the local-file loader, `branch` replaces `master`.
// Čisté funkce + tenká vrstva nad vloženým klientem GitHubu (ghClient z gh.mjs), vloženým notify (oznámení) a vloženým sleep.
// Volá je cli/pr-health.mjs (workflow pr-health).
//
// Pravidla (zadání běhu AE):
//   otevřené PR z tohoto repa se štítkem ready-to-ship, ne cvičné (#469 / [CVIČNÝ]) → zjistit mergeable_state
//   `unknown` (GitHub ho počítá líně)  → počkat a zeptat se znovu, nejvýš `retries`×; pořád unknown = přeskočit (příští běh)
//   `dirty`, obě strany změnily jen cesty z conflict-allowlistu se strategií master → nic (vyřeší kapitán, #2093; allowlistOnlyConflict)
//   `dirty` (konflikt)                 → + needs-rebase, − ready-to-ship, PR zpět do draftu (#1004, best effort),
//                                        komentář jednou za stav masteru (značka se SHA)
//   `behind` / `clean` / cokoli jiného → nic (větev si zaktualizuje kapitán sám)
//   nedraft PR bez ready-to-ship (a bez needs-rebase / needs-human / ship-blocked) déle než ORPHAN_MIN_AGE_MIN (30) min
//                                      → zpět do draftu + komentář jednou na hlavu (sirotek, #2097; isOrphan) — Recenzent ho vezme znovu
//   oznámení jen když tenhle běh přesunul aspoň jedno PR do needs-rebase (změna), jen čísla PR a SHA, žádné osobní údaje.
// Hlídač nikdy nesahá na obsah repa (contents: read) a nikdy štítek ready-to-ship nepřidává — ten vrací Chat.

import { prRef } from '#core/messages/pr-ref.mjs';
import { convertToDraft } from '#core/train/captain.mjs';
import { matchRule, isWorkflowPath } from '#core/merge/conflict-allowlist.mjs';
import { COMPARE_FILES_CAP } from '#core/merge/head-derivation.mjs';

/**
 * Constants from one place: the PR-repair data (`files.prRepair`, read by the CLI from the default branch) + `labels.ready` / `labels.blocked` of the release-train data.
 * @param repair  parsed PR-repair data; @param train  parsed release-train data (cfg of the train context)
 * `botBranches` = the exact branch names of bot PRs of the project data (`regenBranches`); the prefixes of bot branches (records PRs of the deploy adapter) are a parameter of `run`.
 */
export function prHealthConfig(repair, train) {
  return {
    ready: train.labels.ready,
    blocked: train.labels.blocked,
    needsRebase: repair.labels.needsRebase,
    needsHuman: repair.labels.needsHuman,
    opravarAttempts: repair.labels.opravarAttempts,
    dorovnaniAttempts: repair.labels.dorovnaniAttempts,
    ignoreTitleTags: repair.ignore.titleTags,
    ignoreNumbers: repair.ignore.numbers,
    botBranches: Array.isArray(train.regenBranches) ? train.regenBranches : [],
    retries: repair.mergeableRetry.retries,
    delayMs: repair.mergeableRetry.delayMs,
  };
}

// Značka v komentáři: podle ní se pozná, že komentář ke stejnému stavu masteru už v PR je (další běh ho nepíše znovu).
export const CONFLICT_MARK = '<!-- pr-health:conflict';

const labelNames = (pr) => (pr.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));

/** Bere hlídač tohle PR? @returns { ok: true } | { ok: false, reason } */
export function candidate(pr, cfg, repo) {
  const labels = labelNames(pr);
  if (pr.state && pr.state !== 'open') return { ok: false, reason: 'není otevřené' };
  if (!labels.includes(cfg.ready)) return { ok: false, reason: `bez štítku ${cfg.ready}` };
  return eligible(pr, cfg, repo);
}

/** Společná pravidla výběru (cvičné PR, fork) pro `candidate` i `isOrphan`. */
function eligible(pr, cfg, repo) {
  if (cfg.ignoreNumbers.includes(pr.number)) return { ok: false, reason: 'cvičné PR (číslo)' };
  if (cfg.ignoreTitleTags.some((t) => String(pr.title ?? '').includes(t))) return { ok: false, reason: 'cvičné PR (titulek)' };
  // Fork: štítky by šly, ale Dorovnání do cizí větve pushovat nemůže → nechat na člověku (kapitán fork stejně nebere).
  if (repo && pr.head?.repo?.full_name && pr.head.repo.full_name !== repo) return { ok: false, reason: 'PR z forku' };
  return { ok: true };
}

// Orphan = non-draft PR without ready-to-ship (#2097). Younger than this = the captain may be mid-run, leave it alone.
export const ORPHAN_MIN_AGE_MIN = 30;
export const ORPHAN_MARK = '<!-- pr-health:orphan';
const REFS_RE = /\bRefs\s+#\d+/i;

/**
 * Is this PR an orphan (non-draft, no ready-to-ship, nobody owns it)? Pure. Factory PRs only (`Refs #N` in the body), no bots, no practice PRs / forks, none of needs-rebase / needs-human / ship-blocked,
 * untouched for ORPHAN_MIN_AGE_MIN minutes. Port: bot branches = `cfg.botBranches` (exact names, project data `regenBranches`) + `botPrefixes` (the records branch prefix of the deploy adapter), not literals of the upstream.
 * @returns { ok: true } | { ok: false, reason }
 */
export function isOrphan(pr, cfg, repo, nowMs = Date.now(), botPrefixes = []) {
  const labels = labelNames(pr);
  if (pr.state && pr.state !== 'open') return { ok: false, reason: 'není otevřené' };
  if (pr.draft !== false) return { ok: false, reason: 'draft' };
  for (const l of [cfg.ready, cfg.needsRebase, cfg.needsHuman, cfg.blocked]) if (labels.includes(l)) return { ok: false, reason: `má štítek ${l}` };
  const e = eligible(pr, cfg, repo);
  if (!e.ok) return e;
  const ref = String(pr.head?.ref ?? '');
  if (String(pr.user?.login ?? '').endsWith('[bot]') || (cfg.botBranches ?? []).includes(ref) || botPrefixes.some((x) => x && ref.startsWith(x))) return { ok: false, reason: 'bot / otisky' };
  if (!REFS_RE.test(String(pr.body ?? ''))) return { ok: false, reason: 'bez Refs #N (není z Teamwain)' };
  const age = (nowMs - Date.parse(pr.updated_at)) / 60000;
  if (!(age >= ORPHAN_MIN_AGE_MIN)) return { ok: false, reason: `mladší než ${ORPHAN_MIN_AGE_MIN} min` };
  return { ok: true };
}

export const orphanComment = (sha) => `${ORPHAN_MARK} ${sha} -->\nPR bylo nedraft bez \`ready-to-ship\` — vráceno do draftu, Recenzent ho vezme znovu.\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`;

/** Return one orphan to draft and comment once per head. Throws when the conversion fails. @returns { commented } */
export async function draftOrphan(gh, pr) {
  const converted = await convertToDraft(gh, pr);
  if (converted !== true) throw new Error(`převod sirotka #${pr.number} do draftu se nepovedl`);
  const sha = pr.head?.sha ?? '';
  const comments = await gh.paginate(`/issues/${pr.number}/comments`);
  if (comments.some((c) => String(c.body ?? '').includes(`${ORPHAN_MARK} ${sha} -->`))) return { commented: false };
  await gh.call('POST', `/issues/${pr.number}/comments`, { body: orphanComment(sha) });
  return { commented: true };
}

/** mergeable_state → co dělat. */
export function verdictOf(state) {
  if (state === 'dirty') return 'conflict';
  if (state == null || state === 'unknown') return 'unknown';
  return 'ok';
}

export const shortSha = (sha) => String(sha ?? '').slice(0, 8);

/** `draft`: true = PR je v draftu, false = převod se nepovedl (komentář to řekne), null = nezkoušelo se (starý volající). */
export function conflictComment(masterSha, { draft = null } = {}) {
  const note = draft === false ? '\n\n⚠️ Převod PR do draftu se nepovedl — přepněte ho do draftu ručně (Recenzent bere jen draft).' : draft === true ? ' PR je zpět v draftu.' : '';
  return `${CONFLICT_MARK} ${masterSha} -->\n🔀 Konflikt s masterem (master \`${shortSha(masterSha)}\`) — Dorovnání se spustí samo; po vyřešení dá Chat štítek zpět.${note}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`;
}

// Značka doplňku „převod do draftu se nepovedl“, když komentář ke stejnému masteru už v PR je (jednou za master).
export const DRAFT_FAIL_MARK = '<!-- pr-health:draft-failed';
export const draftFailComment = (masterSha) => `${DRAFT_FAIL_MARK} ${masterSha} -->\n⚠️ Převod PR do draftu se nepovedl (master \`${shortSha(masterSha)}\`) — přepněte ho do draftu ručně (Recenzent bere jen draft).\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`;

/** Je v PR už komentář hlídače ke stejnému SHA masteru? */
export const alreadyCommented = (comments, masterSha) => comments.some((c) => String(c.body ?? '').includes(`${CONFLICT_MARK} ${masterSha} -->`));

/**
 * Zpráva do oznámení (TG-1): jeden řádek 🔴 s PR (`#N KÓD`, viz prRef; `titles` = { číslo: titulek }) a jednou „akcí“ (nic nedělejte —
 * opraví Dorovnání). SHA masteru, počty a odkaz na běh jsou jen v souhrnu běhu (`summaryDetail`), odkaz na běh jde na poslední řádek.
 */
export function summaryMessage({ moved, titles = {}, runUrl }) {
  const shown = moved.slice(0, 5).map((n) => prRef(n, titles[n])).join(', ');
  const more = moved.length > 5 ? ` a ${moved.length - 5} dalších` : '';
  return [`🔴 Konflikt s masterem: ${shown}${more} → opraví Dorovnání, nic nedělejte`, ...(runUrl ? [runUrl] : [])].join('\n');
}

export const summaryDetail = ({ moved, totalConflicts, masterSha }) => [
  `Hlídač konfliktů: ${moved.length} PR v konfliktu s masterem (${shortSha(masterSha)}) → needs-rebase, Dorovnání se spustí samo`,
  `  ${moved.map((n) => `#${n}`).join(', ')}`,
  `Celkem otevřených PR se štítkem needs-rebase: ${totalConflicts}`,
].join('\n');

/** mergeable_state jednoho PR; při `unknown` / null čeká a ptá se znovu, nejvýš `retries`×. */
export async function mergeableState(gh, n, { retries, delayMs, sleep }) {
  for (let attempt = 0; ; attempt += 1) {
    const pr = await gh.call('GET', `/pulls/${n}`);
    const state = pr?.mergeable_state ?? null;
    if (verdictOf(state) !== 'unknown' || attempt >= retries) return { state: state ?? 'unknown', asks: attempt + 1, pr };
    await sleep(delayMs);
  }
}

const SHA_RE = /^[0-9a-f]{40}$/;
const comparePaths = (cmp) => (cmp?.files ?? []).flatMap((f) => [f?.filename, f?.previous_filename].filter(Boolean));
const compareCapped = (cmp) => !Array.isArray(cmp?.files) || cmp.files.length >= COMPARE_FILES_CAP;

/**
 * Is the conflict of a `dirty` PR only in files the captain takes from the default branch (conflict allowlist, strategy `master`)? Exactly 2 GET calls: compare master...head (PR side + merge-base) and
 * compare merge-base...master (master side). A conflict can only lie in paths changed by both sides; all of them with strategy `master` and none a workflow → the captain resolves it (conflict-resolve), no needs-rebase.
 * POUCENI(#2093, upstream): every merge made ~25 PRs dirty only in one log file → lost ready-to-ship and review. Fail-safe: empty intersection, a path outside the allowlist, a workflow, ≥ COMPARE_FILES_CAP files
 * or an API error = { ok: false } (the old behaviour). Port: `allowlist` is a parameter (project data; none = the core default, empty = nothing is ever relieved). Test: __tests__/conflict-skiplog.test.mjs.
 * @returns { ok: true, paths } | { ok: false, reason }
 */
export async function allowlistOnlyConflict(gh, { masterSha, headSha, allowlist }) {
  if (!SHA_RE.test(headSha ?? '') || !SHA_RE.test(masterSha ?? '')) return { ok: false, reason: 'SHA hlavy nebo masteru chybí' };
  try {
    const prSide = await gh.call('GET', `/compare/${masterSha}...${headSha}`);
    const base = prSide?.merge_base_commit?.sha;
    if (!SHA_RE.test(base ?? '')) return { ok: false, reason: 'merge-base nejde zjistit' };
    if (compareCapped(prSide)) return { ok: false, reason: `compare PR má ${COMPARE_FILES_CAP}+ souborů nebo žádný seznam` };
    const masterSide = await gh.call('GET', `/compare/${base}...${masterSha}`);
    if (compareCapped(masterSide)) return { ok: false, reason: `compare masteru má ${COMPARE_FILES_CAP}+ souborů nebo žádný seznam` };
    const mine = new Set(comparePaths(prSide));
    const both = [...new Set(comparePaths(masterSide))].filter((p) => mine.has(p)).sort();
    if (!both.length) return { ok: false, reason: 'průnik změn je prázdný' };
    // POUCENI(#2097, upstream): only strategy `master` (log, fingerprints) is safe to leave to the captain; `generated` / `union` may hide a conflict in hand-written text, which would end as ship-blocked
    // at the captain → those go to needs-rebase (Dorovnání).
    const bad = both.filter((p) => isWorkflowPath(p) || matchRule(p, allowlist)?.strategy !== 'master');
    if (bad.length) return { ok: false, reason: `konflikt i mimo allowlist se strategií master (${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` +${bad.length - 3}` : ''})` };
    return { ok: true, paths: both };
  } catch (err) {
    return { ok: false, reason: `chyba API (${String(err?.message ?? err).slice(0, 120)})` };
  }
}

async function ensureLabel(gh, name) {
  try {
    await gh.call('GET', `/labels/${encodeURIComponent(name)}`);
  } catch (e) {
    if (e.status !== 404) throw e;
    await gh.call('POST', '/labels', { name, color: 'D93F0B', description: 'Konflikt s masterem — Routine Dorovnání ho vyřeší, pak Chat vrátí ready-to-ship' });
  }
}

/**
 * Přesun jednoho PR do needs-rebase. `pull` = PR z `/pulls` (draft, node_id): po štítcích PR zpět do draftu (#1004) — invariant
 * „nedraft = v péči kapitána, draft = pracovní stav“, jinak by nedraft bez ready-to-ship neměl vlastníka (Recenzent bere jen draft).
 * Převod je best effort: selhání jen log a věta v komentáři, štítky zůstávají. @returns { commented, draft }
 */
export async function markConflict(gh, cfg, n, masterSha, pull = null) {
  await gh.call('POST', `/issues/${n}/labels`, { labels: [cfg.needsRebase] });
  const del = await gh.raw('DELETE', `/issues/${n}/labels/${encodeURIComponent(cfg.ready)}`);
  if (!del.ok && del.status !== 404) { const e = new Error(`DELETE štítku ${cfg.ready} u #${n} → HTTP ${del.status}`); e.status = del.status; throw e; }
  let draft = null;
  if (pull) {
    try { draft = await convertToDraft(gh, pull); } catch (err) { draft = false; console.log(`#${n}: převod do draftu selhal (${String(err?.message ?? err).slice(0, 160)})`); }
  }
  const comments = await gh.paginate(`/issues/${n}/comments`);
  if (alreadyCommented(comments, masterSha)) {
    // POUCENI(#1027): komentář ke stejnému masteru už je, ale nepovedený převod do draftu musí být vidět v PR, ne jen v logu workflow.
    if (draft !== false || comments.some((c) => String(c.body ?? '').includes(`${DRAFT_FAIL_MARK} ${masterSha} -->`))) return { commented: false, draft };
    await gh.call('POST', `/issues/${n}/comments`, { body: draftFailComment(masterSha) });
    return { commented: true, draft };
  }
  await gh.call('POST', `/issues/${n}/comments`, { body: conflictComment(masterSha, { draft }) });
  return { commented: true, draft };
}

/**
 * Celý běh hlídače. @returns { masterSha, checked: [{ n, state, asks }], moved: number[], allowlisted: number[], drafted: number[], skipped: [{ n, reason }], errors: [{ n, error }], notified }
 * dryRun = jen log (nic nezapíše, nic nepošle).
 */
export async function run({ gh, cfg, branch, send, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, runUrl = '', dryRun = false, now = Date.now, allowlist, botPrefixes = [] }) {
  if (typeof branch !== 'string' || !branch) throw new Error('chybí výchozí větev (branch)');
  const masterSha = (await gh.call('GET', `/branches/${encodeURIComponent(branch)}`))?.commit?.sha;
  if (!/^[0-9a-f]{40}$/.test(masterSha ?? '')) throw new Error('SHA masteru se nepodařilo zjistit');
  const open = await gh.paginate('/pulls?state=open');
  const result = { masterSha, checked: [], moved: [], allowlisted: [], drafted: [], skipped: [], errors: [], notified: false };
  const alreadyRebase = open.filter((p) => labelNames(p).includes(cfg.needsRebase)).map((p) => p.number);
  let labelReady = false;
  for (const pr of open.sort((a, b) => a.number - b.number)) {
    const c = candidate(pr, cfg, gh.repo);
    if (!c.ok) { if (labelNames(pr).includes(cfg.ready)) result.skipped.push({ n: pr.number, reason: c.reason }); continue; }
    try {
      const { state, asks, pr: fresh } = await mergeableState(gh, pr.number, { retries: cfg.retries, delayMs: cfg.delayMs, sleep });
      result.checked.push({ n: pr.number, state, asks });
      const v = verdictOf(state);
      if (v === 'unknown') { log(`#${pr.number}: mergeable_state pořád unknown po ${asks} dotazech → přeskočeno (příští běh)`); continue; }
      if (v === 'ok') { log(`#${pr.number}: ${state} → nic`); continue; }
      const only = await allowlistOnlyConflict(gh, { masterSha, headSha: fresh?.head?.sha ?? pr.head?.sha, allowlist });
      if (only.ok) { log(`#${pr.number}: konflikt jen v allowlistu (${only.paths.join(', ')}) → vyřeší kapitán`); result.allowlisted.push(pr.number); continue; }
      log(`#${pr.number}: ${only.reason} → needs-rebase`);
      if (dryRun) { log(`#${pr.number}: dirty → (dry-run) by šlo do ${cfg.needsRebase}`); result.moved.push(pr.number); continue; }
      if (!labelReady) { await ensureLabel(gh, cfg.needsRebase); labelReady = true; }
      const { commented, draft } = await markConflict(gh, cfg, pr.number, masterSha, pr);
      log(`#${pr.number}: dirty → ${cfg.needsRebase}, ${cfg.ready} sundán${draft === true ? ', draft' : draft === false ? ', převod do draftu selhal' : ''}${commented ? ', komentář' : ', komentář už byl (stejný master)'}`);
      result.moved.push(pr.number);
    } catch (e) {
      log(`::warning::#${pr.number}: ${e.message}`);
      result.errors.push({ n: pr.number, error: e.message });
    }
  }
  // `botPrefixes: null` = the records prefix could not be read (the deploy adapter failed): bots cannot be told from factory PRs, so no orphan is touched (fail closed).
  for (const pr of botPrefixes === null ? [] : open) {
    if (!isOrphan(pr, cfg, gh.repo, now(), botPrefixes).ok) continue;
    if (dryRun) { log(`#${pr.number}: sirotek (nedraft bez ${cfg.ready}) → (dry-run) by šel do draftu`); continue; }
    try {
      const { commented } = await draftOrphan(gh, pr);
      log(`#${pr.number}: sirotek → draft${commented ? ', komentář' : ', komentář už byl (stejná hlava)'}`);
      result.drafted.push(pr.number);
    } catch (e) {
      log(`::warning::#${pr.number}: ${e.message}`);
      result.errors.push({ n: pr.number, error: e.message });
    }
  }
  if (result.moved.length && !dryRun) {
    const total = new Set([...alreadyRebase, ...result.moved]).size;
    const titles = Object.fromEntries(open.map((p) => [p.number, p.title]));
    await send(summaryMessage({ moved: result.moved, titles, runUrl }), { detail: summaryDetail({ moved: result.moved, totalConflicts: total, masterSha }) });
    result.notified = true;
  } else {
    log(`Hlídač konfliktů: ${result.moved.length ? `(dry-run) ${result.moved.length} PR v konfliktu` : 'žádné nové PR v konfliktu'} → oznámení se neposílá.`);
  }
  return result;
}
