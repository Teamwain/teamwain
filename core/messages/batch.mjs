// Ported from <upstream> scripts/release/lib/batch-report.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Summary of the batch gate (verdict on top, one action per 🟡/🔴 line, detail only in the run summary), pure function; delivered through the notify adapter.
import { wNameTime } from '#core/train/window.mjs';
import { prRef } from './pr-ref.mjs';
import { msg } from './lang.mjs';
import { shortWhy, crashLine, isReviewChanged, reviewChangedLine, isReviewMissing, reviewMissingLine } from './skip-reasons.mjs';

const WINDOW_LABEL = { noon: '12:00', evening: '20:00' };
const CAPTAIN_LABEL = { noon: '11:30', evening: '19:30', morning: '06:30' };

/**
 * TG-1: Chat = verdikt nahoře + jedna akce na 🟡/🔴 řádek ({ text }); podrobný výpis s důvody jde jen do souhrnu běhu ({ detail }).
 * Prázdná dávka (nic sloučeno, nic blokovaného ani zastaveného) → text '' (nic se neposílá).
 * @param results   [{ n, title?, status: 'merged'|'blocked'|'deferred'|'skipped', reason?, resolved? }] — prepare (vyřazená PR) + finish (PR dávky)
 * @param deferred  [{ number, reason }] z plánu (strop, [shared], workflow)
 * @param gates     kolik bran doopravdy běželo
 * @param minutes   délka dávky od přípravy po sloučení
 * @param stop      null | { kind, reason, partial }
 * @param issue     null | { number }
 */
export function batchParts({ window, results, deferred = [], gates = 0, minutes = null, stop = null, issue = null, invariant = null, runUrl = '', lang }) {
  const tr = msg(lang);
  const by = (s) => results.filter((r) => r.status === s);
  const ref = (r) => prRef(r.n, r.title);
  const label = CAPTAIN_LABEL[window] ?? WINDOW_LABEL[window] ?? wNameTime(window) ?? window ?? '?';
  const lines = [];
  if (by('merged').length) lines.push(tr('messages.batch.merged', { label, n: by('merged').length, list: by('merged').map(ref).join(', '), dur: minutes != null ? ` (${minutes} min)` : '' }));
  // Informational drift line (no 🟡/🔴, TG-1): master moved only by allowlisted stamps/docs during the gate (#1527).
  if (by('merged').length && invariant?.drift) lines.push(`↪ ${invariant.drift}`);
  if (stop) {
    const what = stop.kind === 'invariant' ? tr('messages.batch.stop.invariant') : stop.partial ? tr('messages.batch.stop.partial') : tr('messages.batch.stop.other', { kind: stop.kind });
    lines.push(tr('messages.batch.stop.line', { icon: stop.partial ? '🔴' : '🟡', stopped: stop.partial ? tr('messages.batch.stop.stopped') : '', what, issue: issue ? ` (issue #${issue.number})` : '' }));
  }
  for (const r of by('blocked')) lines.push(tr('messages.batch.blocked', { ref: ref(r), why: shortWhy(r.reason, lang) }));
  for (const r of results.filter(isReviewChanged)) lines.push(reviewChangedLine(ref(r), lang));
  for (const r of results.filter(isReviewMissing)) lines.push(reviewMissingLine(ref(r), lang));
  const crash = crashLine(results, lang);
  if (crash) lines.push(crash);
  // 🔴 před ✅ by na prvním řádku lhalo: verdikt jde první.
  const ordered = lines.length && lines[0].startsWith('✅') && lines.some((l) => l.startsWith('🔴')) ? [...lines.filter((l) => l.startsWith('🔴')), ...lines.filter((l) => !l.startsWith('🔴'))] : lines;
  const text = ordered.length ? [...ordered, ...(runUrl ? [runUrl] : [])].join('\n') : '';

  const line = (r) => `  #${r.n}${r.reason ? ` — ${r.reason}` : ''}`;
  const waiting = [...by('skipped'), ...by('deferred')];
  const d = [tr('messages.batch.detail.head', { label, merged: by('merged').length, blocked: by('blocked').length, deferred: waiting.length + deferred.length, gates, dur: minutes != null ? `, ${minutes} min` : '' })];
  if (stop) d.push(tr('messages.batch.detail.stop', { icon: stop.partial ? '🔴' : '🟠', kind: stop.kind, reason: stop.reason, issue: issue ? ` — issue #${issue.number}` : '' }));
  if (invariant?.ok && !invariant.moved) d.push(tr('messages.batch.detail.invariant', { sha: invariant.actual.slice(0, 8) }));
  if (invariant?.ok && invariant.moved) d.push(invariant.note);
  if (invariant?.drift) d.push(invariant.drift);
  if (by('merged').length) d.push(tr('messages.batch.detail.merged'), ...by('merged').map(line));
  if (by('blocked').length) d.push(tr('messages.batch.detail.blocked'), ...by('blocked').map(line));
  if (waiting.length) d.push(tr('messages.batch.detail.waiting'), ...waiting.map(line));
  if (deferred.length) d.push(tr('messages.batch.detail.deferred'), ...deferred.map((x) => `  #${x.number} — ${x.reason}`));
  for (const r of results.filter((x) => Array.isArray(x.resolved) && x.resolved.length)) d.push(tr('messages.batch.detail.resolved', { n: r.n, files: r.resolved.join(', ') }));
  return { text, detail: d.join('\n') };
}

/** Notify text souhrnu dávky (viz batchParts). */
export const batchMessage = (args) => batchParts(args).text;
