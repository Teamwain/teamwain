// Ported from <upstream> scripts/release/window-guard.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the DECISION part (pure; the CLI is cli/window-guard.mjs).
// Does this run of the workflow count? Rules (POUCENI(#366): a GitHub cron comes 6–8 h late or never → the lateness is measured and a late run is skipped with a warning):
//   • nothing live without RELEASE_TRAIN_ENABLED=true (`variable`: a taken-over project has a switch of its own, T94j); a dry-run from workflow_dispatch may run without it (changes nothing),
//   • the morning window (RELEASE-MORNING-1; source=timer only) additionally needs RELEASE_MORNING_ENABLED=true, otherwise a SILENT skip,
//   • schedule: only the valid cron of the pair passes, and only when GitHub started it at most `toleranceMin.late` after the plan; a late valid cron = go=false + warning,
//   • workflow_dispatch + source=manual: the window is not watched; source=timer (the server timer, TRAIN-TIMER-1) is watched like schedule, never a dry-run,
//   • SAMOCHOD-10 (#1161): with `windows.captainEvent` the captain may run from source=timer outside the slot tolerance in its hours (output window=hourly, event=true),
//   • VLAK-HODINY-1: a live captain run must not meet a deploy window or a workflow merge (busy check, fail closed),
//   • MK6-1b (#583): an open `platform-brake` issue = go=false for the captain and the window, even in a dry-run (fail closed),
//   • POUCENI(#1325): deploy windows only from the config; at night (`quietHours`) never. Test: __tests__/window-guard.test.mjs, timer.test.mjs.
import { CAPTAIN_VARIABLE } from '#core/config/takeover.mjs';
import { SOURCES, deployClosedAtNight, findTimerRun, knownZone, matchSchedule, matchTimer, matchWindow, tapRequested } from '#core/train/window.mjs';

export const KINDS = ['captain', 'deploy'];
export const LABEL = { captain: 'Kapitán sloučení', deploy: 'Okno nasazení' };
const validDate = (s, fallback) => { const d = new Date(s || fallback); return Number.isNaN(d.getTime()) ? fallback : d; };

/** The window decision from the clock / the run data. `runs` = `workflow_runs` of the API (or null = the dedupe is skipped). */
export function decide({ kind, event, source = 'manual', dry = false, enabled = false, morningEnabled = false, schedule, scheduleZone, createdAt, now = new Date(), runs = null, variable = CAPTAIN_VARIABLE }, cfg) {
  if (!KINDS.includes(kind)) return { go: false, window: null, reason: `neznámý KIND „${kind}“` };
  const created = validDate(createdAt, now);
  const timerRan = (window, date) => (runs && window ? findTimerRun(runs, { date, window }, cfg, kind) : null);
  if (event === 'workflow_dispatch') {
    if (!SOURCES.includes(source)) return { go: false, window: null, reason: `neznámý source „${source}“ (povoleno ${SOURCES.join(' | ')})` };
    if (source === 'timer') {
      if (dry) return { go: false, window: null, reason: 'source=timer nesmí být dry-run (časovač serveru pouští jen ostré běhy)' };
      if (!enabled) return { go: false, window: null, reason: `${variable} není true — release train je vypnutý (časovač serveru)` };
      const t = matchTimer({ createdAt: created }, cfg, kind);
      // Morning window: switch RELEASE_MORNING_ENABLED. Without it a silent skip (not "did not start in time").
      if (t.go && t.window === 'morning' && !morningEnabled) return { go: false, window: 'morning', late: false, reason: `ranní okno ${t.target} je vypnuté — RELEASE_MORNING_ENABLED není true (${t.reason})` };
      // POUCENI(#1161): the event (window=event) goes on as `hourly` — the captain workflow and plan do not know `event`. Test: __tests__/captain-event.test.mjs.
      if (t.go && t.window === 'event') return { go: true, window: 'hourly', event: true, target: t.target, late: false, reason: t.reason, timer: true };
      return { go: t.go, window: t.window, target: t.target, late: t.late, reason: t.reason, timer: true };
    }
    if (!dry && !enabled) return { go: false, window: null, reason: `ostrý ruční běh vyžaduje proměnnou repozitáře ${variable}=true (dry-run jde i bez ní)` };
    return { go: true, window: 'manual', reason: `ruční spuštění${dry ? ' (dry-run)' : ''}` };
  }
  if (!enabled) return { go: false, window: null, reason: `${variable} není true — release train je vypnutý` };
  // T107B (#1238): a zone nobody can read = no window is served, and the late-run warning tells the person (never a guess by the clock or in UTC)
  if (scheduleZone && !knownZone(scheduleZone)) return { go: false, window: null, late: true, reason: `neznámé pásmo cronu „${scheduleZone}“ (schedule-timezone), běh se přeskočil` };
  const s = matchSchedule({ schedule, createdAt: created, scheduleZone }, cfg, kind);
  if (s) {
    const dup = timerRan(s.window, s.prague.date);
    if (dup) return { go: false, window: s.window, late: false, reason: `${s.reason} — okno ${s.prague.date} ${s.target} už obsloužil časovač serveru (běh ${dup.id ?? '?'}), záloha se přeskočila` };
    return { go: s.go, window: s.window, late: s.late, reason: s.reason };
  }
  const m = matchWindow(now, cfg, kind);
  const dup = m.go ? timerRan(m.window, m.prague.date) : null;
  if (dup) return { go: false, window: m.window, late: false, reason: `${m.reason} — okno už obsloužil časovač serveru (běh ${dup.id ?? '?'}), záloha se přeskočila` };
  return { go: m.go, window: m.window, reason: `${m.reason} (záloha podle hodin: chybí github.event.schedule)` };
}

