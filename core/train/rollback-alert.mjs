// Ported from <upstream> scripts/release/lib/rollback-alert.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// scripts/release/lib/rollback-alert.mjs — rollback v release trainu: věta pro kanál oznámení, alert (issue) a brzda „halt“.
// RELEASE-ROLLBACK-1 (převzato z #308, přepsáno pro release-window). Čisté funkce + tenká vrstva nad vloženým klientem GitHubu.
//
// Rollback sám dělá job `rollback` v deploy workflow (jen tam je GCP identita). Od T8-2 okno na konec běhu nečeká,
// proto výsledek rollbacku čte job `after` téhož běhu (after-run.mjs: needs.rollback.result) a ten založí issue + pošle kanál oznámení.
// Issue se štítkem `release-halt` je brzda: dokud je otevřené, okno (window-run.mjs) před dispatchem nenasazuje (produkce je
// vrácená na starý stav, provoz je připnutý na starou revizi — viz release-train docs § 10).
//
// Přepínač: proměnná repozitáře ROLLBACK_ENABLED (výchozí = nenastavená = vypnuto). Vypnuto = okno ani hotfix neposílají
// rollback=true, job rollback neběží a nic z tohohle se neděje.

import { wNameTime } from '#core/train/window.mjs';
import { DEFAULT_TRAIN_NAMES } from '#core/train/names.mjs';

export const HALT_LABEL = 'release-halt';

/** Proměnná je zapnutá jen přesnou hodnotou `true` (cokoli jiného / prázdné = vypnuto). */
export const rollbackEnabled = (env = process.env) => env.ROLLBACK_ENABLED === 'true';

const WINDOW_LABEL = { noon: '12:00', evening: '20:00', morning: '07:00' };   // as in core/messages/window.mjs

/** Věta o rollbacku pro kanál oznámení (souhrn jobu after, lib/after.mjs buildSummary). null = není co hlásit. */
export function rollbackNote(outcome, { issueNumber = null } = {}) {
  const tail = issueNumber ? ` Další okna stojí, dokud se nezavře issue #${issueNumber}.` : '';
  if (outcome === 'done') return `↩️ ROLLBACK: provoz funkcí vrácen na revize před nasazením, otisky se nezapsaly.${tail}`;
  if (outcome === 'failed') return `🚨 ROLLBACK SELHAL nebo něco vrátit nešlo — stav produkce ověřte ručně (log jobu Rollback).${tail}`;
  return null;
}

/**
 * Obsah issue s upozorněním. null = rollback neběžel, issue se nezakládá.
 * Stejný titulek otevřeného issue = jen nový komentář (žádná lavina při opakovaném pádu).
 */
export function alertPayload({ docs = DEFAULT_TRAIN_NAMES.docs, outcome, origin = 'window', window = null, reason = null, runUrl = '', only = '', failedJobs = [], conclusion = null, sha = null }) {
  if (outcome !== 'done' && outcome !== 'failed') return null;
  const title = outcome === 'done'
    ? 'release: ROLLBACK proběhl — okna nasazení zastavena'
    : 'release: rollback SELHAL — zkontroluj produkci, okna nasazení zastavena';
  const body = [
    origin === 'hotfix'
      ? `Hotfix (${reason ?? 'bez důvodu'}) skončil chybou${conclusion ? ` (${conclusion})` : ''}.`
      : `Okno nasazení ${WINDOW_LABEL[window] ?? wNameTime(window) ?? window ?? '?'} skončilo chybou${conclusion ? ` (${conclusion})` : ''}.`,
    runUrl ? `Běh: ${runUrl}${sha ? ` (commit \`${sha}\`)` : ''}` : 'Běh: (adresa není k dispozici)',
    '',
    `Funkce v plánu běhu: \`${only || '—'}\``,
    `Chybné joby: ${failedJobs.length ? failedJobs.join(', ') : '—'}`,
    `Rollback: ${outcome === 'done' ? '✅ provoz vrácen na revize ze snímku před nasazením' : '❌ selhal nebo některou funkci vrátit nešlo — viz souhrn jobu Rollback'}`,
    '',
    `**Okna nasazení jsou zastavená** (štítek \`${HALT_LABEL}\`). Postup: ${docs} § 10.`,
    '1. Zjistěte příčinu v logu běhu, opravte ji PR (hotfix / příští okno).',
    '2. Po opravě uvolněte provoz na nejnovější revizi (příkazy jsou v souhrnu jobu Rollback).',
    '3. Zavřete tohle issue — další okno pak nasazuje znovu.',
  ].join('\n');
  return { title, body, labels: [HALT_LABEL], docs };
}

/** Otevřená issue (bez PR) se štítkem halt = okno nesmí nasazovat. */
export const haltIssues = (issues = []) => issues.filter((i) => !i.pull_request && (i.labels ?? []).some((l) => (typeof l === 'string' ? l : l.name) === HALT_LABEL));

export const haltNote = (issue, only = '') =>
  `⏸️ Nasazení přeskočeno: po rollbacku čeká issue #${issue.number} (štítek ${HALT_LABEL}). Zjistěte příčinu, opravte ji a zavřete issue; ${only ? `další okno nasadí ${only.split(',').length} funkcí` : 'pak okno zase nasazuje'}.`;

/** Otevřená halt issue repozitáře (první = nejstarší číslo). */
export async function findHalt(gh) {
  const open = await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(HALT_LABEL)}`);
  return haltIssues(open).sort((a, b) => a.number - b.number)[0] ?? null;
}

/** Štítek musí existovat dřív než issue (jinak by se brzda nedala spolehlivě hledat). */
async function ensureLabel(gh) {
  try {
    await gh.call('GET', `/labels/${HALT_LABEL}`);
  } catch (e) {
    if (e.status !== 404) throw e;
    await gh.call('POST', '/labels', { name: HALT_LABEL, color: 'B60205', description: 'Rollback proběhl — okna nasazení stojí, dokud se issue nezavře' });
  }
}

/** Založí issue, nebo přidá komentář k otevřenému se stejným titulkem. @returns číslo issue */
export async function postAlert(gh, payload) {
  await ensureLabel(gh);
  const open = (await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(HALT_LABEL)}`)).filter((i) => !i.pull_request && i.title === payload.title);
  if (open.length) {
    await gh.call('POST', `/issues/${open[0].number}/comments`, { body: payload.body });
    return open[0].number;
  }
  const issue = await gh.call('POST', '/issues', { title: payload.title, body: `${payload.body}\n\n---\n_Automatické upozornění release trainu (${payload.docs ?? DEFAULT_TRAIN_NAMES.docs} § 10)._`, labels: payload.labels });
  return issue.number;
}
