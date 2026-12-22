// Options of the deploy adapter `pages` (T10d, #256): the project's static site goes to GitHub Pages for free. Nothing here is a secret:
// the whole deploy uses only the GITHUB_TOKEN of the workflow (`pages: write`, `id-token: write`), so there is no token or environment name to configure.
import { isAbsolute, normalize } from 'node:path';
import { domainProblem } from './domain.mjs';

export const OPTIONS_KEY = 'deploy-pages';
/** Output folder of the build that goes to Pages (`adapterOptions.deploy-pages.dir`). */
export const DEFAULT_DIR = 'dist';
/** Folder of the dashboard (T10E) that is copied into the site as `teamwain/` when it exists (`adapterOptions.deploy-pages.uiDir`). */
export const DEFAULT_UI_DIR = '.teamwain/ui';
/** Sub-folder of the published site that receives the dashboard. */
export const UI_TARGET = 'teamwain';
/** One relative path: plain segments (a segment may start with a dot, never `.` or `..`), at most 6 deep. */
export const PATH_RE = /^(?!\/)(?:(?!\.{1,2}(?:\/|$))[A-Za-z0-9_.-]{1,60}\/){0,5}(?!\.{1,2}$)[A-Za-z0-9_.-]{1,60}$/;
/** Folders that must never be published (the repository itself, its workflows, dependencies, local secrets). */
export const FORBIDDEN_SEGMENTS = Object.freeze(['.git', '.github', 'node_modules', '.env']);
export const SETTINGS_URL = (repo) => `https://github.com/${repo}/settings/pages`;

/** `null` = fine, else the reason (a short English sentence with the key). Used by the adapter AND by doctor (which lists every problem). */
export function pathProblem(value, key) {
  const at = `adapterOptions.${OPTIONS_KEY}.${key}`;
  if (typeof value !== 'string' || value === '') return `${at}: a relative folder name is required`;
  if (isAbsolute(value) || value.includes('..') || normalize(value) !== value.replace(/\/$/, '') || !PATH_RE.test(value)) return `${at}: a plain relative folder inside the project (letters, digits, . _ - and /, no "..", no absolute path)`;
  if (value.split('/').some((s) => FORBIDDEN_SEGMENTS.includes(s))) return `${at}: ${FORBIDDEN_SEGMENTS.join(', ')} must never be published`;
  return null;
}

/** @returns {{ dir: string, uiDir: string, domain?: string }} the options with defaults; `domain` (T18c) is present ONLY when it is configured, so a project without it gets exactly the options it always had. Throws on a bad value (fail closed). */
export function resolveOptions({ config } = {}) {
  const o = config?.adapterOptions?.[OPTIONS_KEY] ?? {};
  const dir = o.dir ?? DEFAULT_DIR;
  const uiDir = o.uiDir ?? DEFAULT_UI_DIR;
  const bad = pathProblem(dir, 'dir') ?? pathProblem(uiDir, 'uiDir');
  if (bad) throw new Error(bad);
  if (dir === uiDir) throw new Error(`adapterOptions.${OPTIONS_KEY}: dir and uiDir must be different folders`);
  if (o.domain === undefined) return { dir, uiDir };
  const badDomain = domainProblem(o.domain);
  if (badDomain) throw new Error(badDomain);
  return { dir, uiDir, domain: o.domain };
}
