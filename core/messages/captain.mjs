// Ported from <upstream> scripts/release/lib/notify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: `captainParts`, `captainMessage`.
// Texts only (pure functions). NOT ported here: sending (channel, retries, quiet hours), the channel redaction, `factory-events` — they belong to the adapter notify (T2f).

import { prRef } from './pr-ref.mjs';
import { isCrashSkip, isReviewChanged, isReviewMissing, reviewChangedLine, reviewMissingLine, crashLine, deferWhy, shortWhy } from './skip-reasons.mjs';
import { windowLabel } from './window.mjs';
import { msg } from './lang.mjs';

const CAPTAIN_LABEL = { noon: '11:30', evening: '19:30', morning: '06:30' };

/**
 * Souhrn kapitána → { text, detail }. `target` = čas hodinového slotu (window=hourly) → štítek „Kapitán HH:30“. text = oznámení (verdikt nahoře, jedna akce na řádek, '' = nic neposílat), detail = souhrn běhu.
 * results: [{ n, title?, status: 'merged'|'blocked'|'deferred'|'skipped'|'awaiting', reason?, resolved?: string[], run? }],
 * deferred: [{ number, reason }]. `awaiting` (CAPTAIN-WF-1) = PR s workflow prošlo bránou a čeká na schválení (tlačítko přišlo zvlášť).
 * Prázdný běh (nic sloučeno, nic čekajícího ani blokovaného) → text ''. `skipped` a plánem odložená PR jsou technická věc → jen detail.
 */
export function captainParts({ window, target = null, results, deferred = [], runUrl, dryRun = false, lang }) {
  const tr = msg(lang);
  const by = (s) => results.filter((r) => r.status === s);
  const ref = (r) => prRef(r.n, r.title);
  // VLAK-HODINY-1: hodinový slot (window=hourly) nese čas v `target` (HH:MM), ostatní okna mají pevný štítek. Neplatný target se do zprávy nepustí.
  const label = CAPTAIN_LABEL[window] ?? (window === 'hourly' && /^\d\d:\d\d$/.test(target ?? '') ? target : windowLabel(window));
  const lines = [];
  if (by('merged').length) {
    const list = by('merged').map(ref).join(', ');
    lines.push(dryRun ? tr('messages.captain.dryRun', { label }) : tr('messages.captain.merged', { label, n: by('merged').length, list }));
  }
  for (const r of by('awaiting')) lines.push(tr('messages.captain.awaiting', { ref: ref(r) }));
  for (const r of by('deferred')) lines.push(tr('messages.captain.deferred', { ref: ref(r), why: deferWhy(r.reason, lang) }));
  for (const r of results.filter(isReviewChanged)) lines.push(reviewChangedLine(ref(r), lang));
  for (const r of results.filter(isReviewMissing)) lines.push(reviewMissingLine(ref(r), lang));
  for (const r of by('blocked')) lines.push(tr('messages.batch.blocked', { ref: ref(r), why: shortWhy(r.reason, lang) }));
  const crash = crashLine(results, lang);
  if (crash) lines.push(crash);
  if (dryRun && !lines.length && by('skipped').length) lines.push(tr('messages.captain.dryRunWould', { label, list: by('skipped').map(ref).join(', ') }));
  const text = lines.length ? [...lines, ...(runUrl ? [runUrl] : [])].join('\n') : '';

  // Detail (souhrn běhu): původní podrobný výpis s důvody — kanál oznámení ho nedostane (pravidlo 4).
  const line = (r) => `  #${r.n}${r.reason ? ` — ${r.reason}` : ''}${r.run ? ` ${r.run}` : ''}`;
  const awaiting = by('awaiting').length ? tr('messages.captain.detail.awaitingCount', { n: by('awaiting').length }) : '';
  const d = [tr('messages.captain.detail.head', { label, merged: by('merged').length, skipped: by('blocked').length + by('skipped').length, deferred: deferred.length + by('deferred').length, awaiting })];
  if (by('merged').length) d.push(tr('messages.captain.detail.merged'), ...by('merged').map(line));
  if (by('awaiting').length) d.push(tr('messages.captain.detail.awaiting'), ...by('awaiting').map(line));
  if (by('blocked').length) d.push(tr('messages.captain.detail.skippedBlocked'), ...by('blocked').map(line));
  if (by('deferred').length) d.push(tr('messages.captain.detail.deferredWf'), ...by('deferred').map(line));
  if (by('skipped').length) d.push(tr('messages.captain.detail.unprocessed'), ...by('skipped').map(line));
  if (deferred.length) d.push(tr('messages.captain.detail.deferredNext'), ...deferred.map((x) => `  #${x.number} — ${x.reason}`));
  // PR-CONFLICT-1b: konflikt jen ve vygenerovaných souborech vyřešil kapitán sám (bez ohledu na to, jak pak dopadla brána).
  for (const r of results.filter((x) => Array.isArray(x.resolved) && x.resolved.length)) d.push(tr('messages.captain.detail.resolved', { n: r.n, files: r.resolved.join(', ') }));
  return { text, detail: d.join('\n') };
}

/** Text oznámení souhrnu kapitána (viz captainParts). */
export const captainMessage = (args) => captainParts(args).text;
