// Adapter options come from config.adapterOptions['notify-telegram'] (names of environment variables, never their values).
import { DEFAULT_ALLOWED_USER_ENV, DEFAULT_CHAT_ID_ENV, DEFAULT_QUIET_MODE, DEFAULT_TOKEN_ENV, ENV_NAME_RE, QUIET_MODES } from './constants.mjs';

export const OPTIONS_KEY = 'notify-telegram';

/** @returns {{tokenEnv: string, chatIdEnv: string, allowedUserEnv: string, quietMode: string}} validated options; throws on an invalid name (a value pasted by mistake is refused, not echoed). */
export function readOptions(ctx = {}) {
  const raw = ctx?.config?.adapterOptions?.[OPTIONS_KEY] ?? {};
  const tokenEnv = raw.tokenEnv ?? DEFAULT_TOKEN_ENV;
  const chatIdEnv = raw.chatIdEnv ?? DEFAULT_CHAT_ID_ENV;
  const allowedUserEnv = raw.allowedUserEnv ?? DEFAULT_ALLOWED_USER_ENV;
  const quietMode = raw.quietMode ?? DEFAULT_QUIET_MODE;
  for (const [key, v] of [['tokenEnv', tokenEnv], ['chatIdEnv', chatIdEnv], ['allowedUserEnv', allowedUserEnv]]) {
    if (typeof v !== 'string' || !ENV_NAME_RE.test(v)) throw new Error(`adapterOptions.${OPTIONS_KEY}.${key} must be the NAME of an environment variable (A-Z, 0-9, _)`);
  }
  if (!QUIET_MODES.includes(quietMode)) throw new Error(`adapterOptions.${OPTIONS_KEY}.quietMode must be one of ${QUIET_MODES.join(', ')}`);
  return { tokenEnv, chatIdEnv, allowedUserEnv, quietMode };
}

/** Credentials from the environment named by the options. Names of missing variables are reported, never values. */
export function readCredentials(options, env = process.env) {
  const token = env?.[options.tokenEnv];
  const chat = env?.[options.chatIdEnv];
  const missing = [!token && options.tokenEnv, !chat && options.chatIdEnv].filter(Boolean);
  return missing.length ? { missing } : { token: String(token), chat: String(chat) };
}
