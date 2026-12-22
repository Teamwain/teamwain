// core/doctor/checks-timer.mjs - `release-timer-*` checks (T4b). Reads facts only.
//  1. The timer is enabled (`servers.releaseTimer.enabled: true`) and a caller workflow of the captain / the window still has a `schedule:` cron = an ERROR: the GitHub minutes are spent twice and the
//     server timer is not the only trigger (re-run `teamwain sync`, it renders the workflows without the cron).
//  2. A config the timer cannot run with (no `server`, forbidden user, …) = an error (the message of core/ops/release-timer-config.mjs).
//  3. An enabled timer whose `windowHours` miss an hour of `windows.deploy` of the release-train data = a warning (that window would not be started by anything).
import { timerValues } from '#core/ops/release-timer-config.mjs';
import { requireTrainNames } from '#core/train/names.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { withoutComments } from './yaml-lite.mjs';

export const hasCron = (text) => /^\s*schedule\s*:/m.test(withoutComments(text));
const hourOf = (hhmm) => Number(String(hhmm).slice(0, 2));

export function checkReleaseTimer(facts) {
  const t = trOf(facts);
  const timer = facts.config?.servers?.releaseTimer;
  if (!timer) return [];
  const out = [];
  let values;
  try { values = timerValues(facts.config); } catch (e) { return [error('release-timer-config', e.message)]; }
  if (timer.enabled !== true) return out;
  let names;
  try { names = requireTrainNames(facts.releaseTrain ?? undefined); } catch (e) { return [error('release-timer-config', e.message)]; }
  for (const [file, label] of [[names.captainWorkflow, t('doctor.timer.captain')], [names.windowWorkflow, t('doctor.timer.window')]]) {
    const text = facts.workflows?.[file];
    if (text !== undefined && hasCron(text)) out.push(error('release-timer-cron', t('doctor.timer.cron', { file, label })));
  }
  const deploy = facts.releaseTrain?.windows?.deploy;
  if (Array.isArray(deploy)) {
    const missing = [...new Set(deploy.map(hourOf))].filter((h) => !values.windowHours.includes(h));
    if (missing.length) out.push(warn('release-timer-hours', t('doctor.timer.hours', { hours: [...values.windowHours].sort((x, y) => x - y).join(','), missing: missing.join(',') })));
  }
  return out;
}
