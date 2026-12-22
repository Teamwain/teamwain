// core/design/tokens.mjs — design tokens of a project: `design/tokens.json` (T19b, issue #398; umbrella #390).
// Colours, font, radius and spacing live in ONE file; the starter reads them, nobody (human or AI) invents a look. Pure apart from reading the default file once.
// Values from a person are data: a hex colour or a short plain name, never CSS, never an instruction. A problem is a human sentence (a warning), a value is never silently replaced.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '#core/i18n/index.mjs';

export const TOKENS_SCHEMA = 'teamwain-design-tokens/1';
export const TOKENS_PATH = 'design/tokens.json';
export const DEFAULT_TOKENS_FILE = join(fileURLToPath(new URL('../../templates', import.meta.url)), 'design', 'tokens.json');
/** Limits (one source). WCAG 2.x AA: 4.5 for text. */
export const TOKEN_LIMITS = Object.freeze({ minTextContrast: 4.5, fontNameMax: 60, radiusMax: 64 });
/** Colours a person may give; the rest (`onPrimary`, `accentSurface`, `border`, ...) is derived or taken from the defaults. */
export const COLOR_INPUTS = Object.freeze(['primary', 'accent', 'surface', 'text']);
/** Keys of a brand answer: `primary=#6B9080; font=Inter; radius=12; logo=https://...` (the logo goes to the brief only). */
export const BRAND_KEYS = Object.freeze([...COLOR_INPUTS, 'font', 'radius', 'logo']);
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FONT_RE = /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u;
const RADIUS_RE = /^\d{1,2}$/;

/** The default tokens (a fresh copy). */
export const defaultTokens = () => JSON.parse(readFileSync(DEFAULT_TOKENS_FILE, 'utf8'));

/** `#abc` / `#AABBCC` -> `#aabbcc`; `null` when it is not a hex colour of 3 or 6 digits. */
export function normalizeHex(v) {
  if (typeof v !== 'string' || !HEX_RE.test(v.trim())) return null;
  const h = v.trim().slice(1).toLowerCase();
  return `#${h.length === 3 ? [...h].map((c) => c + c).join('') : h}`;
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => `#${c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')}`;
/** WCAG relative luminance of a `#rrggbb`. */
export function luminance(hex) {
  const [r, g, b] = rgb(hex).map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two `#rrggbb` (1 .. 21). */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** `ratio` of `a` mixed into `b` (0 = b, 1 = a). */
const mix = (a, b, ratio) => toHex(rgb(a).map((x, i) => x * ratio + rgb(b)[i] * (1 - ratio)));
/** White or black text, whichever reads better on `bg`. */
const readableOn = (bg) => (contrastRatio('#ffffff', bg) >= contrastRatio('#000000', bg) ? '#ffffff' : '#000000');

/**
 * Parses a brand answer: `key=value` pairs separated by `;` (or a new line), keys of `BRAND_KEYS`. Nothing is guessed: a bare colour without a key is not used.
 * @returns {{ values: object, ignored: string[] }} `ignored` = pieces that were not understood (shown to the person as a warning, never silently dropped)
 */
export function parseBrand(text) {
  const values = {};
  const ignored = [];
  for (const piece of String(text ?? '').split(/[;\n]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^([A-Za-z]+)\s*[=:]\s*(.+)$/.exec(piece);
    const key = m?.[1].toLowerCase();
    const known = BRAND_KEYS.find((k) => k.toLowerCase() === key);
    if (!known || Object.hasOwn(values, known)) { ignored.push(piece.slice(0, 40)); continue; }
    values[known] = m[2].trim();
  }
  return { values, ignored };
}

/**
 * Tokens from the defaults + the values a person gave. A value that is not valid is NOT used and is named in `warnings`; a low contrast is a warning too, the colours stay as given.
 * @param {object} [given] `{ primary, accent, surface, text, font, radius }` (strings)
 * @returns {{ tokens: object, warnings: { code: string, text: string }[] }}
 */
export function buildTokens(given = {}, lang = 'en') {
  const tokens = defaultTokens();
  const warnings = [];
  const warn = (code, vars) => warnings.push({ code, text: t(`setup.design.warn.${code}`, vars, lang) });
  const set = new Set();
  for (const k of COLOR_INPUTS) {
    if (given[k] === undefined) continue;
    const hex = normalizeHex(given[k]);
    if (hex) { tokens.color[k] = hex; set.add(k); } else warn('badColor', { key: k, value: String(given[k]).slice(0, 20) });
  }
  if (given.font !== undefined) {
    const f = String(given.font).trim();
    if (f.length <= TOKEN_LIMITS.fontNameMax && FONT_RE.test(f)) { tokens.font.family = f; set.add('font'); } else warn('badFont', { value: f.slice(0, 20) });
  }
  if (given.radius !== undefined) {
    if (RADIUS_RE.test(String(given.radius).trim())) { const px = Number(given.radius); tokens.radius = { sm: `${Math.max(0, px - 2)}px`, md: `${px}px` }; set.add('radius'); } else warn('badRadius', { value: String(given.radius).slice(0, 20) });
  }
  const c = tokens.color;
  // derived colours only when their source was changed (the defaults are already a consistent set)
  if (set.has('primary')) c.onPrimary = readableOn(c.primary);
  if (set.has('accent') || set.has('surface')) c.accentSurface = mix(c.accent, c.surface, 0.08);
  if (set.has('text') || set.has('surface')) c.border = mix(c.text, c.surface, 0.15);
  warnings.push(...contrastWarnings(tokens, lang));
  return { tokens, warnings };
}

/** Contrast problems of a token set as human sentences (text on surface, label on primary). A set that is fine returns `[]`. */
export function contrastWarnings(tokens, lang = 'en') {
  const c = tokens?.color ?? {};
  const out = [];
  for (const [fg, bg, code] of [['text', 'surface', 'contrastText'], ['onPrimary', 'primary', 'contrastPrimary']]) {
    if (!normalizeHex(c[fg]) || !normalizeHex(c[bg])) continue;
    const ratio = contrastRatio(normalizeHex(c[fg]), normalizeHex(c[bg]));
    if (ratio < TOKEN_LIMITS.minTextContrast) out.push({ code, text: t(`setup.design.warn.${code}`, { fg: c[fg], bg: c[bg], ratio: ratio.toFixed(1), min: TOKEN_LIMITS.minTextContrast }, lang) });
  }
  return out;
}

/** File text of a token set (the schema id first). */
export const tokensText = (tokens) => `${JSON.stringify({ schema: TOKENS_SCHEMA, ...tokens }, null, 2)}\n`;
