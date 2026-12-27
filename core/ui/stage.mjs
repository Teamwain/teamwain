// core/ui/stage.mjs — the files of the dashboard (`ui/` of the teamwain package) as an explicit list (T10e, #259).
// Used by the local server (it serves ONLY these names) and by the workflow task (it copies them into the dashboard slot `.teamwain/ui` that deploy-pages publishes as `teamwain/`).
import { mkdirSync, readdirSync, copyFileSync, lstatSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UI_DIR = fileURLToPath(new URL('../../ui/', import.meta.url));
/** T86a (#777): the look (theme, fonts, mark) is published next to the page as `brand/`; `brand/` stays its only source. */
export const BRAND_DIR = fileURLToPath(new URL('../../brand/', import.meta.url));
/** Files of `ui/` that are not part of the page (the CommonJS marker for node). */
export const NOT_PUBLISHED = Object.freeze(['package.json']);
export const MIME = Object.freeze({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' });

/** Relative POSIX paths of the page files (regular files only, no links), sorted. */
export function uiFiles(dir = UI_DIR) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { const rel = relative(dir, p).split(sep).join('/'); if (!NOT_PUBLISHED.includes(rel)) out.push(rel); }
    }
  };
  walk(dir);
  return out.sort();
}

/** Everything the published page needs: the files of `ui/` and the look as `brand/...`; each with the file it comes from. */
export function pageFiles(src = UI_DIR, brand = BRAND_DIR) {
  return [...uiFiles(src).map((rel) => [rel, join(src, rel)]), ...uiFiles(brand).map((rel) => [`brand/${rel}`, join(brand, rel)])];
}

/** Copies the page files into `dest` (created); returns the relative names. A file that is a link in the source is never copied. */
export function copyUi(dest, src = UI_DIR, brand = BRAND_DIR) {
  const files = pageFiles(src, brand);
  for (const [rel, from] of files) {
    if (lstatSync(from).isSymbolicLink()) continue;
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    copyFileSync(from, join(dest, rel));
  }
  return files.map(([rel]) => rel);
}
