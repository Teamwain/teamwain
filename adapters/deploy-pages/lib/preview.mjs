// PR preview of a PWA (T52a, #586): what the workflow `pr-preview.yml` does with the build of a pull request. Pure file work, never runs project code.
// The build of a PR is staged into ONE folder (`.teamwain-preview/site`): symbolic links and forbidden folders are refused, the size is capped, and the service worker is made
// safe for a sub-folder of the production site: another cache name (production keeps `app-shell-*`) - or, when the worker is not one we can rename safely, no worker at all.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { activeProfile } from '#core/profiles/gate.mjs';
import { FORBIDDEN_SEGMENTS } from './options.mjs';

/** Orphan branch that holds the built previews, one folder `pr-<N>/` each (written by `publish`, bundled into Pages by T52b). */
export const PREVIEW_BRANCH = 'teamwain-previews';
/** Folder (inside the workspace, outside every build folder) the staged preview goes to; the workflow uploads exactly this folder. */
export const STAGE_DIR = '.teamwain-preview/site';
/** Profiles that get a preview (the web build of `deploy-pages.yml`). */
export const PREVIEW_PROFILES = Object.freeze(['web-pwa', 'web-auth']);
/** Hard caps of one preview (a build of a starter is a few hundred KB). */
export const MAX_FILES = 5000;
export const MAX_BYTES = 50 * 1024 * 1024;
/** Service worker file names at the root of the build, and the cache prefix of the starter worker (public sw.js of the web starter in templates/starter-app). */
export const SW_FILES = Object.freeze(['sw.js', 'service-worker.js']);
export const SHELL_PREFIX = 'app-shell-';

/** The number of a pull request: digits only, no leading zero. @returns {string|null} */
export const prNumber = (v) => (/^[1-9][0-9]{0,8}$/.test(String(v ?? '')) ? String(v) : null);
/** Folder of one preview on the preview branch. */
export const previewFolder = (number) => `pr-${number}`;
/** Where the preview lives on the site: `/<repo>/preview/pr-<N>/` (the starter builds with relative paths, so it needs no base; projects with an absolute base read `TEAMWAIN_PREVIEW_BASE`). */
export const previewBase = (repoName, number) => `/${repoName}/preview/${previewFolder(number)}/`;
/** Public address of a preview: the custom domain when the project has one, else `https://<owner>.github.io/<repo>/preview/pr-<N>/` (a repository named `<owner>.github.io` is the root of the host). */
export const previewUrl = ({ repo, domain, number }) => `${siteUrl({ repo, domain })}preview/${previewFolder(number)}/`;
/** Public address of the site itself (same rules). */
export function siteUrl({ repo, domain }) {
  const [owner, name] = String(repo).split('/');
  if (domain) return `https://${domain}/`;
  const host = `${owner.toLowerCase()}.github.io`;
  return `https://${host}/${name.toLowerCase() === host ? '' : `${name}/`}`;
}
/** Cache prefix of the preview worker: it never starts with `app-shell-`, so neither worker deletes or reuses the caches of the other (caches are shared by the whole origin). */
export const previewCachePrefix = (number) => `preview-pr-${number}-shell-`;
/** `app.previews: false` switches the previews off (companies); absent or `true` = on. */
export const previewsEnabled = (config) => config?.app?.previews !== false;

/** Every file of a folder as `{ rel, abs, size }`; throws on a link, a forbidden folder / file name, too many files or too many bytes. */
export function listSite(site) {
  const out = [];
  let bytes = 0;
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) throw new Error(`a symbolic link in the build is never published: ${r}`);
      if (FORBIDDEN_SEGMENTS.includes(e.name)) throw new Error(`${e.name} must never be published: ${r}`);
      if (e.isDirectory()) { walk(abs, r); continue; }
      if (!e.isFile()) throw new Error(`only plain files are published: ${r}`);
      const size = lstatSync(abs).size;
      bytes += size;
      if (out.length + 1 > MAX_FILES) throw new Error(`more than ${MAX_FILES} files`);
      if (bytes > MAX_BYTES) throw new Error(`more than ${MAX_BYTES / 1024 / 1024} MB`);
      out.push({ rel: r, abs, size });
    }
  };
  walk(site, '');
  return out;
}

/**
 * Makes the service worker of a copied build safe for `preview/pr-<N>/`.
 * The scope of a worker is its own folder, so it is already NOT the production scope; what must change is the cache NAME: caches are shared by the origin, and the starter worker deletes
 * every `app-shell-*` cache that is not its own. A worker that carries the starter prefix gets the preview prefix; any other worker is removed (the app works without it, just not offline).
 * @returns {'patched'|'removed'|'none'}
 */
export function patchServiceWorker(site, number) {
  let result = 'none';
  for (const name of SW_FILES) {
    const file = join(site, name);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    if (text.includes(SHELL_PREFIX)) {
      writeFileSync(file, text.split(SHELL_PREFIX).join(previewCachePrefix(number)), 'utf8');
      if (result !== 'removed') result = 'patched';
    } else { rmSync(file); result = 'removed'; }
  }
  return result;
}

/**
 * Copies the build folder `dir` of the project into `STAGE_DIR` and makes it safe (see above).
 * @param {{ root: string, dir: string, number: string }} o
 * @returns {{ ok: boolean, reason?: 'missing'|'outside'|'noIndex', files?: number, bytes?: number, sw?: string, out?: string }} `ok: false` = nothing to preview (a notice, never a red run)
 */
export function stagePreview({ root, dir, number }) {
  if (!prNumber(number)) throw new Error('the number of the pull request is not valid');
  const site = resolve(root, dir);
  if (!existsSync(site) || !lstatSync(site).isDirectory()) return { ok: false, reason: 'missing' };
  const r = realpathSync(root);
  const p = realpathSync(site);
  if (p !== r && !p.startsWith(r + sep)) return { ok: false, reason: 'outside' };
  const files = listSite(site);
  if (!files.some((f) => f.rel === 'index.html')) return { ok: false, reason: 'noIndex' };
  const out = resolve(root, STAGE_DIR);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(site, out, { recursive: true, verbatimSymlinks: true });
  const sw = patchServiceWorker(out, number);
  const staged = listSite(out); // the copy is checked again: what is uploaded is what was verified
  return { ok: true, files: staged.length, bytes: staged.reduce((n, f) => n + f.size, 0), sw, out };
}

/** `{ on, reason }` of the gate for a parsed config (`null` = no config yet: a fresh repository, the run stays green). */
export function gateDecision(config) {
  if (!config) return { on: false, reason: 'teamwain is not installed here yet (no teamwain.config.json)' };
  const profile = activeProfile(config);
  if (!PREVIEW_PROFILES.includes(profile)) return { on: false, reason: `profile ${profile} has no web preview` };
  if (!previewsEnabled(config)) return { on: false, reason: 'previews are switched off (app.previews: false)' };
  return { on: true, reason: `profile ${profile}: the preview is built` };
}
