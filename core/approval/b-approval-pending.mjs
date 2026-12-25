// Ported from <upstream> scripts/release/lib/b-approval-pending.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/b-approval-pending.mjs — SHIP-B-SLOTY-1: čeká na PR platná žádost kapitána? (vyčleněno z b-approval.mjs kvůli limitu 350 řádků)
// Docs: docs/platform/release-train.md § 2.4d.

import { translator, isLanguage, LEGACY_LANGUAGE } from '#core/i18n/index.mjs';
import { B_CREATOR, B_TTL_MS, PENDING_RE, latestOf, settledSince, approvedChain, bApprovalChainOk, chainVetoReason, vetoReason } from './b-approval.mjs';

/**
 * SHIP-B-SLOTY-1: čeká na hlavě PR platná žádost kapitána, takže se PR do nové zprávy znovu nedává (bez spamu při 4 slotech denně)?
 * Nejnovější status kontextu je pending od github-actions[bot] s čitelným popisem (`r= t= n= x=`), vydaný nejvýš před 24 h (z `t`, ne z created_at),
 * ne z budoucnosti a od `t` nevznikl terminální status. `statuses` = celý výpis hlavy (nejnovější první). Otisk se tu neověřuje (nonce zná jen zpráva):
 * pending podvržený workflow z PR by nanejvýš potlačil zprávu o PR autora a nic neschválil — schválení drží `ok=` ověřený ve `verify`.
 */
export function hasLivePending(statuses, { now = Date.now() } = {}) {
  const latest = latestOf(statuses);
  if (latest?.state !== 'pending' || latest.creator?.login !== B_CREATOR) return false;
  const d = PENDING_RE.exec(String(latest.description ?? ''));
  if (!d) return false;
  const issued = Number(d[2]) * 1000;
  if (now - issued > B_TTL_MS || issued - now > 5 * 60 * 1000) return false;
  return !settledSince(statuses, issued);
}

/** SHIP-B-SLOTY-1: patří PR do nové zprávy? Ano, když nemá platnou čekající žádost, nebo když kapitána pustil člověk ručně (`manual`). */
export const needsRequest = (statuses, { manual = false, now = Date.now() } = {}) => manual || !hasLivePending(statuses, { now });

/**
 * SHIP-TAP-HOURLY-0: PR pro `riskb` plánu — jen ta, která žádost opravdu potřebují (hosted `b_request` se pak nespouští pro zprávu, která by neodešla).
 * `prs` = [{ number, head }]; `statusesOf(head)` = celý výpis statusů hlavy (async). Ruční běh vrací vše (schvalovatel žádost chce teď). Chyba čtení statusů
 * = PR ZŮSTÁVÁ (radši zpráva navíc než PR bez žádosti, stejně jako captain-b-approval.mjs); schválení tím nic nezískává, drží ho `ok=` ve `verify`.
 */
export async function filterNeedsRequest(prs, { manual = false, statusesOf, now = Date.now() } = {}) {
  if (manual) return [...prs];
  const kept = [];
  for (const pr of prs) {
    let live = false;
    try {
      const statuses = await statusesOf(pr.head);
      // VETO-B2-1 (#1013): hlava s vetem (b-reject / Zamítnout) žádost nedostane — schválit ji nejde, jinak by šla do každého slotu.
      live = hasLivePending(statuses, { now }) || Boolean(vetoReason(statuses));
    } catch { /* nečitelné statusy = žádost chybí */ }
    if (!live) kept.push(pr);
  }
  return kept;
}

/**
 * SHIP-B-SLOTY-1: je tohle ruční spuštění kapitána (workflow_dispatch, source=manual nebo bez něj)? Ruční běh žádost pošle znovu i pro PR s platnou
 * žádostí (schvalovatel ji chce teď); timer a cron ne. `eventName` = GITHUB_EVENT_NAME, `inputs` = vstupy dispatche ze souboru události (reusable workflow
 * dědí událost volajícího, takže release-b-request.yml nepotřebuje nový vstup).
 */
export const isManualRun = (eventName, inputs = {}) => eventName === 'workflow_dispatch' && (inputs.source || 'manual') === 'manual';

/**
 * B-TAP-FIX-2 (viditelnost): PR s rizikem B, které `b_request` do zprávy nezařadil, a proč. Jedna tichá zpráva (první řádek ✅, žádné 🟡/🔴 → bez zvuku)
 * jen při ručním běhu; timer a cron důvody nechají v souhrnu běhu. `skipped` = [{ n, reason }]; prázdné = prázdný řetězec (nic se neposílá).
 */
export function skippedMessage(skipped, { manual = false, lang } = {}) {
  if (!manual || !skipped?.length) return '';
  const tr = translator(isLanguage(lang) ? lang : LEGACY_LANGUAGE);
  return skipped.map(({ n, reason }) => tr('approval.skipped.line', { n: Number(n), reason: String(reason).replace(/\s+/g, ' ').slice(0, 160) })).join('\n');
}

/**
 * B-TAP-FIX-2: platí klepnutí pro hlavu `sha` stejně jako ve `verify`? Hlava sama a její předci přes ČISTÉ merge masteru (`approvedChain`) projdou
 * `bApprovalChainOk` (success od kapitána s platným otiskem, veto kdekoli v řetězu = ne). Konfliktně vyřešený merge řetěz přeruší → false → PR dostane novou žádost, ne smyčku.
 */
export async function tapStillValid({ gh, git, key, n, sha, base, allowlist, stavPaths }) {
  return bApprovalChainOk(gh, { key, n, chain: approvedChain(git, sha, { base, allowlist, stavPaths }) });
}

/** VETO-B2-1 (#1013): veto on the head or anywhere in the chain (`approvedChain`) → reason; a PR with a veto gets no tap request. */
export const chainVeto = ({ gh, git, sha, base, allowlist, stavPaths }) => chainVetoReason(gh, approvedChain(git, sha, { base, allowlist, stavPaths }));
