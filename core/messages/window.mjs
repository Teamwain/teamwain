// Ported from <upstream> scripts/release/lib/notify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: `windowLabel`, `windowMessage`, `shipWorkflowsMessage`.
// Texts only (pure functions). NOT ported here: sending (channel, retries, quiet hours), the channel redaction, `factory-events` — they belong to the adapter notify (T2f).

import { wNameTime } from '#core/train/window.mjs';
import { prRef, clip } from './pr-ref.mjs';
import { msg } from './lang.mjs';

const WINDOW_LABEL = { noon: '12:00', evening: '20:00', morning: '07:00' };
// OKNA-NASAZENI-DEN (#1325): okno nasazení wHHMM má popisek z času (w1400 → 14:00).
export const windowLabel = (window) => WINDOW_LABEL[window] ?? wNameTime(window) ?? window ?? '?';

/**
 * CAPTAIN-WF-1: výsledek běhu release-ship-workflows.yml (sloučení PR s workflow po klepnutí na Schválit v kanálu oznámení).
 * result: { n, title?, status: merged|blocked|deferred|refused|skipped, reason? } nebo null (běh skončil dřív — chyba, zrušeno).
 * Jen `#N KÓD` a důvod jednou větou (žádný titulek ani autor PR). Sloučeno = tichá ✅, jinak 🔴 „kapitán to zkusí v dalším okně“.
 */
// VLAK-DROBNE-1 (14): druhé klepnutí / druhý dispatch po sloučení najde PR zavřené nebo status uzavřený (verify i merge to hlásí jako `skipped` + quiet).
// Sloučené PR není chyba → bez zprávy. Pád běhu (result null) je jiný `skipped` a dál zvoní.
export const SHIP_QUIET_RE = /^(PR už není otevřené|schválení už je uzavřené)/;
export const isShipQuiet = (r) => r?.status === 'skipped' && SHIP_QUIET_RE.test(String(r.reason ?? ''));

export function shipWorkflowsMessage({ pr, result, runUrl, lang }) {
  if (isShipQuiet(result)) return '';
  const tr = msg(lang);
  const r = result?.n ? result : { n: pr, status: 'skipped', reason: tr('messages.window.ship.endedEarly') };
  const ref = prRef(r.n, r.title);
  const out = [r.status === 'merged'
    ? tr('messages.window.ship.merged', { ref })
    : tr('messages.window.ship.notMerged', { ref, why: clip(r.reason, 120).replace(/[.;]+$/, '') || tr('messages.window.ship.unknownWhy') })];
  if (runUrl) out.push(runUrl);
  return out.join('\n');
}

/** Conclusions with a catalog text (`window.conclusion.<id>`): 🔴 failed / cancelled / not run (see windowMessage). */
const WINDOW_CONCLUSIONS = ['failure', 'cancelled', 'skipped'];

/**
 * Souhrn okna nasazení (oznámení). Verdikt nahoře: ✅ nasazeno N funkcí · 🔴 selhalo · `note` (hotový řádek s verdiktem, např. 🟡 přeskočeno);
 * pod ním `actions` (hotové řádky 🟡/🔴, každý s jednou akcí). Okno, které nemá co nasadit a nechce nic od vlastníka → '' (nic neposílat).
 */
export function windowMessage({ window, planned, conclusion, minutes, failedJobs = [], actions = [], note, runUrl, dryRun = false, title, lang }) {
  const tr = msg(lang);
  const label = title ?? tr('messages.window.title', { label: windowLabel(window) });
  let head = null;
  if (note) head = note;
  else if (conclusion && conclusion !== 'success') head = tr('messages.window.head.failed', { label, what: WINDOW_CONCLUSIONS.includes(conclusion) ? tr(`messages.window.conclusion.${conclusion}`) : conclusion, jobs: failedJobs.length ? `: ${failedJobs.join(', ')}` : '' });
  else if (planned > 0) head = tr(dryRun ? 'messages.window.head.wouldDeploy' : 'messages.window.head.deployed', { label, n: planned, noun: tr(planned < 5 ? 'messages.window.noun.few' : 'messages.window.noun.many'), dur: minutes != null ? ` (${minutes} min)` : '' });
  else if (actions.length) head = tr('messages.window.head.nothing', { label });
  // ✅ s červenou akcí (smoke, rollback) by na prvním řádku lhalo → 🔴 řádky jdou před ✅.
  const reds = actions.filter((a) => a.startsWith('🔴'));
  const rest = actions.filter((a) => !a.startsWith('🔴'));
  const out = head?.startsWith('✅') ? [...reds, head, ...rest] : [...(head ? [head] : []), ...actions];
  if (!out.length) return '';
  if (runUrl) out.push(runUrl);
  return out.join('\n');
}
