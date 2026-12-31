// core/messages/attention.mjs — T94o (#970): what a message wants from a person, the ONE source for every channel. Pure.
//   alarm = something is broken or unsafe (a dashboard may ring); waiting = a person has to do or decide something; info = nothing is asked.
export const ATTENTION = Object.freeze(['info', 'waiting', 'alarm']); // from the weakest

/** The mark a line starts with -> attention (without the emoji variation selector). A new mark of a message belongs here (__tests__/attention.test.mjs). */
export const MARKS = Object.freeze({
  '🔴': 'alarm', '🚨': 'alarm', '⛔': 'alarm',
  '🟡': 'waiting', '🟠': 'waiting', '⚠': 'waiting', '❌': 'waiting', '⏳': 'waiting', '🚦': 'waiting', '📏': 'waiting',
  '✅': 'info', '🟢': 'info', 'ℹ': 'info',
});
/** Marks that count on every line, not only on the first one: a ✅ message with such a line still asks for something. */
const ANY_LINE = Object.freeze(['🔴', '🚨', '🟡']);
/** Kinds of `alert` the watches of the Dispatcher hand to the notify channel. An unknown kind = alarm: rather one ring too many than a silent alarm. */
export const ALERTS = Object.freeze({ bezpecnost: 'alarm', 'nasazeni-selhalo': 'alarm', 'tokeny-stop': 'alarm', 'secret-rotation': 'alarm', 'ceka-na-vlastnika': 'waiting' });
const LEVELS = Object.freeze({ info: 'info', warn: 'waiting', error: 'alarm' });

const markOf = (line, marks) => marks.find((m) => line.startsWith(m));

/**
 * `attention` given by the caller wins, buttons = waiting; else the strongest of the alert and the marks of the text; a text without a known mark = its level. Always one of ATTENTION.
 * @param {{ text?: string, level?: string, alert?: string|null, attention?: string, replyMarkup?: object|null }} msg
 */
export function attentionOf({ text, level, alert = null, attention, replyMarkup = null } = {}) {
  if (ATTENTION.includes(attention)) return attention;
  if (replyMarkup) return 'waiting';
  const lines = String(text ?? '').split('\n').map((l) => l.trim().replace(/^\[DRY-RUN[^\]]*\]\s*/, '')).filter(Boolean);
  const marks = [markOf(lines[0] ?? '', Object.keys(MARKS)), ...lines.slice(1).map((l) => markOf(l, ANY_LINE))].filter(Boolean);
  const found = [...(alert ? [ALERTS[alert] ?? 'alarm'] : []), ...marks.map((m) => MARKS[m])];
  return found.length ? ATTENTION[Math.max(...found.map((a) => ATTENTION.indexOf(a)))] : LEVELS[level] ?? 'info';
}
