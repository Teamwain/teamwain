// Ported from <upstream> scripts/release/lib/pr-risk.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// scripts/release/lib/pr-risk.mjs — SHIP-SHA-1 KROK 2: riziko A/B spočítá kapitán z diffu PR, ne z titulku, štítků ani popisu.
//
// Klasifikátor je `classifyRisk` ze scripts/ops/lib/risk.mjs z MASTERU (plán se checkoutuje z masteru; kód PR se nikdy nespouští).
// Po #605 (SEC-GATE-1) čte `classifyRisk` i OBSAH souborů (endpointy, peníze): dostane čtečky
//   readFile(cesta) = obsah souboru v hlavě PR (jako `git show <head.sha>:<cesta>`), null = soubor tam není,
//   readBase(cesta) = obsah v merge-base (`git show <merge-base>:<cesta>`), null = tam nebyl,
// nikdy obsah pracovního stromu. Plán běží na řídicím runneru a objekty PR tam zpracovávat nesmí, proto se obsah čte
// přes GitHub API (`contents?ref=<sha>`), předem a sync čtečky jen vracejí, co se načetlo. Cokoli nenačtené = chyba čtení = B (fail closed).
// Před #605 `classifyRisk` čtečky ignoruje a riziko je jen podle cest.
//
// Čisté funkce + funkce nad vloženým klientem GitHubu (testy: __tests__/review-record.test.mjs).

import { classifyRisk, contentCandidates, loadRisk } from '#core/risk/risk.mjs';
import { weakeningFindings } from './test-weakening.mjs';

// Obsah se předem načítá jen pro zdrojáky (jiné soubory endpoint nenesou); víc než CAP souborů → zbytek se nenačte → B.
// `.astro`: SSR stránky webu nesou endpointy a `contentScope` z #622 obsahuje the project pages glob — bez něj by byla každá falešné B.
const CODE_FILE = /\.(?:[cm]?[jt]sx?|astro)$/;
export const RISK_PREFETCH_CAP = 60;
// /pulls/N/files vrací nejvýš 3000 souborů; víc (nebo přesně tolik) = seznam může být neúplný = B.
export const PR_FILES_CAP = 3000;

const contentsPath = (p) => `/contents/${p.split('/').map(encodeURIComponent).join('/')}`;

/** Obsah souboru v `ref`: text, null (404 = soubor tam není), jinak výjimka (velký soubor, chyba API → B). */
async function fetchText(gh, path, ref) {
  const r = await gh.raw('GET', `${contentsPath(path)}?ref=${ref}`);
  if (r.status === 404) return null;
  if (r.status !== 200 || Array.isArray(r.data) || r.data?.encoding !== 'base64' || typeof r.data.content !== 'string') {
    throw new Error(`obsah ${path} nejde přečíst (HTTP ${r.status})`);
  }
  return Buffer.from(r.data.content, 'base64').toString('utf8');
}

const settle = async (fn) => { try { return { value: await fn() }; } catch (error) { return { error }; } };

/** Čtečky pro classifyRisk: předem načtený obsah z hlavy PR a z merge-base (B-TAP-FIX-2: base i pro soubory, které v hlavě jsou — classifyRisk ho čte k porovnání endpointů). */
export async function prefetchReaders(gh, { files, headSha, baseSha, cap = RISK_PREFETCH_CAP, riskConfig = null }) {
  const head = new Map();
  const base = new Map();
  // B-TAP-FIX-2 (review #740): base jen tam, kde ho classifyRisk čte — soubor v rozsahu contentScope, jehož hlava endpoint NEMÁ (s endpointem v hlavě je B hotové
  // dřív, než by se base četl). Bez pravidel obsahu v konfiguraci (starší volající) se base čte konzervativně pro všechny zdrojáky.
  const b = riskConfig?.b;
  const patterns = Array.isArray(b?.contentPatterns) ? b.contentPatterns.flatMap((re) => { try { return [new RegExp(re)]; } catch { return []; } }) : null;
  const needsBase = (f, h) => {
    if (!patterns) return true;
    if (!contentCandidates([f], riskConfig).length) return false;
    return !(typeof h.value === 'string' && patterns.some((re) => re.test(h.value)));
  };
  for (const f of [...new Set(files)].filter((x) => CODE_FILE.test(x)).slice(0, cap)) {
    head.set(f, await settle(() => fetchText(gh, f, headSha)));
    // POUCENI(#739): base jen pro soubory chybějící v hlavě nestačil — classifyRisk volá readBase i pro existující soubor → výjimka „původní obsah nebyl načten“ (#723). Test: pr-risk.test.mjs.
    if (baseSha && needsBase(f, head.get(f))) base.set(f, await settle(() => fetchText(gh, f, baseSha)));
  }
  const reader = (map, what) => (p) => {
    const hit = map.get(p);
    if (!hit) throw new Error(`${what} ${p} nebyl načten`);
    if (hit.error) throw hit.error;
    return hit.value;
  };
  return { readFile: reader(head, 'obsah v hlavě PR'), readBase: baseSha ? reader(base, 'původní obsah') : undefined };
}

