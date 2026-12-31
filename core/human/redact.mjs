// core/human/redact.mjs — a log tail that is safe to show (T10g, issue #257): secrets are covered BEFORE the lines are cut, never after.
// The patterns are core/redact (T24e, #569: one module for the whole project); this file only adds the log-tail helpers.
// Redaction here is deliberately greedy (a placeholder-looking value is covered too): a needlessly covered line costs nothing, a leaked token a lot.
import { redactSecrets as redactAll } from '#core/redact/index.mjs';
import { MAX_LINE_CHARS, MAX_NAME_CHARS, TAIL_LINES } from './constants.mjs';

export const REDACTED = '[redacted]';
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z /;

/** Covers every secret-looking value in a text (the text is never shortened here). The shapes are core/redact (one source); only the marker and the colour-code strip are local. */
export function redactSecrets(text) {
  return redactAll(text, { marker: REDACTED, ansi: true });
}

/** The last `n` non-empty lines of a log, redacted, without Actions timestamps, each cut to MAX_LINE_CHARS. @returns {string} */
export function safeTail(log, n = TAIL_LINES) {
  const lines = redactSecrets(log).replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(STAMP, '').trimEnd()).filter((l) => l !== '');
  return lines.slice(-n).map((l) => (l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}…` : l)).join('\n');
}

/** A name from a run (job, step, workflow) as one safe markdown line: no control characters, no markup, cut. */
export function plainName(value) {
  const s = redactSecrets(String(value ?? '')).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[`<>|\[\]*_#]/g, '').replace(/\s+/g, ' ').trim();
  return s.length > MAX_NAME_CHARS ? `${s.slice(0, MAX_NAME_CHARS)}…` : s;
}

/** A fenced code block that the content cannot break out of (the fence is longer than any run of backticks inside). */
export function fence(text) {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return `${f}\n${text}\n${f}`;
}
