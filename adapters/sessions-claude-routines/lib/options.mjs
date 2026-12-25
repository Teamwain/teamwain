// Adapter options come from config.adapterOptions['sessions-claude-routines']: NAMES of environment variables only (never an id or a token), see docs/adaptery.md.
import { DEFAULT_TOKEN_ENV, ENV_NAME_RE, OPTIONS_KEY, ROLE_RE, ROUTINE_ID_RE, TOKEN_RE } from './constants.mjs';

const badName = (path) => new Error(`adapterOptions.${OPTIONS_KEY}.${path} must be the NAME of an environment variable (A-Z, 0-9, _)`);

/** @returns {{tokenEnv: string, routines: Record<string,string>, tokenEnvByRole: Record<string,string>}} validated options; throws on an invalid name (a pasted value is refused, never echoed). */
export function readOptions(ctx = {}) {
  const raw = ctx?.config?.adapterOptions?.[OPTIONS_KEY] ?? {};
  // T8i: the credential of an ACCOUNT (dispatch.accounts) arrives as `ctx.secretEnv` = the NAME of a variable; it replaces the default one. A value pasted here is refused without being echoed.
  const accountEnv = ctx?.secretEnv;
  if (accountEnv !== undefined && !(typeof accountEnv === 'string' && ENV_NAME_RE.test(accountEnv))) throw new Error('secretEnv must be the NAME of an environment variable');
  const tokenEnv = accountEnv ?? raw.tokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof tokenEnv !== 'string' || !ENV_NAME_RE.test(tokenEnv)) throw badName('tokenEnv');
  const maps = {};
  for (const key of ['routines', 'tokenEnvByRole']) {
    const m = raw[key] ?? {};
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error(`adapterOptions.${OPTIONS_KEY}.${key} must be an object (role -> environment variable name)`);
    maps[key] = {};
    for (const [role, name] of Object.entries(m)) {
      if (!ROLE_RE.test(role)) throw new Error(`adapterOptions.${OPTIONS_KEY}.${key}: invalid role name`);
      if (typeof name !== 'string' || !ENV_NAME_RE.test(name)) throw badName(`${key}.${role}`);
      maps[key][role] = name;
    }
  }
  return { tokenEnv, routines: maps.routines, tokenEnvByRole: accountEnv ? {} : maps.tokenEnvByRole }; // an account has ONE credential for every role; the routine id stays per role
}

/**
 * Routine id and token of one role from the environment. Names of missing / malformed variables are reported, never values.
 * @returns {{ id: string, token: string } | { error: string }}
 */
export function readRoutineSecret(options, role, env = process.env) {
  if (typeof role !== 'string' || !ROLE_RE.test(role)) return { error: 'invalid role' };
  const idEnv = options.routines[role];
  if (!idEnv) return { error: `role "${role}" is not in adapterOptions.${OPTIONS_KEY}.routines` };
  const tokenEnv = options.tokenEnvByRole[role] ?? options.tokenEnv;
  const missing = [!env?.[idEnv] && idEnv, !env?.[tokenEnv] && tokenEnv].filter(Boolean);
  if (missing.length) return { error: `missing environment variable(s): ${missing.join(', ')}` };
  const id = String(env[idEnv]).trim();
  const token = String(env[tokenEnv]).trim();
  if (!ROUTINE_ID_RE.test(id)) return { error: `${idEnv} does not have the shape trig_...` };
  if (!TOKEN_RE.test(token)) return { error: `${tokenEnv} does not have the shape sk-ant-...` };
  return { id, token };
}
