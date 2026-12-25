// core/events/config.mjs — settings of the signed event output (config key `events`, T94c #904). No `events` in the config = the output does not exist: no network call, no log line.
// The config holds the address and NAMES only (variable of the secret, headers), never the secret. A bad address does not stop the project: the output refuses to send, doctor reports it.
import { loadProjectConfig, trustedDataRoot } from '#core/config/index.mjs';

/** Default name of the variable with the signing secret: the one the reusable workflows already pass on (secret `workflows.eventHmacSecret`). */
export const DEFAULT_SECRET_ENV = 'FACTORY_EVENT_HMAC';
export const DEFAULT_TIMESTAMP_HEADER = 'X-Teamwain-Timestamp';
export const DEFAULT_SIGNATURE_HEADER = 'X-Teamwain-Signature';
const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const HEADER_RE = /^[Xx]-[A-Za-z0-9-]{1,62}$/;

/**
 * `events` of a config with the defaults filled in; null = the output is off.
 * Without a config (the train commands use the unbound adapter) the project config is read from the trusted root: every job that gets the secret checks out the default branch (scripts/workflows/__tests__/events.test.mjs).
 */
export function readEvents({ config, env = process.env } = {}) {
  let project = config;
  if (!project) try { project = loadProjectConfig(trustedDataRoot(env)); } catch { return null; } // no readable project = nothing was asked for; its real user reports it
  const raw = project?.events;
  if (!raw || typeof raw !== 'object') return null;
  return {
    url: raw.url, secretEnv: raw.secretEnv ?? DEFAULT_SECRET_ENV,
    timestampHeader: raw.timestampHeader ?? DEFAULT_TIMESTAMP_HEADER, signatureHeader: raw.signatureHeader ?? DEFAULT_SIGNATURE_HEADER,
    project,
  };
}

/** What is wrong with the settings: `url` (missing, not https, or with credentials), `secretEnv`, `headers`; null = usable. */
export function eventsProblem(events) {
  let u = null;
  try { u = new URL(String(events?.url)); } catch { return 'url'; }
  if (u.protocol !== 'https:' || u.username || u.password) return 'url';
  if (!ENV_NAME_RE.test(String(events.secretEnv))) return 'secretEnv';
  const headers = [events.timestampHeader, events.signatureHeader];
  return headers.some((h) => !HEADER_RE.test(String(h))) || new Set(headers.map((h) => String(h).toLowerCase())).size < 2 ? 'headers' : null;
}
