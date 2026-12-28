// Ported from <upstream> scripts/ops/lib/pulse.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — RHYTHMS, the ONE source of the rhythms of the automatons (the values of the table of the
// upstream proposal, section 3). Minutes since the last live pulse: lateMin → `pozde` (late), deadMin → `mrtvy` (dead). eventDriven = no age (only the last result). pendingMaxMin = a `ceka`
// pulse older than that = dead. skipDeadCount = this many `preskoceno:*` in a row = dead. needsReady = the age is an alarm only when a PR ready to ship waits.
// activeHours [from, to) in the time zone of the project = outside them the age does not raise the state (the deploy window does not run at night).
// The names of the units (prefix) are NOT here: they are built from the config (pulse-config.mjs `systemdUnits`).
export const RHYTHMS = {
  'dispecer-tick': { popis: 'Dispatcher tick (<prefix>-dispatch.timer every 15 min)', lateMin: 20, deadMin: 35 },
  'bot-poll': { popis: 'Bot poll (<prefix>-dispatch-bot.timer, a short period)', lateMin: 3, deadMin: 5 },
  'dispatch-update': { popis: 'Dispatcher snapshot update (<prefix>-dispatch-update.timer)', lateMin: 20, deadMin: 35 },
  'kapitan-hodinovy': { popis: 'hourly captain (<prefix>-release-captain.timer, the slot minute)', lateMin: 65, deadMin: 70, skipDeadCount: 2, needsReady: true },
  'kapitan-udalost': { popis: 'captain on event (<prefix>-release-captain-event.timer)', lateMin: 15, deadMin: 25 },
  // Slots 2 h apart + 15 min tolerance; a missing slot is reported at once (`chyba`). The age is only a safety net when the probe does not see the runs:
  // from 09 h (after the night 20:00 → 08:00 an age check would report a dead one at 07–08 h) to 21 h.
  okno: { popis: 'deploy window (<prefix>-release-window.timer)', lateMin: 140, deadMin: 150, activeHours: [9, 21] },
  'ctl-runner': { popis: 'control runner (permanently)', lateMin: 20, deadMin: 30 },
  routines: { popis: 'Routines (fire → a trace in the Dispatcher ledger)', eventDriven: true, pendingMaxMin: 60, pendingDuvod: 'fire without a trace within 60 min' },
  'nocni-smena': { popis: 'night shift (3 slots, off by default)', lateMin: 25 * 60, deadMin: 48 * 60 },
  heartbeat: { popis: 'function heartbeat (every 5 minutes)', lateMin: 10, deadMin: 15 },
  'klepnuti-b': { popis: 'the tap flow (b-tap workflow → confirmation)', eventDriven: true, pendingMaxMin: 5, pendingDuvod: 'tap without confirmation within 5 min' },
  'stav-1210': { popis: 'the state issue of the factory (updated_at)', lateMin: 30, deadMin: 45 },
};
