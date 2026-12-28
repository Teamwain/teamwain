// Redaction of an EAS CLI message / error: generic credentials (core) + the token value AND every 12-character piece of it (a CLI may wrap or cut a line).
import { REDACTED, redactSecrets } from '#core/adapters/redact.mjs';

const WINDOW = 12;
const MIN_SECRET = 8;

/** @param {string} text  @param {string[]} secrets exact values (the configured token) removed wherever they appear, whole or in pieces */
export function redactEas(text, secrets = []) {
  let out = String(text ?? '');
  const real = secrets.filter((s) => typeof s === 'string' && s.length >= MIN_SECRET);
  for (const s of real) out = out.replaceAll(s, REDACTED);
  for (const s of real) {
    const w = Math.min(WINDOW, s.length);
    for (let i = 0; i + w <= s.length; i += 1) out = out.replaceAll(s.slice(i, i + w), REDACTED);
  }
  return redactSecrets(out);
}
