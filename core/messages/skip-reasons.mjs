// Ported from <upstream> scripts/release/lib/notify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: crash / review skip reasons, `shortWhy`, `deferWhy`.
import { msg } from './lang.mjs';
// Texts only (pure functions). NOT ported here: sending (channel, retries, quiet hours), the channel redaction, `factory-events` — they belong to the adapter notify (T2f).

/**
 * Důvody `skipped`, které znamenají SPADLÝ běh (kapitán / schvalování / dávka nedoběhly) — nesmí mlčet (TG-1, review #611).
 * Ostatní `skipped` (PR zavřené, štítek sundán, základ není master…) zůstávají jen v souhrnu běhu.
 * Jedno místo pro captain-report.mjs, batch-report.mjs, workflows-approval.mjs i batch-prepare.mjs — nový text důvodu přidej sem + do testu.
 */
export const CRASH_SKIP_REASONS = [
  'nezpracováno (běh skončil dřív)',
  'nezpracováno (cesta „workflow“ nedoběhla)',
  'zprávu se schválením nešlo doručit',
  'dávka nedoběhla',
  'sestavení dávky selhalo',
];
export const isCrashSkip = (r) => r?.status === 'skipped' && CRASH_SKIP_REASONS.some((x) => String(r.reason ?? '').startsWith(x));
// SHIP-SHA-1: PR odmítnuté kontrolou vazby review na SHA (hlava se po review změnila). Důvod výsledku začíná touto větou; kapitán PR sundal
// štítek ready-to-ship a přidal komentář, do kanálu oznámení jde jedna 🟡 řádka se souhrnem (tokeny bota jsou jen v jobech souhrnu, ne v příběhu PR).
export const REVIEW_CHANGED_REASON = 'změněno po review';
export const isReviewChanged = (r) => r?.status === 'skipped' && String(r.reason ?? '').startsWith(REVIEW_CHANGED_REASON);
// The REASON constants stay `cs`: they are matched against the reasons the train writes (T7k); only the notification lines are translated.
export const reviewChangedLine = (ref, lang) => msg(lang)('messages.skip.reviewChanged', { ref });
// Druhý druh odmítnutí: záznam review chybí nebo je neplatný (migrace po SHIP-SHA-1, štítek mimo review-record.yml). Vlastní text, ne „změněno po review“.
export const REVIEW_MISSING_REASON = 'chybí záznam review';
export const isReviewMissing = (r) => r?.status === 'skipped' && String(r.reason ?? '').startsWith(REVIEW_MISSING_REASON);
export const reviewMissingLine = (ref, lang) => msg(lang)('messages.skip.reviewMissing', { ref });

/** `🔴 N PR nezpracováno (běh spadl) → …` (`messages.skip.crash`), nebo null, když nic nespadlo. */
export const crashLine = (results, lang) => { const n = results.filter(isCrashSkip).length; return n ? msg(lang)('messages.skip.crash', { n }) : null; };

// Důvod bez technických podrobností: do řádku zprávy jen krátká věta, plný důvod jde do souhrnu běhu.
export const shortWhy = (reason, lang) => {
  const r = String(reason ?? '');
  const tr = msg(lang);
  if (/konflikt/i.test(r)) return tr('messages.skip.why.conflict');
  if (/brán/i.test(r)) return tr('messages.skip.why.gate');
  return tr('messages.skip.why.blocked');
};

// VLAK-DROBNE-1 (9): u odložených PR (cesta „workflow“) jedna krátká věta proč, plný důvod jde do souhrnu běhu.
export const deferWhy = (reason, lang) => {
  const r = String(reason ?? '');
  const tr = msg(lang);
  if (/master se během čekání/.test(r)) return tr('messages.skip.defer.masterMoved');
  if (/není připravená|environment|token .* nemá právo/i.test(r)) return tr('messages.skip.defer.notSetUp');
  if (/nejvýš \d+ PR se změnou workflow/.test(r)) return tr('messages.skip.defer.otherWorkflowPr');
  return tr('messages.skip.defer.workflow');
};

