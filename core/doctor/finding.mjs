// core/doctor/finding.mjs — the result shape of every doctor check. A check is a PURE function `(facts) => Finding[]`; it never reads the disk or the network.
// `error` = the set-up is unsafe or broken (exit 1); `warn` = worth a look (exit 0, printed). Messages never carry a secret VALUE (names and paths only).

import { trOf } from './msg.mjs';

export const ERROR = 'error';
export const WARN = 'warn';
export const INFO = 'info'; // T9c: a note that is neither a defect nor a warning (does not change the exit code or the warning count)

/** @returns {{ id: string, level: 'error'|'warn'|'info', message: string }} `extra` (optional) = machine-readable data of the finding (e.g. `{ slug, ref }`), merged in. */
export const error = (id, message, extra) => ({ id, level: ERROR, message, ...extra });
export const warn = (id, message, extra) => ({ id, level: WARN, message, ...extra });
export const info = (id, message, extra) => ({ id, level: INFO, message, ...extra });

/** `true` when any finding is an error. */
export const hasErrors = (findings) => findings.some((f) => f.level === ERROR);

/** Runs checks over `facts`; a check that throws is reported as an error finding of its own (a broken check must not look like a clean project). */
export function runChecks(checks, facts) {
  const out = [];
  for (const [id, fn] of checks) {
    try { out.push(...fn(facts)); } catch (e) { out.push(error(id, trOf(facts)('doctor.finding.checkFailed', { reason: String(e?.message ?? e).split('\n')[0].slice(0, 160) }))); }
  }
  return out;
}