/** VLAK-HODINY-1: a valid live captain run must not run during a deploy window / workflow merge; fail closed when it cannot be checked. `busy` = the running blockers (array) or null = unreadable. */
export function guardAgainstDeploy(d, { kind, dry, busyCheck, busy }) {
  if (!d.go || kind !== 'captain' || dry || !busyCheck) return d;
  const stop = (why) => ({ ...d, go: false, late: false, blocked: true, reason: `${d.reason} — ${why}` });
  if (busyCheck !== 'ok') return stop('nešlo ověřit, zda neběží okno nasazení / sloučení workflow (API), ostrý běh se přeskočil');
  if (busy === null) return stop('výpis běžících blokátorů nejde přečíst, ostrý běh se přeskočil');
  if (busy.length) return stop(`běží nebo čeká okno nasazení / sloučení workflow (${busy.map((b) => `${String(b.workflow).split('/').pop()} #${b.id} ${b.status}`).join(', ')}), ostrý běh se přeskočil`);
  return d;
}

/** POUCENI(#583): the platform brake stops the train even in a dry-run and without ROLLBACK_ENABLED (the signal is a GitHub issue); unverifiable = skipped (fail closed). `issues` = open brake issues (array) or null = unreadable. */
export function guardAgainstBrake(d, { brakeCheck, issues }) {
  if (!d.go || !brakeCheck) return d;
  const stop = (why) => ({ ...d, go: false, late: false, blocked: true, reason: `${d.reason} — ${why}` });
  if (brakeCheck !== 'ok') return stop('nešlo ověřit brzdu platformy (issue platform-brake, API), běh se přeskočil');
  if (issues === null) return stop('výpis brzdy platformy (issue platform-brake) nejde přečíst, běh se přeskočil');
  if (issues.length) return stop(`brzda platformy zatažena (issue ${issues.map((i) => `#${i?.number ?? '?'}`).join(', ')}), vlak stojí`);
  return d;
}

/** POUCENI(#1325): deploy windows closed at night (`quietHours`); a manual run and the morning window are unchanged (core/train/window.mjs deployClosedAtNight). */
export function closedAtNight(d, { kind, createdAt, now = new Date() }, cfg) {
  if (kind !== 'deploy') return d;
  const why = deployClosedAtNight(d, validDate(createdAt, now), cfg);
  return why ? { ...d, go: false, late: false, reason: `${d.reason} — ${why}` } : d;
}

/** The whole guard decision with all guards and the outputs `tap` / `event`. */
export function decideAll(input, cfg) {
  const { kind, dry = false } = input;
  let d = { late: false, ...decide(input, cfg) };
  d = closedAtNight(d, input, cfg);
  d = guardAgainstBrake(d, input.brake ?? {});
  d = guardAgainstDeploy(d, { kind, dry, ...(input.busy ?? {}) });
  d.tap = kind === 'captain' && tapRequested({ ...d, window: d.event ? 'event' : d.window, dry }, cfg);
  d.event = d.event === true;
  return d;
}
