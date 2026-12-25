// Options come from config.adapterOptions['notify-webhook'] (NAMES of environment variables, never URLs). One target from the top-level keys, or `targets: [...]`.
import { NOTIFY_LEVELS } from '#core/adapters/contract.mjs';
import { DEFAULT_FORMAT, DEFAULT_MENTION, DEFAULT_MIN_LEVEL, DEFAULT_URL_ENV, ENV_NAME_RE, FORMATS, MAX_TARGETS, MENTIONS, OPTIONS_KEY } from './constants.mjs';

function readTarget(raw, where) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${where} must be an object`);
  const t = { urlEnv: raw.urlEnv ?? DEFAULT_URL_ENV, format: raw.format ?? DEFAULT_FORMAT, minLevel: raw.minLevel ?? DEFAULT_MIN_LEVEL, mention: raw.mention ?? DEFAULT_MENTION };
  if (typeof t.urlEnv !== 'string' || !ENV_NAME_RE.test(t.urlEnv)) throw new Error(`${where}.urlEnv must be the NAME of an environment variable (A-Z, 0-9, _), never the URL`);
  if (!FORMATS.includes(t.format)) throw new Error(`${where}.format must be one of ${FORMATS.join(', ')}`);
  if (!NOTIFY_LEVELS.includes(t.minLevel)) throw new Error(`${where}.minLevel must be one of ${NOTIFY_LEVELS.join(', ')}`);
  if (!MENTIONS.includes(t.mention)) throw new Error(`${where}.mention must be one of ${MENTIONS.join(', ')}`);
  return t;
}

/** @returns {{urlEnv: string, format: string, minLevel: string, mention: string}[]} validated targets (at least one); throws on a bad option (a pasted URL is refused, not echoed). */
export function readTargets(ctx = {}) {
  const raw = ctx?.config?.adapterOptions?.[OPTIONS_KEY] ?? {};
  const base = `adapterOptions.${OPTIONS_KEY}`;
  if (raw.targets === undefined) return [readTarget(raw, base)];
  if (!Array.isArray(raw.targets) || raw.targets.length < 1 || raw.targets.length > MAX_TARGETS) throw new Error(`${base}.targets must be a list of 1 to ${MAX_TARGETS} targets`);
  return raw.targets.map((t, i) => readTarget(t, `${base}.targets[${i}]`));
}

/** The webhook URL from the environment named by the target; the message names the variable, never the value. @returns {{url: string}|{error: string}} */
export function resolveUrl(target, env = process.env) {
  const value = env?.[target.urlEnv];
  if (!value) return { error: `missing environment variable: ${target.urlEnv}` };
  let u;
  try { u = new URL(String(value)); } catch { return { error: `${target.urlEnv} is not a valid URL` }; }
  if (u.protocol !== 'https:') return { error: `${target.urlEnv} must be an https:// URL` };
  if (u.username || u.password) return { error: `${target.urlEnv} must not contain credentials` };
  return { url: u.href };
}
