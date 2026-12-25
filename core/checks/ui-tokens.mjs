// T19c2 (#440): ui-tokens gate - a PR must not bring a colour or a font "from the head" into the UI; the look lives in design/tokens.json.
// Scans only ADDED lines of the diff against the default branch (an old colour on an unchanged line never fails a PR), only in the UI files of the profile
// (`design.uiGlobs` or the default of `app.profile`), never in the token files themselves (`design.tokenFiles`, exact paths).
// Allowed only by a line `ui-tokens-ok: <reason of at least 5 words>` in the PR description (UI_TOKENS_PR_BODY, else SLOP_PR_BODY: the same PR text).
// The text of the PR is untrusted: it is only compared with a regexp. The config comes from the trusted copy of the project (the CLI), never from the PR tree.
// Pure functions + `runUiTokens` (reads git, writes nothing).
import { execFileSync } from 'node:child_process';
import { matcher, parseDiff, resolveBase } from './slop-guard.mjs';

/** Profiles that have a UI to check -> default UI globs (one source). `unsure` / unknown = the web default; a profile without a UI (python-data, native) = nothing to check. */
export const UI_GLOBS_BY_PROFILE = Object.freeze({
  'web-pwa': Object.freeze(['src/ui/**/*.ts', 'src/ui/**/*.tsx', 'src/ui/**/*.css']),
  'web-auth': Object.freeze(['src/ui/**/*.ts', 'src/ui/**/*.tsx', 'src/ui/**/*.css']),
  expo: Object.freeze(['src/ui/**']),
  flutter: Object.freeze(['lib/ui/**/*.dart']),
});
export const DEFAULT_PROFILE = 'web-pwa';
/** The files where colours and fonts are written on purpose (the starters: tokens.ts, theme.ts, theme.dart; the source of truth: design/tokens.json). Exact paths. */
export const DEFAULT_TOKEN_FILES = Object.freeze(['design/tokens.json', 'src/ui/tokens.ts', 'src/ui/theme.ts', 'lib/ui/theme.dart']);
/** The exception line needs a reason of at least this many words. */
export const MIN_REASON_WORDS = 5;
const EXCERPT = 80;

// A hex colour: not part of a word, a path, an HTML entity (`&#123;`), a private field (`this.#abc`) or a longer name (`#abcd-x`).
const HEX_RE = /(?<![\w&.#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
// rgb( / rgba( / hsl( / hsla( - but `rgb(var(--token) / 50%)` takes its colour from a token.
const FUNC_RE = /\b(?:rgba?|hsla?)\s*\((?!\s*var\()/i;
// Flutter: Color(0xFF...), Color.fromARGB(, Color.fromRGBO(.
const DART_RE = /\bColor\s*\(\s*0x[0-9a-fA-F]+|\bColor\.from(?:ARGB|RGBO)\s*\(/;
// `font-family: ...` (CSS) and `fontFamily: ...` / `fontFamily = ...` (TS, Dart); the value is what follows.
const FONT_RE = /\b(font-family|fontFamily)\s*[:=]\s*(.*)$/;
const VAR_OR_KEYWORD_RE = /^(?:var\(|(?:inherit|initial|unset|revert)\b)/i;
const OK_LINE_RE = /^[ \t>*-]*ui-tokens-ok:[ \t]*(\S.*)$/im;

/** Code of a line without comments: inline `/* .. */` and a trailing ` // ..` are cut, a whole-line comment (`//`, an open `/*`, a doc line ` * text`) is empty. `* { .. }` (CSS selector) stays code. */
function codeOf(line) {
  const code = String(line).replace(/\/\*.*?\*\//g, '').replace(/(^|\s)\/\/.*$/, '');
  return /^\s*(?:\/\*|\*(?!\s*[{,:]))/.test(code) ? '' : code;
}

/** Kind of the finding on one line (`color` | `font`) or null. */
export function findingOf(line) {
  const code = codeOf(line);
  if (!code.trim()) return null;
  if (HEX_RE.test(code) || FUNC_RE.test(code) || DART_RE.test(code)) return 'color';
  const m = FONT_RE.exec(code);
  if (!m) return null;
  const value = m[2].replace(/[;,]\s*$/, '').trim();
  if (VAR_OR_KEYWORD_RE.test(value)) return null;
  // CSS (`font-family`): anything but var(--x) is a font written by hand. TS / Dart (`fontFamily`): only a string literal is (`fontFamily: tokens.font` reads a token).
  if (m[1] === 'font-family') return 'font';
  return /^[\s({[]*['"`]/.test(value) ? 'font' : null;
}

/** The reason of the exception line when it is valid (>= 5 words), `short` when the line is there but too short, else null. */
export function okReason(texts) {
  let short = false;
  for (const t of texts) {
    const m = OK_LINE_RE.exec(String(t ?? ''));
    if (!m) continue;
    const reason = m[1].trim();
    if (reason.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= MIN_REASON_WORDS) return { reason };
    short = true;
  }
  return short ? { short: true } : null;
}

/** UI globs: the config, else the default of the profile (`unsure` / none = the web default; a profile without a UI = nothing to check). */
export function uiGlobsOf({ design, profile }) {
  if (Array.isArray(design?.uiGlobs) && design.uiGlobs.length) return design.uiGlobs;
  return UI_GLOBS_BY_PROFILE[!profile || profile === 'unsure' ? DEFAULT_PROFILE : profile] ?? [];
}

/** Findings in the added lines: [{ file, kind, text }]. Token files are never scanned; the excerpt names the line. */
export function scan({ perFile, uiGlobs, tokenFiles = DEFAULT_TOKEN_FILES }) {
  const isUi = matcher(uiGlobs);
  const tokens = new Set(tokenFiles);
  const out = [];
  for (const [file, { added }] of perFile) {
    if (tokens.has(file) || !isUi(file)) continue;
    for (const line of added) {
      const kind = findingOf(line);
      if (kind) out.push({ file, kind, text: line.trim().slice(0, EXCERPT) });
    }
  }
  return out;
}

/**
 * Pure verdict: problems `{ code, vars }` (the CLI renders them from the catalog `gate.uitokens.<code>`).
 * A valid `ui-tokens-ok:` allows the findings; a line that is there but too short is its own problem (so the author sees why it did not count).
 */
export function evaluate({ perFile, design, profile = DEFAULT_PROFILE, okTexts = [] }) {
  const findings = scan({ perFile, uiGlobs: uiGlobsOf({ design, profile }), tokenFiles: design?.tokenFiles ?? DEFAULT_TOKEN_FILES });
  const ok = findings.length ? okReason(okTexts) : null;
  const problems = [];
  if (findings.length && !ok?.reason) {
    for (const f of findings) problems.push({ code: f.kind, vars: { file: f.file, text: f.text } });
    if (ok?.short) problems.push({ code: 'okShort', vars: { min: MIN_REASON_WORDS } });
  }
  return { problems, info: { findings: findings.length, allowed: ok?.reason ?? null } };
}

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

/** IO part: `git diff -U0` against the merge-base (no base = nothing measured). `prBody` is untrusted text, only searched for `ui-tokens-ok:`. */
export function runUiTokens({ root, design, profile, base, prBody = '' }) {
  const mergeBase = resolveBase(root, base);
  const perFile = mergeBase ? parseDiff(git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '-M', mergeBase])) : new Map();
  return { ...evaluate({ perFile, design, profile, okTexts: [prBody] }), base: mergeBase };
}
