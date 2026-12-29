// Ported from <upstream> scripts/ops/lib/dispatch-work.mjs @ adc4f4b7d587f9ad49330146a7f6c59332001cf9 (UPSTREAM.md), split by candidate kind (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors, `ctx.actors`; else the project's trust.actors; empty = nobody = nothing starts); every project path / label is read from the work queue / dispatch data.
import { loadProjectConfig } from '#core/config/index.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { classifyFiles, loadGateRisk } from '#core/gate/gate-risk.mjs';
import { acceptShasOf, chatOksForHead, freshReportFor } from './head-facts.mjs';
import { startsWithMark } from '#core/protocol/tokens.mjs';

export const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
export const startsWith = (c, mark) => startsWithMark(c?.body, mark); // `mark`: a string or a list (accepts(id) of core/protocol)
export const byOwner = (c, actors) => isActor(c?.user?.login, actors);
export { byReporter, isSessionPr } from './session-bots.mjs';
export const SHA40 = /^[0-9a-f]{40}$/;

/** Trusted authors of the run: `ctx.actors`, else the project's `trust.actors`; unreadable config / none = [] (nobody; fail closed). */
export function actorsOf(ctx) {
  if (Array.isArray(ctx?.actors)) return ctx.actors;
  try { return loadProjectConfig().trust?.actors ?? []; } catch { return []; }
}

/** T5a2: session bots (trust.sessionBots) of the run - they count ONLY as the REPORT. `ctx.sessionBots`, else the project's; unreadable config / none = [] (fail closed). */
export function sessionBotsOf(ctx) {
  if (Array.isArray(ctx?.sessionBots)) return ctx.sessionBots;
  try { return loadProjectConfig().trust?.sessionBots ?? []; } catch { return []; }
}

let gateRiskCache;
export const defaultGateRisk = () => { if (gateRiskCache === undefined) { try { gateRiskCache = loadGateRisk(); } catch { gateRiskCache = null; } } return gateRiskCache; };
/**
 * Jsou VŠECHNY soubory třídy `docs` (deploy/gate-risk.json, classifyFiles)? Podklad pro Haiku (#1128). Prázdný seznam, glob v touches,
 * chyba konfigurace = false (fail closed → Sonnet). `gateRisk` = konfigurace pro testy (null = nečitelná).
 */
export function docsOnlyFiles(files, gateRisk = defaultGateRisk()) {
  if (!gateRisk) return false;
  try { return classifyFiles(files, gateRisk).kind === 'docs'; } catch { return false; }
}

/** PR, na které Routines nesahají vůbec: fork, cvičné, ignorované číslo. */
export function ignoredPr(pr, repair, repo) {
  if (pr.head?.repoFull !== repo) return 'PR z forku';
  if ((repair.ignore?.titleTags ?? []).some((t) => String(pr.title ?? '').includes(t))) return 'cvičné PR';
  if ((repair.ignore?.numbers ?? []).includes(pr.number)) return 'ignorované číslo';
  return null;
}

/**
 * A valid Chat mark (recenzent.md STEP 3 point 2 b): by an actor, starts with `## RECENZE — OK`, `chat-ok:<SHA>` for any SHA of `acceptShas` (derived head, #1004), newer than the real head (`pr.headDate`).
 */
export const hasChatOk = (pr, actors) => chatOksForHead(pr, actors).length > 0;

export { docsVerifyDone } from './head-facts.mjs'; // MODEL-USPORA-1 (moved, DISPECER-CEKA-TESTY-1 #1925)
export const docsPending = (pr, notes) => {
  const sha8 = String(pr.head?.sha ?? '').slice(0, 8);
  if (pr.docsVerifyDone === false) notes.push({ kind: 'ceka-na-docs-verify', target: pr.number, text: `PR #${pr.number}: čeká na Docs Verify ${sha8}` });
  else if (pr.prTestsDone === false) notes.push({ kind: 'ceka-na-pr-testy', target: pr.number, text: `PR #${pr.number}: čeká na PR testy ${sha8}` });
  else return false;
  return true;
};
/** Značka Recenzenta B (Sonnet): `review-model.mjs` vrátil opus → session jen zapsala `<!-- recenzent-wait:opus:<SHA> -->` (#1017). */
export const WAIT_OPUS_MARK = 'recenzent-wait:opus:';
/** Značka od vlastníka pro kteroukoli SHA z `acceptShas` → příští kandidát B jde na Opus bez ohledu na výpočet. */
export const waitOpusFor = (pr, actors) => (pr.comments ?? []).some((c) => byOwner(c, actors) && acceptShasOf(pr).some((sha) => String(c.body ?? '').includes(`<!-- ${WAIT_OPUS_MARK}${sha} -->`)));
/**
 * Fakta modelu recenze pro kandidáta B: `reviewOpus` / `reviewDuvod` ze snímku (dispatcher.mjs, chybí = Opus), `forceOpus` ze značky.
 * Se značkou dostane klíč příponu `:opus` — jinak by ho běh Sonnetu (`beze-zmeny`) zablokoval; jednou na hlavu a podnět hlídá klíč.
 */
export function reviewFacts(pr, risk, keyPart, actors) {
  if (risk === 'A') return { keyPart };
  const forceOpus = waitOpusFor(pr, actors);
  return { reviewOpus: pr.reviewOpus, reviewDuvod: pr.reviewDuvod, ...(forceOpus ? { forceOpus: true } : {}), keyPart: forceOpus ? `${keyPart}:opus` : keyPart };
}

/** REPORT pro Chat od vlastníka novější než reálná hlava — v PR, nebo v issue z Refs se SHA z `acceptShas` / odkazem na toto PR. */
export const hasFreshReport = (pr, mark, actors, sessionBots = []) => freshReportFor(pr, mark, actors, sessionBots) !== null;

export { sharedBoth } from '#core/queue/day-claim.mjs'; // DISPECER-VICE-ZA-TICK (#1235)
