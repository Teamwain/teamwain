// Design tokens -> CSS variables (T19b, issue #398). The ONLY place that reads `design/tokens.json` (project root): colours, font, radius and spacing live there and nowhere else.
// style.css and the components use `var(--color-...)`, `var(--radius-...)`, `var(--space-...)`, `var(--font-family)`; a colour written into src/ui is a finding (the factory test checks it).
// Values are checked before they become CSS: a value that is not a hex colour / a size / a plain font name is skipped, never passed on as it is.
import raw from '../../design/tokens.json?raw';

const HEX = /^#[0-9a-f]{6}$/i;
const SIZE = /^\d{1,3}(\.\d{1,2})?(px|rem)$/;
const FONT = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,59}$/u;
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

type Group = Record<string, unknown> | undefined;
type TokenFile = { color?: Group; radius?: Group; space?: Group; font?: { family?: unknown } } | null;

/** `color.onPrimary` -> `--color-on-primary`, `radius.md` -> `--radius-md`, `space.lg` -> `--space-lg`, `font.family` -> `--font-family`. */
export function cssVars(tokens: TokenFile): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tokens?.color ?? {})) if (typeof v === 'string' && HEX.test(v)) out[`--color-${kebab(k)}`] = v;
  for (const group of ['radius', 'space'] as const) {
    for (const [k, v] of Object.entries(tokens?.[group] ?? {})) if (typeof v === 'string' && SIZE.test(v)) out[`--${group}-${kebab(k)}`] = v;
  }
  const family = tokens?.font?.family;
  if (typeof family === 'string' && FONT.test(family)) out['--font-family'] = family === 'system-ui' ? 'system-ui, sans-serif' : `"${family}", system-ui, sans-serif`;
  return out;
}

/** Sets the variables on the page and the browser bar colour (the manifest keeps the starter colours until the design is applied there too). */
export function applyTokens(root: HTMLElement = document.documentElement): void {
  let tokens: TokenFile;
  try { tokens = JSON.parse(raw) as TokenFile; } catch { console.warn('design/tokens.json could not be read: the page has no colours'); return; }
  for (const [name, value] of Object.entries(cssVars(tokens))) root.style.setProperty(name, value);
  const primary = tokens?.color?.primary;
  if (typeof primary === 'string' && HEX.test(primary)) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', primary);
}

applyTokens();
