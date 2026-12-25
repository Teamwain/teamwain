// Redaction of a Codemagic message / error: generic credentials (core) + the token value + the auth header. The token is the only secret of this adapter.
import { REDACTED, redactSecrets } from '#core/adapters/redact.mjs';
import { AUTH_HEADER } from './constants.mjs';

const HEADER_RE = new RegExp(`(${AUTH_HEADER}\\s*[:=]\\s*)\\S+`, 'gi');

/** @param {string} text  @param {string[]} secrets exact values (the configured token) removed wherever they appear */
export function redactCodemagic(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) if (typeof s === 'string' && s.length >= 8) out = out.replaceAll(s, REDACTED);
  return redactSecrets(out.replace(HEADER_RE, `$1${REDACTED}`));
}
