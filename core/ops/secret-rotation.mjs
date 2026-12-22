// New in the port (T4g #171): the ALERT of secrets that are due or overdue. Ported idea: upstream SEC-ROTATE-1 (scripts/ops/secret-rotation-plan.mjs) only printed a plan on demand; the alert is new and goes through the NOTIFY ADAPTER
// like every other message of the factory (no channel code here). The message has NAMES, states and numbers - never a value. Nothing is read from Secret Manager; the dates are in the project data.
// Sending is opt-in (`--notify`); without it the command only prints. A schedule (cron, a workflow) is the project's choice - this file has no timer.
import { evaluateRotation, STATE, statusLine } from '#core/security/secret-rotation.mjs';

/** Levels that trigger a message. `min` = `overdue` (default) or `due-soon` (also the warning window) or `no-date`. */
export const MIN_LEVELS = ['overdue', 'due-soon', 'no-date'];

const RANK = { [STATE.futureDate]: 3, [STATE.overdue]: 3, [STATE.dueSoon]: 2, [STATE.noDate]: 1, [STATE.ok]: 0 };
const NEED = { overdue: 3, 'due-soon': 2, 'no-date': 1 };

/** The message, or null when nothing reaches `min`. @returns `{ level: 'warn' | 'error', text, lines } | null` */
export function alertMessage(raw, { now = new Date(), min = 'overdue', project = '' } = {}) {
  if (!MIN_LEVELS.includes(min)) throw new Error(`min must be one of ${MIN_LEVELS.join(', ')}`);
  const { statuses, errors } = evaluateRotation(raw, now);
  const hits = statuses.filter((s) => RANK[s.state] >= NEED[min]).sort((a, b) => RANK[b.state] - RANK[a.state] || a.name.localeCompare(b.name));
  if (!hits.length && !errors.length) return null;
  const lines = [...hits.map(statusLine), ...errors.map((e) => `data error: ${e}`)];
  const overdue = hits.some((s) => RANK[s.state] === 3) || errors.length > 0;
  const head = `${overdue ? '🚨' : '⚠️'} Secret rotation${project ? ` (${project})` : ''}: ${hits.length} secret(s) need attention${errors.length ? `, ${errors.length} data error(s)` : ''}`;
  return { level: overdue ? 'error' : 'warn', text: [head, ...lines.map((l) => `- ${l}`), 'Plan: teamwain secrets plan <NAME> (text only; the factory never touches a secret value)'].join('\n'), lines };
}

/** Sends through an injected `send(text, { alert })` (the notify channel). Returns `{ sent, message }`; nothing to say = `{ sent: false, message: null }`. */
export async function notifyRotation(raw, { send, ...opts }) {
  const message = alertMessage(raw, opts);
  if (!message) return { sent: false, message: null };
  const res = await send(message.text, { alert: message.level === 'error' ? 'secret-rotation' : null });
  return { sent: res?.sent !== false, message, result: res };
}
