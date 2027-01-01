// Turns a caught error into a short, safe text for a GitHub issue (T18a, issue #359). Pure: no browser, no network, no framework (the UI layer passes everything in).
// Safe = no query string or hash of the URL, no e-mail, no token or password, bounded length. The app holds NO token: the person opens a prefilled issue form and sends it themselves.
// Keep this file identical in the web and the Expo starter (a test of teamwain compares them).

/** Limits (one source). `urlMax` and the stack numbers keep the whole link far below the ~8000 characters GitHub accepts. */
export const REPORT_LIMITS = Object.freeze({ messageMax: 300, titleMax: 70, stackLines: 8, stackMax: 1200, urlMax: 200, versionMax: 40, fingerprintLength: 8 });
/** The issue form of the starter (`.github/ISSUE_TEMPLATE/app-error.yml`) and the id of its text field that receives the report. */
export const REPORT_FORM = Object.freeze({ template: 'app-error.yml', field: 'report', labels: 'teamwain:bug,app-error' });

const REDACTED = '[redacted]';
/** What must never leave the device in a report: each pattern is replaced by `[redacted]`. Order matters (the specific ones first). */
const SENSITIVE: readonly RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, // e-mail address
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, // JSON web token
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{12,})/g, // well-known token shapes
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b[\w-]*(?:token|secret|password|passwd|pwd|api[_-]?key|apikey|authorization|auth|credential|session)[\w-]*\s*[:=]\s*["']?[^\s"'&,;]+/gi, // key = value of a secret-looking name
  /\b[A-Fa-f0-9]{32,}\b/g, // long hex string (hash, key)
  /\b[A-Za-z0-9+/_-]{40,}={0,2}/g, // long base64-like string (not a path: those contain dots or slashes between short words)
];

/** Removes what looks personal or secret, folds white space and cuts to `max` characters (an ellipsis marks the cut). */
export function sanitizeText(text: unknown, max: number): string {
  let out = typeof text === 'string' ? text : '';
  for (const re of SENSITIVE) out = out.replace(re, REDACTED);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > max ? `${out.slice(0, Math.max(0, max - 1))}…` : out;
}

/** The address without user info, query string and hash. Anything that is not an http(s) or file address gives an empty string. No `URL` class (not complete in every runtime). */
export function safeUrl(raw: unknown, max: number = REPORT_LIMITS.urlMax): string {
  if (typeof raw !== 'string') return '';
  const m = raw.trim().match(/^(https?|file):\/\/(?:[^/?#@]*@)?([^/?#]*)([^?#]*)/i);
  if (!m) return '';
  const out = `${m[1].toLowerCase()}://${m[2]}${m[3]}`;
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/** Stack text: addresses inside it lose query and hash, secrets are removed, only the first lines are kept. */
export function sanitizeStack(stack: unknown): string {
  if (typeof stack !== 'string') return '';
  const lines = stack.split('\n').slice(0, REPORT_LIMITS.stackLines).map((l) => l.replace(/(?:https?|file):\/\/[^\s)]+/gi, (u) => safeUrl(u) || '[address]'));
  const out = lines.join('\n').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, REDACTED);
  return SENSITIVE.slice(1).reduce((acc, re) => acc.replace(re, REDACTED), out).slice(0, REPORT_LIMITS.stackMax);
}

/** Name of the first function in a stack (Chrome `at f (…)`, Firefox/Safari `f@…`); file names and numbers change with every build, function names do not. */
function topFunction(stack: string): string {
  for (const line of stack.split('\n')) {
    const m = line.match(/^\s*at\s+(?:async\s+)?([^\s(]+)\s*\(/) ?? line.match(/^\s*([^\s@]+)@/);
    if (m) return m[1].replace(/[^\w$.<>]/g, '');
  }
  return '';
}

/** 8 hex characters of an FNV-1a hash: the same error gives the same text, so repeated reports can be found by the title. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0').slice(0, REPORT_LIMITS.fingerprintLength);
}

/** What an error looks like: a real `Error`, a rejection reason that is a string or anything else. */
export function describeError(error: unknown): { name: string; message: string; stack: string } {
  if (error !== null && typeof error === 'object') {
    const e = error as { name?: unknown; message?: unknown; stack?: unknown };
    return { name: typeof e.name === 'string' ? e.name : 'Error', message: typeof e.message === 'string' ? e.message : '', stack: typeof e.stack === 'string' ? e.stack : '' };
  }
  return { name: 'Error', message: typeof error === 'string' ? error : '', stack: '' };
}

/** Stable fingerprint: error name + message with numbers folded + top function. Line numbers, build hashes and ids in the message do not change it. */
export function fingerprint(error: unknown): string {
  const { name, message, stack } = describeError(error);
  const normalized = sanitizeText(message, REPORT_LIMITS.messageMax).replace(/\d+/g, '#');
  return fnv1a(`${name}|${normalized}|${topFunction(stack)}`);
}

export type ErrorReport = { title: string; fingerprint: string; text: string };

/** The report: a title with the fingerprint (for finding duplicates) and a short technical text. `url` and `version` come from the UI layer. */
export function buildReport(input: { error: unknown; url?: string; version?: string }): ErrorReport {
  const { name, message, stack } = describeError(input.error);
  const print = fingerprint(input.error);
  const shortMessage = sanitizeText(message, REPORT_LIMITS.messageMax) || '(no message)';
  const safeName = sanitizeText(name, 40) || 'Error';
  const title = `App error: ${sanitizeText(`${safeName}: ${shortMessage}`, REPORT_LIMITS.titleMax)} [${print}]`;
  const lines = [
    `Error: ${safeName}: ${shortMessage}`,
    `Fingerprint: ${print}`,
    `Version: ${sanitizeText(input.version ?? '', REPORT_LIMITS.versionMax) || 'unknown'}`,
    `Page: ${safeUrl(input.url) || 'unknown'}`,
    '',
    'Stack (shortened):',
    sanitizeStack(stack) || '(none)',
  ];
  return { title, fingerprint: print, text: lines.join('\n') };
}

/** `owner/name` of a GitHub repository, or an empty string when the value is not one (so a wrong setting never makes a strange link). */
export const cleanRepo = (repo: unknown): string => (typeof repo === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(repo.trim()) ? repo.trim() : '');

/** The repository of an app served from GitHub Pages (`<owner>.github.io/<repo>/`); empty for any other address. */
export function repoFromPagesUrl(hostname: unknown, pathname: unknown): string {
  const host = typeof hostname === 'string' ? hostname.toLowerCase().match(/^([a-z0-9-]+)\.github\.io$/) : null;
  const repo = typeof pathname === 'string' ? pathname.split('/')[1] : '';
  return host && repo ? cleanRepo(`${host[1]}/${repo}`) : '';
}

/** Link that opens the prefilled issue form (`/issues/new?template=…&title=…&report=…`), or an empty string when the repository is not known. The person still has to press "Submit". */
export function reportUrl(repo: unknown, report: ErrorReport): string {
  const clean = cleanRepo(repo);
  if (!clean) return '';
  const q = [['template', REPORT_FORM.template], ['labels', REPORT_FORM.labels], ['title', report.title], [REPORT_FORM.field, report.text]];
  return `https://github.com/${clean}/issues/new?${q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}
