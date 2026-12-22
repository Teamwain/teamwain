// Redaction of a webhook message / error: generic credentials (core) + webhook URLs and signed-URL parameters. The URL itself IS the secret of a webhook.
import { REDACTED, redactSecrets } from '#core/adapters/redact.mjs';

const URL_PATTERNS = [
  /https:\/\/hooks\.slack(?:-gov)?\.com\/[A-Za-z0-9/_-]+/g,
  /https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+/g,
  /https:\/\/[^\s"'<>]*(?:webhook\.office\.com|logic\.azure\.com|powerplatform\.com|powerautomate\.com)[^\s"'<>]*/g,
];
const SIGNED_PARAM = /([?&](?:sig|signature|token|key|secret|code)=)[^&\s"'<>]+/gi;

/** @param {string} text  @param {string[]} secrets exact values (the configured URLs) to remove wherever they appear, with their path part */
export function redactWebhook(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (typeof s !== 'string' || s.length < 8) continue;
    out = out.replaceAll(s, REDACTED);
    try { const u = new URL(s); const tail = `${u.pathname}${u.search}`; if (tail.length >= 8) out = out.replaceAll(tail, REDACTED); } catch { /* not a URL: the exact value was removed above */ }
  }
  for (const re of URL_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(SIGNED_PARAM, `$1${REDACTED}`);
  return redactSecrets(out);
}