/**
 * BRANA-D3-1 (hole D3): test weakening from the `patch` fields of the already loaded `/pulls/N/files` and the commits of the already loaded `/compare` (no extra API call).
 * `b.testWeakening.mode`: `shadow` = risk unchanged, findings only in `result.shadow.testWeakening`; `enforce` = B with reason
 * "oslabení testů: …" (missing patch = finding → B, fail closed); otherwise (key missing / unknown value) the check does not run.
 * A failing check never softens the classifier result (shadow = unchanged, enforce = B).
 */
export function applyTestWeakening(result, pf, riskConfig, commitMessages = []) {
  const mode = riskConfig?.b?.testWeakening?.mode;
  if (mode !== 'shadow' && mode !== 'enforce') return result;
  let messages;
  try {
    const files = pf.map((f) => ({ path: f.filename, previousPath: f.previous_filename, status: f.status, changes: f.changes, patch: f.patch }));
    messages = weakeningFindings({ files, commitMessages }).map((f) => f.message);
  } catch (err) {
    if (mode === 'shadow') return result;
    messages = [`kontrola selhala: ${String(err?.message ?? err).slice(0, 120)}`];
  }
  if (!messages.length) return result;
  if (mode === 'shadow') return { ...result, shadow: { ...(result.shadow ?? {}), testWeakening: messages } };
  return { ...result, level: 'B', reasons: [`oslabení testů: ${messages.join('; ').slice(0, 300)}`, ...(result.reasons ?? [])] };
}

/** BRANA-D3-2: captain log line with the shadow test-weakening findings (null = nothing to print). Text only, no decision change. */
export function shadowLine(n, risk) {
  const found = risk?.shadow?.testWeakening;
  if (!Array.isArray(found) || !found.length) return null;
  return `ℹ️ stín D3 #${n}: ${found.join('; ').slice(0, 300)}`;
}

/**
 * Riziko jednoho PR z jeho diffu. Chyba čehokoli = B (fail closed).
 * `pull` = odpověď GET /pulls/N (číslo, head.sha, base.ref); `riskConfig` = obsah deploy/risk.json (null = chyba načtení → B).
 * @returns { level: 'A' | 'B', reasons: string[] }
 */
export async function computePrRisk(gh, pull, { riskConfig, classify = classifyRisk } = {}) {
  try {
    const pf = await gh.paginate(`/pulls/${pull.number}/files`);
    if (pf.length >= PR_FILES_CAP) return { level: 'B', reasons: [`PR mění ${PR_FILES_CAP}+ souborů, seznam může být neúplný (fail closed)`] };
    const files = [...new Set(pf.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean))];
    const cmp = await gh.call('GET', `/compare/${pull.base.ref}...${pull.head.sha}`);
    const readers = await prefetchReaders(gh, { files, headSha: pull.head.sha, baseSha: cmp.merge_base_commit?.sha, riskConfig });
    const commitMessages = (cmp.commits ?? []).map((c) => c?.commit?.message ?? '');
    return applyTestWeakening(classify(files, riskConfig, readers), pf, riskConfig, commitMessages);
  } catch (err) {
    return { level: 'B', reasons: [`riziko nešlo spočítat: ${String(err?.message ?? err).slice(0, 160)} (fail closed)`] };
  }
}

