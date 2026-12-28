// Ported from <upstream> scripts/deploy/lib/redact.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Safe output of errors from `firebase-debug.log` - PURE functions. GitHub masks only registered secrets, and an access token the
// deploy CLI exchanged at run time (ADC) is not registered; so the logic is inverted: only an ALLOWLIST of API-error lines goes
// out, and each line is REDACTED first (before and after the allowlist, so a token is never cut in half at the truncation edge).
import { redactSecrets } from '#core/adapters/redact.mjs';

/** A line may leave only when it is an API error (status code, Google API error name, "Permission ... denied", `[error]`). */
const ALLOW = [
  /PERMISSION_DENIED/,
  /Permission '[A-Za-z0-9_.]+' denied/,
  /UNAUTHENTICATED/,
  /FAILED_PRECONDITION/,
  /RESOURCE_EXHAUSTED/,
  /ALREADY_EXISTS|NOT_FOUND/,
  /HTTP Error: \d{3}/,
  /\[error\]/i,
  /"status":\s*"[A-Z_]+"/,
  /"code":\s*\d{3}/,
  /Error: /,
  /\bFirebaseError\b/,
];

/** What gets removed. Order matters: whole constructs first, bare tokens after. */
const REDACTIONS = [
  // PEM keys (single line, also escaped \\n in JSON)
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED-PRIVATE-KEY]'],
  // Headers and schemes
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]'],
  // JSON/URL fields holding a secret: "access_token": "...", id_token=..., refresh_token, client_secret, private_key...
  [/("?(?:access_token|id_token|refresh_token|subject_token|client_secret|private_key|private_key_id|api_?key|password|secret|authorization)"?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|[^\s,;&}]+)/gi, '$1"[REDACTED]"'],
  // env in a request body: "SOME_TOKEN":"...", "DB_PASSWORD":"..." (names with TOKEN/KEY/SECRET/PASSWORD)
  [/("[A-Za-z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|PASSWD|CREDENTIAL)[A-Za-z0-9_]*"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"[REDACTED]"'],
  // Google access token (ya29.), GitHub tokens, JWT (three base64url parts), API keys
  [/\bya29\.[A-Za-z0-9._-]+/g, '[REDACTED-GOOGLE-TOKEN]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[REDACTED-GITHUB-TOKEN]'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, '[REDACTED-JWT]'],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, '[REDACTED-API-KEY]'],
  // Signed URLs and any query: parameters are removed whole, the path stays (diagnostics survive)
  [/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]+/g, '$1?[REDACTED-QUERY]'],
  // Signatures without a URL (X-Goog-Signature=..., Signature=...)
  [/\b(X-Goog-[A-Za-z-]+|Signature|X-Amz-[A-Za-z-]+)=[^\s&"']+/g, '$1=[REDACTED]'],
  // Anything that looks like a long random string (>= 40 base64/hex characters): the last safety net
  [/\b[A-Za-z0-9_-]{40,}\b/g, '[REDACTED-LONG]'],
];

/** Redact one line: the firebase-log patterns above, then the shared credential patterns of the core. */
export function redact(line) {
  let out = String(line);
  for (const [re, to] of REDACTIONS) out = out.replace(re, to);
  return redactSecrets(out);
}

/** Is the line an API error (allowlist)? Checked on the REDACTED line. */
export function isErrorLine(line) {
  return ALLOW.some((re) => re.test(line));
}

/**
 * Pick the error lines of a `firebase-debug.log` text, redact and truncate them.
 * @param opts.maxLines  at most this many lines (default 40)
 * @param opts.maxChars  at most this many characters per line (default 400)
 */
export function errorLinesFromLog(text, { maxLines = 40, maxChars = 400 } = {}) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw) continue;
    const line = redact(raw);
    if (!isErrorLine(line)) continue;
    out.push(line.length > maxChars ? `${line.slice(0, maxChars)}…` : line);
    if (out.length >= maxLines) break;
  }
  return out;
}
