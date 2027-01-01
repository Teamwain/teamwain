// Options come from config.adapterOptions['build-eas']: the NAME of the token variable, the project id and the eas.json profile(s) (identifiers, not secrets). The token itself only from the environment.
import { DEFAULT_PLATFORM, DEFAULT_TOKEN_ENV, ENV_NAME_RE, ID_RE, LABEL_RE, MAX_LABELS, MAX_PROFILES, OPTIONS_KEY, PLACEHOLDER_RE, PLATFORMS, PROFILE_RE, REF_RE, WORKFLOW_NAME_RE } from './constants.mjs';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const at = (k) => `adapterOptions.${OPTIONS_KEY}.${k}`;

/** @returns {{tokenEnv: string, projectId: string, profile: string|undefined, profiles: Record<string,string>, platform: string}} validated; throws a message with option keys only (never a value of a secret). */
export function readOptions(ctx = {}) {
  const raw = ctx?.config?.adapterOptions?.[OPTIONS_KEY];
  if (!isObj(raw)) throw new Error(`${OPTIONS_KEY}: adapterOptions.${OPTIONS_KEY} is missing`);
  const tokenEnv = raw.tokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof tokenEnv !== 'string' || !ENV_NAME_RE.test(tokenEnv)) throw new Error(`${at('tokenEnv')} must be the NAME of an environment variable (A-Z, 0-9, _), never the token`);
  if (typeof raw.projectId !== 'string' || !ID_RE.test(raw.projectId) || PLACEHOLDER_RE.test(raw.projectId)) throw new Error(`${at('projectId')} is empty, a placeholder or not a valid project id`);
  const platform = raw.platform ?? DEFAULT_PLATFORM;
  if (!PLATFORMS.includes(platform)) throw new Error(`${at('platform')} must be one of ${PLATFORMS.join(', ')}`);
  if (raw.profile !== undefined && (typeof raw.profile !== 'string' || !PROFILE_RE.test(raw.profile) || PLACEHOLDER_RE.test(raw.profile))) throw new Error(`${at('profile')} is empty, a placeholder or not a valid eas.json profile name`);
  const profiles = raw.profiles ?? {};
  if (!isObj(profiles) || Object.keys(profiles).length > MAX_PROFILES) throw new Error(`${at('profiles')} must be an object name -> eas.json profile (at most ${MAX_PROFILES})`);
  for (const [name, p] of Object.entries(profiles)) {
    if (!WORKFLOW_NAME_RE.test(name) || typeof p !== 'string' || !PROFILE_RE.test(p) || PLACEHOLDER_RE.test(p)) throw new Error(`${at('profiles')}.${name.slice(0, 40)} is not a valid name -> profile pair`);
  }
  if (raw.profile === undefined && Object.keys(profiles).length === 0) throw new Error(`${at('profile')} is missing (or list the profiles in ${at('profiles')})`);
  return { tokenEnv, projectId: raw.projectId, profile: raw.profile, profiles, platform };
}

/** The eas.json profile for the requested NAME (`workflow` of the contract; never a raw profile from the command line); no name = the default `profile`. @returns {{id: string}|{error: string}} */
export function pickProfile(options, name) {
  if (name === undefined || name === null || name === '') return options.profile ? { id: options.profile } : { error: `no profile named: set ${at('profile')} or pass one of ${Object.keys(options.profiles).join(', ')}` };
  if (typeof name !== 'string' || !Object.hasOwn(options.profiles, name)) return { error: `unknown profile "${String(name).slice(0, 40)}" (the names are listed in ${at('profiles')})` };
  return { id: options.profiles[name] };
}

/** `main` / `refs/heads/main` / `refs/tags/v1` -> the bare name; anything else is refused. @returns {{name: string}|{error: string}} */
export function parseRef(ref) {
  const name = String(ref ?? '').replace(/^refs\/(?:heads|tags)\//, '');
  if (!REF_RE.test(name) || name.includes('..') || name.includes('//') || name.endsWith('/') || name.endsWith('.lock')) return { error: 'ref must be a branch (main, refs/heads/<b>) or a tag (refs/tags/<t>) of safe characters' };
  return { name };
}

/** @returns {{labels: string[]}|{error: string}} */
export function parseLabels(labels) {
  if (labels === undefined || labels === null) return { labels: [] };
  if (!Array.isArray(labels) || labels.length > MAX_LABELS || !labels.every((l) => typeof l === 'string' && LABEL_RE.test(l))) return { error: `labels must be a list of at most ${MAX_LABELS} short tags (letters, digits, . _ : -)` };
  return { labels };
}
