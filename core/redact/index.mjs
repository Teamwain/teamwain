// core/redact/index.mjs — THE one redaction of secrets (T24e, #569; audits T24 A-S3 / B-N1). Every place that hides a secret before text leaves
// the process (a log line, a notification, an issue comment, an error) calls this module; a local regex next to a call site is a defect
// (the parity test core/redact/__tests__/parity.test.mjs fails for a new one).
//
// Patterns: the token shapes of the secret scan (core/security/secrets.mjs, mirrored for the browser in ./patterns.mjs, a test keeps both equal: sk-ant-, sk-, ghp_, github_pat_, Cloudflare, Stripe, Slack,
// AWS, Supabase, JWT ...) plus the generic shapes that have no known prefix (Bearer / Authorization, user:password@host, NAME=value assignments,
// PEM blocks). Redaction is deliberately greedy: a needlessly covered word costs nothing, a leaked token a lot (the scan skips placeholders, this does not).
// 🔴 The module never logs or returns a matched value; it only replaces it.
import { PATTERNS } from './patterns.mjs'; // no Node module: this file also runs in a browser (T73d)

export const REDACTED = '[REDACTED]';
/** Probe used by the adapter contract: a text that `redactSecrets` must change. Built from parts so no scanner sees a token in this file. */
export const REDACTION_PROBE = ['ghp', '_0123456789abcdefghijABCDEFGHIJ'].join('');

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const PEM_BLOCK = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
/** Shorter / looser shapes than the scan (a truncated token in an error line is still a token). `{{M}}` is the marker. */
const LOOSE = [
  [/\bsk-ant-[A-Za-z0-9_-]+/g, '{{M}}'],
  [/\bsk-[A-Za-z0-9_-]{6,}/g, '{{M}}'], // OpenAI (sk-, sk-proj-); `risk-based`, `task-force` have no word boundary before `sk-`
  [/\bgh[pousr]_[A-Za-z0-9]+/g, '{{M}}'],
  [/\bgithub_pat_[A-Za-z0-9_]+/g, '{{M}}'],
  [/\btrig_[A-Za-z0-9]{4,}/g, '{{M}}'], // id of a Claude routine
  [/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '{{M}}'], // chat bot token
];
/** Shapes without a prefix. The first group is kept (`Bearer `, `NAME=`, `user:`), the value goes. */
const GENERIC = [
  [/\b(authorization\s*[:=]\s*)(?:bearer|basic|token)\s+\S+/gi, '$1{{M}}'],
  [/\b(bearer|basic)(\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1$2{{M}}'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '{{M}}'], // JWT
  [/(:\/\/[^\s:@/]+:)[^\s@/]+@/g, '$1{{M}}@'], // user:password@host
  [/\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|HMAC)[A-Za-z0-9_]*\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi, '$1{{M}}'],
];

/** Names of the shapes this module covers (for the parity test): the secret-scan types + the loose / generic ones. */
export const COVERED_TYPES = Object.freeze([...new Set(PATTERNS.map((p) => p.type))]);

const fill = (to, marker) => (...m) => to.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? '').replace('{{M}}', () => marker);

/**
 * Cover everything in `text` that looks like a credential.
 * @param {unknown} text
 * @param {{ marker?: string, ansi?: boolean }} [opt] marker: replacement (default `[REDACTED]`); ansi: also strip terminal colour codes (logs).
 * @returns {string}
 */
export function redactSecrets(text, { marker = REDACTED, ansi = false } = {}) {
  let out = String(text ?? '');
  if (ansi) out = out.replace(ANSI, '');
  out = out.replace(PEM_BLOCK, () => marker);
  for (const { re } of PATTERNS) out = out.replace(new RegExp(re.source, re.flags), () => marker);
  for (const [re, to] of [...LOOSE, ...GENERIC]) out = out.replace(new RegExp(re.source, re.flags), fill(to, marker));
  return out;
}

// A password in the text of a macro (VBA), T73f: `Unprotect "x"`, `Password:="x"`, `Const PASSWORD As String = "x"`, `"...;Pwd=x;..."`.
const VBA_KEY = 'password|passwd|pwd|heslo|passwort|kennwort';
const VBA_STRING = /("(?:[^"\n]|"")*(?:"|$))/;
const VBA_WORD = new RegExp(`${VBA_KEY}|\\b(?:un)?protect`, 'i');
// every repetition has a cap: the text is untrusted and a line of it may be long
const VBA_NUMBER = new RegExp(`((?:(?:${VBA_KEY})\\w{0,60}|\\b(?:un)?protect)(?:\\s{1,9}As\\s{1,9}\\w{1,60})?(?:\\s{0,9}:?=)?\\s{0,9})\\d[\\d.]*`, 'gi');
const VBA_PAIR = new RegExp(`((?:${VBA_KEY})\\w{0,60}\\s{0,9}=\\s{0,9})(?:""[^"\\n]*""|'[^'\\n]*'|[^;"\\n]+)`, 'gi');
const VBA_OPEN = new RegExp(`(?:${VBA_KEY})\\w{0,60}\\s{0,9}=\\s{0,9}"?$`, 'i'); // `"...;Pwd=" & "x"`: the value is in the next string

/**
 * The text of a macro without its passwords, then `redactSecrets`. From a word like `Password` or `Unprotect` on, every "string" of the statement line goes
 * (greedy on purpose). `redactSecrets` alone reads `Password:="x"` as `Password:` with the value `=`, and its output must not change for the other callers.
 * A password kept under an ordinary name (`p = "x"`) cannot be recognised.
 */
export function redactMacro(text, { marker = REDACTED } = {}) {
  let armed = false, goesOn = false;
  const lines = String(text ?? '').split(/(\r\n?|\n)/).map((line, n) => {
    if (n % 2) return line;
    if (!goesOn) armed = false;
    goesOn = /\s_\s*$/.test(line); // ` _` at the end: the statement goes on in the next line
    return line.split(VBA_STRING).map((part, i) => {
      if (i % 2 === 0) {
        armed ||= VBA_WORD.test(part);
        return part.replace(VBA_NUMBER, (_, before) => before + marker);
      }
      if (armed) return part === '""' ? part : marker;
      armed = VBA_OPEN.test(part);
      return part.replace(VBA_PAIR, (_, before) => before + marker);
    }).join('');
  });
  return redactSecrets(lines.join(''), { marker });
}

/** An error / value as ONE redacted line, cut to `max` characters: the first non-empty line, redacted BEFORE the cut (a token is never cut in half and left). */
export function redactLine(value, { max = 200, marker = REDACTED } = {}) {
  const raw = value instanceof Error || (value && typeof value === 'object' && 'message' in value) ? value.message : value;
  const text = redactSecrets(raw, { marker });
  return (text.split('\n').find((l) => l.trim() !== '') ?? '').trim().slice(0, max);
}

/** Remove one known secret VALUE (e.g. the token this process holds) from a text, then redact by shape. An empty / short value is ignored (it would blank the text). */
export function redactValue(text, secret, opt = {}) {
  const base = String(text ?? '');
  const cleaned = typeof secret === 'string' && secret.length >= 8 ? base.replaceAll(secret, opt.marker ?? REDACTED) : base;
  return redactSecrets(cleaned, opt);
}

/** The parts `redactSecrets` closes over, for the generated inline copy in the session workflows (scripts/workflows/result-scan.mjs). Nothing else uses it. */
export const INLINE_PARTS = Object.freeze({ ANSI, PEM_BLOCK, LOOSE, GENERIC, fill });
