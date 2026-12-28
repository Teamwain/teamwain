// Ported from <upstream> scripts/release/lib/b-veto-merge.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/b-veto-merge.mjs — VETO-B2-5 (#1010): kontrola veta TĚSNĚ před `PUT …/merge` (captain-finish, batch-finish).
// Mezi `verify` a sloučením leží příprava a brána (desítky minut); `/veto_N` vlastníka v té době zapíše server do `release-train/b-reject`
// na podepsanou SHA. Tady se znovu čte stav ověřené hlavy a jejího řetězu merge commitů kapitána (1. rodič dvourodičového commitu).
// 🔴 FAIL CLOSED: cokoli nečitelné (statusy, řetěz, timeline, štítky, `resolved`, konfigurace) = nesloučit (quiet → PR počká na příští běh).
// Bez HMAC klíče, bez výstupu `verify`, bez změny workflow — jen čtení REST přes vložený klient (testy: __tests__/b-veto-merge.test.mjs).

import { checkSigned, rejectSeen, parseSigned, epochOf, RECENZENT_CONTEXT } from './recenzent-sign.mjs';
import { fetchVetoInputs, headEventSeen } from './b-veto.mjs';
import { vetoMode } from './veto-paths.mjs';
import { vetoReason } from './b-approval-ok.mjs';
import { MAX_DERIVATION_STEPS } from '#core/merge/head-derivation.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
/** Štítek, který dává Zamítnout (kanál schvalování) (b-approval.mjs › rejectPr); v konfiguraci klíč nemá. */
export const NEEDS_HUMAN_LABEL = 'needs-human';
export const UNREADABLE_REASON = 'veto nejde ověřit — PR počká na příští běh';
export const VETO_BLOCK_REASON = 'veto vlastníka — 🚫 zapsáno na hlavu';
export const RESOLVED_REASON = 'konflikt vyřešil kapitán — podpis neplatí pro nový strom';

const quiet = (reason) => ({ ok: false, quiet: true, reason });
const block = (reason) => ({ ok: false, block: true, reason });

/**
 * Řetěz hlavy: `[sha, rodič1, …]` — dokud je commit dvourodičový (merge masteru kapitánem), pokračuje 1. rodičem; nejvýš `maxSteps` kroků.
 * Chyba čtení, neplatná SHA nebo výpis rodičů, který není pole = výjimka (volající = nesloučit).
 */
export async function headChain(gh, sha, { maxSteps = MAX_DERIVATION_STEPS } = {}) {
  if (!SHA_RE.test(sha ?? '')) throw new Error('neplatná SHA hlavy');
  const chain = [sha];
  let cur = sha;
  for (let i = 0; i < maxSteps; i += 1) {
    const commit = await gh.call('GET', `/commits/${cur}`);
    if (!Array.isArray(commit?.parents)) throw new Error(`commit ${cur.slice(0, 8)} nemá čitelné rodiče`);
    if (commit.parents.length !== 2) break;
    const p = commit.parents[0]?.sha;
    if (!SHA_RE.test(p ?? '')) throw new Error(`commit ${cur.slice(0, 8)} má neplatného 1. rodiče`);
    chain.push(p);
    cur = p;
  }
  return chain;
}

/** Nese výpis podpis veta (success v RECENZENT_CONTEXT s popisem tagu `veto`)? Platnost podpisu tu nerozhoduje — jen že PR MOHL jít vetem. */
const carriesVetoSignature = (statuses) => statuses.some((s) => s?.context === RECENZENT_CONTEXT && s?.state === 'success' && parseSigned(s?.description)?.tag === 'veto');

const signParams = (cfg, { repo, n, sha, now }) => ({
  repo, n, sha, now,
  publicKey: cfg?.riskB?.recenzent?.publicKey,
  maxAgeDays: cfg?.riskB?.recenzent?.maxAgeDays,
  vetoMin: cfg?.riskB?.vetoMin,
});

/**
 * Smí kapitán PR sloučit z pohledu veta? Volá se po kontrole hlavy a `testedMaster`, těsně před `PUT …/merge`.
 * Pořadí: (1) řetěz hlavy → statusy každé SHA (strict, všechny stránky) → `b-reject` / Zamítnout kdekoli = `block`;
 * (2) nese-li některá SHA řetězu podpis veta → režim `veto`, `checkSigned` OK (přesně `repo` = `gh.repo`), `now ≥ nb`, `resolved` prázdné,
 *     štítky čerstvě (`ready-to-ship` ano, `ship-blocked` / `needs-human` ne), timeline od `t − 300` bez události hlavy;
 * (3) bez podpisu → ok (klepnutí / riziko A už ověřil `verify`).
 * @param resolved pole souborů, kde kapitán vyřešil konflikt (`[]` = žádný); cokoli jiného = nečitelné.
 * @returns {{ ok: true, reason: string } | { ok: false, quiet?: true, block?: true, reason: string }}
 */
