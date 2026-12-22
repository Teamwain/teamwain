// T29: Dispatcher helper - with `auth chatgpt` and no self-hosted runner (authStore `secret`) at most ONE Codex session may run (one auth.json = one serial stream).
// Own module so that core/dispatch/dispatcher.mjs stays untouched in this task; the wiring is described in the REPORT of #469 (the Dispatcher asks `serialPlan` before it fires and puts `reason` on the dashboard).
import { readOptions } from './options.mjs';

/**
 * @param {object} config project config
 * @param {number} running Codex sessions running now (labels `prompt:bezi` of issues owned by this adapter)
 * @returns {{ limit: number|null, allowed: boolean, reason: string|null, key: string|null }} limit null = no limit from this rule
 */
export function serialPlan(config, running) {
  let o;
  try { o = readOptions({ config }); } catch { return { limit: null, allowed: true, reason: null, key: null }; }
  if (o.authStore !== 'secret') return { limit: null, allowed: true, reason: null, key: null };
  const n = Number.isFinite(running) && running > 0 ? Math.floor(running) : 0;
  return n >= 1
    ? { limit: 1, allowed: false, reason: 'ChatGPT login without an own runner: one Codex session at a time, the next waits in the queue.', key: 'codex.serial.wait' }
    : { limit: 1, allowed: true, reason: null, key: null };
}
