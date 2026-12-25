// Ported from <upstream> scripts/release/lib/after.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — TEXTS of the `after` step (summary of a deploy run,
// records line, invalid-context message, hosting message). Pure functions. TG-1: the notification has the verdict on the first line, one action per 🟡/🔴 line and at most one link;
// technical details go only to `detail` (the run summary). Everything specific to the deploy adapter (manual items, rules / index drift) is INJECTED through `text`
// (`{ manualActions(items, {now}), driftAction(rulesDrift, driftError, autoDry) }` = the adapter's functions); without it the generic fallbacks below apply.
import { windowMessage, windowLabel } from '#core/messages/window.mjs';
import { msg } from '#core/messages/lang.mjs';
import { waveActions } from '#core/train/wave.mjs';
import { runConclusion, failedJobLabels, rollbackOutcomeOf } from '#core/train/after.mjs';

export const DRY_PREFIX = '[DRY-RUN] nic se nenasadilo'; // the `cs` text (tests); the language of a project: `msg(lang)('messages.after.dryPrefix')`
const WINDOW_FAIL = new Set(['failure', 'cancelled', 'skipped']); // conclusions windowMessage knows (its catalog `window.conclusion.*`)
const CONCLUSIONS = new Set(['success', 'failure', 'cancelled', 'skipped']); // `after.conclusion.*`
const conclusionText = (tr, c) => (CONCLUSIONS.has(c) ? tr(`messages.after.conclusion.${c}`) : undefined);
const names = (csv) => String(csv ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const oneLine = (s, max = 400) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Fallback for an adapter without its own wording: every manual item is "cannot be deployed from the server". `deploy-none` never produces one. */
export const GENERIC_TEXT = Object.freeze({
  manualActions: (items, { lang } = {}) => { const tr = msg(lang); return items?.length ? [tr('messages.after.generic.manual', { names: items.slice(0, 3).map((i) => String(i).split(' (')[0].trim()).join(', '), more: items.length > 3 ? tr('messages.after.generic.more', { n: items.length - 3 }) : '' })] : []; },
  driftAction: () => ({ actions: [], detail: [] }),
});

/** Rollback as a line with a verdict; null = the rollback did not run. The number of the halt issue only as #N. */
export function rollbackLine(outcome, { issueNumber = null, lang } = {}) {
  const tr = msg(lang);
  const halt = issueNumber ? tr('messages.after.rollback.halt', { n: issueNumber }) : '';
  if (outcome === 'done') return tr('messages.after.rollback.done', { halt });
  if (outcome === 'failed') return tr('messages.after.rollback.failed', { halt });
  return null;
}

/** Line about the PR with deployment records (AUTO-1). Only a WAITING PR needs a human (merged / not created = noise → `recordsDetail`). */
export function recordsLine(merge = '', prUrl = '', { readyLabel = 'ready-to-ship', lang } = {}) {
  if (merge !== 'waiting') return '';
  const n = /\/pull\/(\d+)$/.exec(String(prUrl ?? ''))?.[1];
  return msg(lang)('messages.after.records.line', { ref: n ? ` #${n}` : '', label: readyLabel });
}

/** The same for the run summary (detailed, with a link). */
export function recordsDetail(merge = '', prUrl = '', { lang } = {}) {
  const tr = msg(lang);
  if (merge === 'merged') return tr('messages.after.records.merged', { tail: prUrl ? `: ${prUrl}` : '.' });
  if (merge === 'waiting') return tr('messages.after.records.waiting', { tail: prUrl ? `: ${prUrl}` : '' });
  return tr('messages.after.records.created');
}

/**
 * Summary of a deploy by origin → { text, detail }. text = notification ('' = send nothing), detail = run summary only.
 * @param jobs        { deploy, records, smoke, rollback? } = needs.<job>.result
 * @param only        input `only` (plan: what should be deployed); @param deployed  output of the deploy job (what was really deployed)
 * @param hosting     [{ id, status }] from decideHosting (+ a dispatch error)
 * @param alert       STOP of the window plan ("the plan needs a human"); @param warning  plan warning: the big-wave line → 🟡 line, other text only in the run summary
 * @param waveMarkerError  error of writing the wave marker; @param planManual  "by hand" items of the server plan (the context carries only window/source/runUrl)
 * @param rollbackIssue    number of the `release-halt` issue (null = not created / no rollback); @param rollbackAlertError  error while creating it (the brake was NOT created)
 * @param rulesDrift / rulesDriftError / rulesDry  adapter-specific drift data (see `text.driftAction`)
 * @param probe       state of the endpoint probe dispatch → a line in the run summary only
 * @param firstWindow label of the FIRST deploy window of the day (`windows.deploy[0]`): drift is announced only from it (POUCENI #1483); undefined = not a window / unknown
 * @param text        adapter wording (see top); @param now  tests only
 */
export function summaryParts({ origin, context = {}, jobs, only = '', deployed = '', hosting = [], dryRun, minutes = null, runUrl = '', alert = '', warning = '', planManual = [], recordsMerge = '', recordsPrUrl = '', rollbackIssue = null, rollbackAlertError = '', rulesDrift = '', rulesDriftError, waveMarkerError = '', probe = '', rulesDry = null, firstWindow, text = GENERIC_TEXT, readyLabel, now = new Date(), lang }) {
  const tr = msg(lang);
  const t = { ...GENERIC_TEXT, ...text };
  const conclusion = runConclusion(jobs);
  const planned = names(only), done = names(deployed);
  const failed = failedJobLabels(jobs);
  const manual = [...(origin === 'window' ? context.manualOnly ?? [] : []), ...planManual];
  const drift = t.driftAction(rulesDrift, rulesDriftError, rulesDry), rb = rollbackLine(rollbackOutcomeOf(jobs.rollback), { issueNumber: rollbackIssue, lang });

  // Lines with an action (every 🟡/🔴 has one). Order: what stops → what waits for a human.
  const actions = [];
  if (rb) actions.push(rb);
  if (rb && rollbackAlertError) actions.push(tr('messages.after.haltFailed'));
  for (const h of hosting) if (String(h.status ?? '').startsWith('❌')) actions.push(tr('messages.after.hostingNotStarted', { id: h.id }));
  if (jobs.records === 'success') { const r = recordsLine(recordsMerge, recordsPrUrl, { ...(readyLabel ? { readyLabel } : {}), lang }); if (r) actions.push(r); }
  actions.push(...t.manualActions(manual, { now, lang }));
  // POUCENI(#1483): the rules / index drift is announced only from the first window of the day; otherwise only the detail. A comparison error always rings.
  const first = origin !== 'window' || (firstWindow !== undefined && windowLabel(context.window ?? null) === firstWindow);
  actions.push(...drift.actions.filter((a) => first || a.includes('nepovedlo')));
  actions.push(...waveActions({ warning, dryRun, conclusion, markerError: waveMarkerError })); // VELKA-VLNA-1

  const count = done.length || planned.length;
  const dur = minutes != null ? ` (${minutes} min)` : '';
  const what = planned.length ? tr('messages.after.what.count', { n: planned.length }) : tr('messages.after.what.all');
  const wconc = conclusion === 'success' ? 'success' : WINDOW_FAIL.has(conclusion) ? conclusion : 'failure';
  const title = origin === 'window' ? tr('messages.window.title', { label: windowLabel(context.window ?? null) }) : origin === 'hotfix' ? tr('messages.after.title.hotfix') : tr('messages.after.title.manual');
  // STOP of the window plan: nothing was deployed → the verdict is the stop itself. A partial deploy: "deployed 1" of 3 planned would hide the problem → 🟡 "1 z 3".
  const partial = !dryRun && conclusion === 'success' && planned.length > 0 && done.length < planned.length;
  const note = alert ? tr('messages.after.note.alert', { title })
    : partial ? tr('messages.after.note.partial', { title, done: done.length, planned: planned.length, dur })
    : origin === 'manual' && wconc === 'success' && !planned.length ? tr('messages.after.note.done', { title, dur }) : undefined;
  const body = windowMessage({ title, note, planned: count, conclusion: wconc, minutes, failedJobs: failed, actions, runUrl, dryRun, lang });

  // Detail for the run summary: everything that does not belong into the notification.
  const d = [];
  if (context.reason) d.push(tr('messages.after.detail.reason', { origin, text: oneLine(context.reason, 300) }));
  if (planned.length) d.push(tr('messages.after.detail.functions', { list: planned.join(',') }));
  if (alert) d.push(tr('messages.after.detail.stop', { text: oneLine(alert) }));
  if (warning) d.push(warning);
  if (waveMarkerError) d.push(tr('messages.after.detail.waveMarker', { text: oneLine(waveMarkerError, 200) }));
  if (!dryRun && done.length && planned.length && done.length !== planned.length) d.push(tr('messages.after.detail.deployedOf', { done: done.length, planned: planned.length }));
  if (failed.length) d.push(tr('messages.after.detail.errors', { list: failed.join(', ') }));
  if (jobs.smoke === 'failure') d.push(tr('messages.after.detail.smokeRed'));
  if (jobs.records === 'success') d.push(recordsDetail(recordsMerge, recordsPrUrl, { lang }));
  for (const h of hosting) d.push(tr('messages.after.detail.hosting', { id: h.id, status: h.status }));
  if (probe) d.push(tr('messages.after.detail.probe', { probe }));
  if (rulesDry?.status) d.push(tr('messages.after.detail.rulesDry', { status: rulesDry.status }));
  for (const m of manual) d.push(tr('messages.after.detail.manual', { text: oneLine(m, 200) }));
  if (planned.length === 0 && !alert && origin === 'window') d.push(tr('messages.after.detail.nothing'));
  d.push(...drift.detail, ...(first ? [] : drift.actions.filter((a) => !a.includes('nepovedlo'))));
  if (rb && rollbackAlertError) d.push(tr('messages.after.detail.haltFailed', { text: oneLine(rollbackAlertError, 200) }));
  if (conclusion !== 'success') d.push(tr('messages.after.detail.result', { conclusion: conclusionText(tr, conclusion), what, dur }));
  if (context.runUrl && context.runUrl !== runUrl) d.push(tr('messages.after.detail.startedBy', { url: context.runUrl }));
  const dryPrefix = tr('messages.after.dryPrefix');
  const detail = [...(dryRun ? [dryPrefix] : []), ...d].join('\n');
  return { text: body ? (dryRun ? `${dryPrefix}\n${body}` : body) : '', detail };
}

/** Notification text of the deploy summary (see summaryParts). */
export const buildSummary = (args) => summaryParts(args).text;

/** Invalid context: the summary cannot be built, hosting is not started (fail closed). The reasons are in `contextErrorDetail`. */
export function contextErrorMessage({ origin, rollback = null, runUrl = '', lang }) {
  return [msg(lang)('messages.after.contextError.line', { origin }), rollback, runUrl].filter(Boolean).join('\n');
}

export const contextErrorDetail = ({ errors = [], conclusion, lang }) => { const tr = msg(lang); return [tr('messages.after.contextError.detail', { conclusion: conclusionText(tr, conclusion) ?? conclusion }), ...errors.map((e) => `  • ${e}`)].join('\n'); };

const ORIGINS = new Set(['window', 'hotfix', 'manual']);

/**
 * Message of the hosting `notify` job. result = needs.deploy.result. Deployed = a quiet ✅; failure / smoke / cancelled = 🔴. A skipped hosting says nothing → ''.
 * A dry run has `[DRY-RUN]` on the first line. Port change: the smoke failure text no longer names the pages of one project ("smoke ≠ 200").
 */
export function hostingMessage({ id = 'hosting', origin, mode, result, smoke = 'skipped', runUrl = '', lang }) {
  if (result === 'skipped') return '';
  const tr = msg(lang);
  const dry = mode === 'deploy' ? [] : ['[DRY-RUN]'];
  const where = ORIGINS.has(origin) ? tr(`messages.after.origin.${origin}`) : origin;
  let verdict;
  if (result === 'success' && smoke === 'failure') verdict = tr('messages.after.hosting.smokeFailed', { id });
  else if (result === 'success') verdict = tr(dry.length ? 'messages.after.hosting.wouldDeploy' : 'messages.after.hosting.deployed', { id, where, smoke: smoke === 'success' ? tr('messages.after.hosting.smokeOk') : '' });
  else if (result === 'failure') verdict = tr('messages.after.hosting.failed', { id, where });
  else if (result === 'cancelled') verdict = tr('messages.after.hosting.cancelled', { id, where });
  else verdict = tr('messages.after.hosting.unknown', { id, result: oneLine(result, 30) });
  return [...dry, verdict, runUrl].filter(Boolean).join('\n');
}
