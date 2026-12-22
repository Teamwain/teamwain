// Bundles the built PR previews into the Pages site (T52b, #587): the branch `teamwain-previews` (folders `pr-<N>/`) becomes `<site>/preview/pr-<N>/` of the SAME deploy as production.
// Production always comes from the default branch; a preview only ADDS files below `preview/` and never overwrites anything. No project code runs here; every folder is checked again
// (links, forbidden names, size caps). A missing branch = no change. A bad folder is skipped with a reason, it never blocks the production deploy.
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MISSING_REF, realGit } from './preview-publish.mjs';
import { PREVIEW_BRANCH, listSite, prNumber } from './preview.mjs';

/** Sub-folder of the site that receives the previews (`/<repo>/preview/pr-<N>/`). */
export const BUNDLE_TARGET = 'preview';
/** Cap of ALL previews together (Pages sites may be 1 GB; production + dashboard + previews must stay far below). Newest PRs are bundled first. */
export const MAX_TOTAL_BYTES = 300 * 1024 * 1024;
const FOLDER_RE = /^pr-([1-9][0-9]{0,8})$/;

/** PR numbers of the folders `pr-<N>` in a folder, newest (highest) first; links, files and other names are ignored. */
export function previewNumbers(src) {
  return readdirSync(src, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.isSymbolicLink())
    .map((e) => FOLDER_RE.exec(e.name)?.[1])
    .filter((n) => n && prNumber(n))
    .sort((a, b) => Number(b) - Number(a));
}

/**
 * Copies the checked-out branch `src` into `<site>/preview/`.
 * @param {{ site: string, src: string, maxTotal?: number }} o
 * @returns {{ status: 'bundled'|'none'|'exists', bundled: string[], skipped: { name: string, reason: string }[], bytes: number }}
 *   `exists` = the build has its own `preview` path: it is never touched and nothing is bundled.
 */
export function bundlePreviews({ site, src, maxTotal = MAX_TOTAL_BYTES }) {
  const numbers = previewNumbers(src);
  if (!numbers.length) return { status: 'none', bundled: [], skipped: [], bytes: 0 };
  const target = join(site, BUNDLE_TARGET);
  try { lstatSync(target); return { status: 'exists', bundled: [], skipped: [], bytes: 0 }; } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  const bundled = []; const skipped = []; let bytes = 0;
  for (const n of numbers) {
    const name = `pr-${n}`;
    try {
      const files = listSite(join(src, name));
      if (!files.some((f) => f.rel === 'index.html')) throw new Error('no index.html');
      const size = files.reduce((sum, f) => sum + f.size, 0);
      if (bytes + size > maxTotal) { skipped.push({ name, reason: 'over the total size cap' }); continue; }
      mkdirSync(join(target, name), { recursive: true });
      cpSync(join(src, name), join(target, name), { recursive: true });
      bytes += size; bundled.push(name);
    } catch (e) { rmSync(join(target, name), { recursive: true, force: true }); skipped.push({ name, reason: String(e?.message ?? e).split('\n')[0].slice(0, 160) }); }
  }
  return { status: bundled.length ? 'bundled' : 'none', bundled, skipped, bytes };
}

/**
 * Fetches the tip of the branch into a fresh folder (read only: the token is needed for a private repository only).
 * @returns {{ dir: string, drop: () => void } | null} `null` = the branch does not exist yet
 */
export function fetchPreviews({ url, env = {}, git = realGit, tmp = tmpdir() }) {
  const dir = mkdtempSync(join(tmp, 'teamwain-previews-'));
  const drop = () => rmSync(dir, { recursive: true, force: true });
  const run = (args) => git(args, { cwd: dir, env });
  try {
    for (const args of [['init', '-q'], ['remote', 'add', 'origin', url]]) { if (run(args).status !== 0) throw new Error(`git ${args[0]} failed`); }
    const f = run(['fetch', '-q', '--depth=1', 'origin', PREVIEW_BRANCH]);
    if (f.status !== 0) {
      if (MISSING_REF.test(f.stderr)) { drop(); return null; }
      throw new Error(`git fetch failed: ${String(f.stderr).split('\n')[0].slice(0, 200)}`);
    }
    if (run(['checkout', '-q', '-f', '--detach', 'FETCH_HEAD']).status !== 0) throw new Error('git checkout failed');
    rmSync(join(dir, '.git'), { recursive: true, force: true }); // only the files go on; nothing of the repository is bundled
    return { dir, drop };
  } catch (e) { drop(); throw e; }
}