/** Konfigurace rizika z masteru; chyba čtení = null (classifyRisk to vyhodnotí jako B). */
export function loadRiskConfig(load = loadRisk) {
  try { return load(); } catch { return null; }
}

/** Krátký štítek rizika do řádku plánu. */
export const riskTag = (pr) => `riziko ${pr.risk === 'A' ? 'A' : 'B'}`;

/**
 * `riskB.requireTap` (SHIP-SHA-1): PR s rizikem B se do slotů ani dávky nedostane, odloží se s důvodem „čeká na schválení B“.
 * SHIP-B-1: výjimka pro PR, které už vlastník odklepl přes kanál schvalování (`bApproved`, nápověda z commit statusu; platnost s klíčem ověří až job verify).
 * Odložená PR (`kind: 'risk-b'`) jsou kandidáti na žádost o klepnutí (release-captain.yml › b_request). Bez příznaku nic nefiltruje.
 * PR bez spočítaného rizika = B (fail closed).
 * VETO-B2-4 (#1009, jen režim `veto`, lib/b-veto.mjs): `bVetoHint` (podpis Recenzenta po `nb`, nápověda — přijetí ověří verify) → slot;
 * `vetoWait` (čeká na podpis / lhůtu nebo vetováno) → odloženo s `kind: 'veto-wait'`, do `riskb` (žádost o klepnutí) nejde.
 * @returns { kept, deferred }
 */
export function applyRiskGate(prs, cfg) {
  if (cfg.riskB?.requireTap !== true) return { kept: prs, deferred: [] };
  const kept = [];
  const deferred = [];
  for (const p of prs) {
    if (p.risk === 'A' || p.bApproved === true || p.bVetoHint === true) { kept.push(p); continue; }
    if (typeof p.vetoWait === 'string') { deferred.push({ ...p, kind: 'veto-wait', reason: `čeká na veto B2 (${p.vetoWait.slice(0, 120)})` }); continue; }
    deferred.push({ ...p, kind: 'risk-b', reason: `čeká na schválení B (${(p.riskReasons?.[0] ?? 'riziko B').slice(0, 120)})` });
  }
  return { kept, deferred };
}

/** Řádek do souhrnu běhu: riziko z diffu u PR, která kapitán zpracoval. Prázdný řetězec, když není co hlásit. */
export function riskDetail(results, risk) {
  const rows = (results ?? []).filter((r) => r?.n && risk?.[r.n]).map((r) => `#${r.n} ${risk[r.n]}`);
  return rows.length ? `Riziko podle diffu (kapitán, ne podle titulku): ${rows.join(', ')}` : '';
}

/**
 * Brána rizika v jobu `verify` (SHIP-SHA-1, review Chatu #625 bod 3): riziko se přepočítá nad OVĚŘENÝM SHA, ne nad hlavou, kterou viděl plán.
 * Push H2 s novým štítkem by jinak prošel s rizikem z H1 a obešel `requireTap`.
 *   • `risk` = přepočtené riziko nad ověřeným SHA ({ level, reasons }),
 *   • `planRisk` = riziko z plánu pro toto PR ('A' | 'B' | undefined = plán PR neviděl),
 *   • riziko jiné než v plánu → odložit (PR se vezme v dalším běhu s čerstvým plánem),
 *   • `riskB.requireTap` a riziko B → odložit („čeká na schválení B“), jako v plánu; SHIP-B-1: kromě `tapApproved` (success status
 *     `release-train/b-approval` s platným otiskem na přesné hlavě, lib/b-approval.mjs).
 * @returns { ok: true } | { ok: false, reason }
 */
export function riskGate({ risk, planRisk, requireTap, tapApproved = false }) {
  const level = risk?.level === 'A' ? 'A' : 'B';
  if (planRisk !== undefined && planRisk !== level) return { ok: false, reason: `odloženo (riziko se po plánu změnilo: plán ${planRisk}, ověřené SHA ${level}; ${(risk?.reasons?.[0] ?? '').slice(0, 100)})` };
  if (requireTap === true && level !== 'A' && tapApproved !== true) return { ok: false, reason: `odloženo (čeká na schválení B: ${(risk?.reasons?.[0] ?? 'riziko B').slice(0, 120)})` };
  return { ok: true };
}
