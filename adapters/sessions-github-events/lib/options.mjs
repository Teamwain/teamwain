// Options of sessions-github-events: config.adapterOptions['sessions-github-events']. Only NAMES / labels / texts, never a token (the token file path comes from the environment, like the Dispatcher's).
import { PROVIDERS, DEFAULT_LABELS, DEFAULT_JULES_LABEL, JULES_ENDED, UNSUPPORTED_TEXT } from './triggers.mjs';

export const OPTIONS_KEY = 'sessions-github-events';
export const DEFAULT_MAX_PER_HOUR = 30; // one source of the hourly cap (webhook / routine limits)
export const HOUR_MS = 3600000;
const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

function readRelay(raw) {
  const relay = raw?.relay;
  if (relay === undefined) return {};
  let ok = false;
  try { const u = new URL(String(relay)); ok = typeof relay === 'string' && u.protocol === 'https:' && relay === u.origin; } catch { /* invalid */ }
  if (!ok) throw new Error(`adapterOptions.${OPTIONS_KEY}.copilot.relay must be an https origin without path or query`);
  return { relay };
}

/** `config` = the project config, or the `{ config }` context the Dispatcher passes to the options module of every sessions adapter (sessionsCheck).
 * @returns {{provider, labels, codex, jules, copilot: {relay?: string}, maxPerHour, tokenFileEnv: string|undefined}} validated options; throws on an invalid value (never echoes it). */
export function readOptions(config) {
  const raw = (config?.config ?? config)?.adapterOptions?.[OPTIONS_KEY] ?? {};
  const provider = raw.provider ?? 'claude';
  if (!PROVIDERS.includes(provider)) throw new Error(`adapterOptions.${OPTIONS_KEY}.provider must be one of ${PROVIDERS.join(', ')}`);
  const maxPerHour = raw.maxPerHour ?? DEFAULT_MAX_PER_HOUR;
  if (!Number.isInteger(maxPerHour) || maxPerHour < 1) throw new Error(`adapterOptions.${OPTIONS_KEY}.maxPerHour must be a positive integer`);
  if (raw.tokenFileEnv !== undefined && !ENV_NAME_RE.test(String(raw.tokenFileEnv))) throw new Error(`adapterOptions.${OPTIONS_KEY}.tokenFileEnv must be the NAME of an environment variable`);
  return { provider, labels: { ...DEFAULT_LABELS, ...raw.labels }, codex: raw.codex ?? {}, jules: { label: DEFAULT_JULES_LABEL, ...raw.jules }, copilot: readRelay(raw.copilot), maxPerHour, tokenFileEnv: raw.tokenFileEnv };
}

/**
 * Readiness of a role for the Dispatcher (sessionsCheck reads this name). T45h1: `gemini` is never ready, so the tick skips the work with the reason instead of counting a refused start.
 * Every other provider = ready, as before (the start itself reports a problem).
 */
export const readRoutineSecret = (options) => (options.provider === 'gemini' ? { error: UNSUPPORTED_TEXT[JULES_ENDED] } : { ok: true });