export async function vetoStillOpen(gh, { n, sha, cfg, repo, now = new Date(), resolved } = {}) {
  try {
    if (!Number.isSafeInteger(n) || n <= 0 || !SHA_RE.test(sha ?? '')) return quiet(UNREADABLE_REASON);
    // POUCENI(#1010): po update-branch je ověřená hlava 1. rodič merge commitu kapitána → `/veto` (a podpis) leží o krok níž; čteme celý
    // řetěz 1. rodičů (víc SHA = víc kontrol). `b-reject` v JAKÉMKOLI stavu a od kohokoli (i success, i cvičení) = veto, v obou režimech.
    // Test: __tests__/b-veto-merge.test.mjs (b-reject na 1. rodiči / samotný success / 2. stránka).
    const chain = await headChain(gh, sha);
    const byHead = [];
    for (const s of chain) {
      const statuses = await gh.paginate(`/commits/${s}/statuses`, { strict: true });
      if (!Array.isArray(statuses)) return quiet(UNREADABLE_REASON);
      if (rejectSeen(statuses) || vetoReason(statuses)) return block(`${VETO_BLOCK_REASON} (${s.slice(0, 8)})`);
      byHead.push({ sha: s, statuses });
    }
    const signedHeads = byHead.filter((h) => carriesVetoSignature(h.statuses));
    if (!signedHeads.length) return { ok: true, reason: 'bez podpisu veta (klepnutí / riziko A ověřil verify)' };

    // POUCENI(#1010): PR s podpisem veta (i neplatným — mohl jít vetem) se sloučí jen při všech podmínkách #1014 současně; vyřešený
    // konflikt kapitánem = nový strom, který Recenzent neviděl → podpis neplatí. Neplatný podpis / jiné `repo` / před `nb` = nesloučit.
    // Test: __tests__/b-veto-merge.test.mjs (repo, nb, režim, resolved, štítky, timeline).
    if (vetoMode(cfg) !== 'veto') return quiet('podpis veta na hlavě, ale režim není `veto` — nesloučí se');
    let c = null;
    let signedSha = null;
    for (const h of signedHeads) {
      const r = checkSigned(h.statuses, signParams(cfg, { repo, n, sha: h.sha, now }));
      if (r.ok) { c = r; signedSha = h.sha; break; }
    }
    if (!c) return quiet('podpis veta na hlavě neplatí (klíč, repo, PR, SHA nebo stáří) — nesloučí se');
    const nowS = epochOf(now);
    if (!(nowS >= c.nb)) return quiet('lhůta na veto ještě běží — PR počká na příští běh');
    if (!Array.isArray(resolved)) return quiet(`${UNREADABLE_REASON} (seznam vyřešených konfliktů je nečitelný)`);
    if (resolved.length) return quiet(RESOLVED_REASON);

    const pull = await gh.call('GET', `/pulls/${n}`);
    if (pull?.state !== 'open' || !Array.isArray(pull?.labels)) return quiet(UNREADABLE_REASON);
    const labels = pull.labels.map((l) => l?.name);
    const blockedLabel = cfg?.labels?.blocked;
    const readyLabel = cfg?.labels?.ready;
    if (typeof blockedLabel !== 'string' || typeof readyLabel !== 'string') return quiet(UNREADABLE_REASON);
    const stop = [blockedLabel, NEEDS_HUMAN_LABEL].filter((x) => labels.includes(x));
    if (stop.length) return block(`na PR je štítek ${stop.map((x) => `\`${x}\``).join(' a ')} (přidán po verify)`);
    if (!labels.includes(readyLabel)) return quiet(`štítek \`${readyLabel}\` byl sundán — nesloučí se`);

    const fresh = await fetchVetoInputs(gh, { n, sha: signedSha });
    if (rejectSeen(fresh.statuses) || vetoReason(fresh.statuses)) return block(`${VETO_BLOCK_REASON} (${signedSha.slice(0, 8)})`);
    if (headEventSeen(fresh.events, { t: c.t })) return block('hlava se od podpisu Recenzenta měnila (timeline)');
    return { ok: true, reason: 'veto: podpis platí, lhůta uplynula, bez veta' };
  } catch {
    return quiet(UNREADABLE_REASON);
  }
}

/** `RESOLVED` z prepare (captain-finish): prázdné = `[]`, JSON pole řetězců = pole, chybějící nebo cokoli jiného = `null` (nečitelné). */
export function parseResolvedStrict(raw) {
  if (raw === '') return [];
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
  } catch { return null; }
}
