// Design tokens -> the theme of the app (T19c1, issue #412; web starter: T19b #398, rules: core/design/tokens.mjs of the factory). Pure: no React, no file, no network; the UI layer (../ui/theme.ts) passes the parsed file in.
// A value that is not valid (not a hex colour, not a size, not a plain font name) is NEVER passed on: the starter default is used and the key is named in `skipped`, so the app always draws and nobody sees a silent guess.
// This is the only place of the starter with a colour written as a literal (the fallback below): screens take everything from the theme.

type Group = Record<string, unknown> | undefined;
type TokenFile = { color?: Group; radius?: Group; space?: Group; font?: { family?: unknown } } | null | undefined;

export type Theme = {
  color: { primary: string; onPrimary: string; surface: string; text: string; accent: string; accentSurface: string; border: string; danger: string; dangerSurface: string };
  radius: { sm: number; md: number };
  space: { xs: number; sm: number; md: number; lg: number };
  /** `undefined` = the system font (a font that is not a plain name is not used). */
  fontFamily: string | undefined;
};

/** The starter look = templates/design/tokens.json of the factory (same values). Used for every key the project file does not give or gives wrongly. */
export const FALLBACK: Theme = {
  color: { primary: '#1f4fd8', onPrimary: '#ffffff', surface: '#ffffff', text: '#12151b', accent: '#4b5563', accentSurface: '#f6f7f8', border: '#e2e4e8', danger: '#c53030', dangerSurface: '#fff5f5' },
  radius: { sm: 10, md: 12 },
  space: { xs: 6.4, sm: 8, md: 12, lg: 16 },
  fontFamily: undefined,
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const SIZE = /^(\d{1,3}(?:\.\d{1,2})?)(px|rem)$/;
const FONT = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,59}$/u;
const REM = 16; // 1rem in dp: the tokens of the web are in px / rem, the phone wants plain numbers

/** `#abc` / `#AABBCC` -> `#aabbcc`; `null` when it is not a hex colour of 3 or 6 digits (as normalizeHex of the factory). */
export function normalizeHex(v: unknown): string | null {
  if (typeof v !== 'string' || !HEX.test(v.trim())) return null;
  const h = v.trim().slice(1).toLowerCase();
  return `#${h.length === 3 ? [...h].map((c) => c + c).join('') : h}`;
}

/** `8px` -> 8, `0.5rem` -> 8; `null` for anything else (a unit-less number, `calc(...)`, a negative size). */
export function sizeToNumber(v: unknown): number | null {
  const m = typeof v === 'string' ? SIZE.exec(v.trim()) : null;
  return m ? Number(m[1]) * (m[2] === 'rem' ? REM : 1) : null;
}

/** The theme of a parsed `design/tokens.json` (anything else, even `null` or a string, gives the fallback). `skipped` = the keys whose value was not valid, like `color.primary`. */
export function buildTheme(tokens: unknown): { theme: Theme; skipped: string[] } {
  const file: TokenFile = tokens !== null && typeof tokens === 'object' && !Array.isArray(tokens) ? (tokens as TokenFile) : null;
  const skipped: string[] = [];
  const pick = <T>(group: Group, key: string, read: (v: unknown) => T | null, fallback: T, path: string): T => {
    const v = group !== null && typeof group === 'object' && !Array.isArray(group) && Object.hasOwn(group, key) ? group[key] : undefined;
    if (v === undefined) return fallback;
    const ok = read(v);
    if (ok === null) { skipped.push(`${path}.${key}`); return fallback; }
    return ok;
  };
  const colors = Object.fromEntries(Object.entries(FALLBACK.color).map(([k, d]) => [k, pick(file?.color, k, normalizeHex, d, 'color')])) as Theme['color'];
  const radius = Object.fromEntries(Object.entries(FALLBACK.radius).map(([k, d]) => [k, pick(file?.radius, k, sizeToNumber, d, 'radius')])) as Theme['radius'];
  const space = Object.fromEntries(Object.entries(FALLBACK.space).map(([k, d]) => [k, pick(file?.space, k, sizeToNumber, d, 'space')])) as Theme['space'];
  const family = file?.font?.family;
  let fontFamily: string | undefined;
  if (typeof family === 'string' && family !== 'system-ui' && FONT.test(family)) fontFamily = family;
  else if (family !== undefined && family !== 'system-ui') skipped.push('font.family');
  return { theme: { color: colors, radius, space, fontFamily }, skipped };
}
