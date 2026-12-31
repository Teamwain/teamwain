// Options of the deploy adapter `command` (T5d, #164): the project's OWN deploy script (Vercel, Netlify, Cloudflare, anything) from `adapterOptions.deploy-command`.
// Every command is an argv ARRAY run WITHOUT a shell; names / URLs / values only, never a token (the token is an environment secret of the deploy job, its NAME is configured here).
export const OPTIONS_KEY = 'deploy-command';
export const DEFAULT_UNIT = 'app';
/** One argv item: no whitespace or shell characters, no `..`, no absolute path. */
export const COMMAND_ITEM_RE = /^(?!\/)(?!.*\.\.)[A-Za-z0-9_@%+=:,./-]{1,200}$/;
export const COMMAND_MAX_ITEMS = 24;
/** Programs that would bring a shell back (`sh -c "..."`) or run an arbitrary program from the arguments. */
export const SHELL_PROGRAMS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'fish', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh', 'env', 'xargs', 'eval', 'exec', 'busybox']);
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Names the deploy token / plain env values must never take (GitHub / runner / loader / PATH-like). */
export const FORBIDDEN_ENV_RE = /^(GH_|GITHUB_|ACTIONS_|RUNNER_|INPUT_|NODE_|NPM_|LD_|DYLD_|BASH_|TEAMWAIN_)|^(PATH|HOME|SHELL|ENV|IFS|PWD|TMPDIR|CI)$/;
export const SECRET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
export const ENVIRONMENT_RE = /^[A-Za-z0-9._-]{1,100}$/;
/** A plain (non-secret) env value, e.g. an account / site id. */
export const ENV_VALUE_RE = /^[A-Za-z0-9_.:/@+-]{0,200}$/;
export const UNIT_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_ENV_ENTRIES = 10;
export const SMOKE_EXPECT_STATUS = 200;
/** Smoke: attempts and the pause between them (seconds); the deploy CLI returns before every edge serves the new version. */
export const SMOKE_ATTEMPTS = 5;
export const SMOKE_PAUSE_S = 10;
export const SMOKE_TIMEOUT_MS = 15_000;

/** An argv array (`null` = not configured); throws on anything else (fail closed). */
export function validateArgv(value, key) {
  if (value === null || value === undefined) return null;
  const at = `adapterOptions.${OPTIONS_KEY}.${key}`;
  if (!Array.isArray(value) || value.length < 1 || value.length > COMMAND_MAX_ITEMS) throw new Error(`${at}: an argv array of 1-${COMMAND_MAX_ITEMS} strings (program + arguments, no shell string)`);
  if (!value.every((x) => typeof x === 'string' && COMMAND_ITEM_RE.test(x))) throw new Error(`${at}: every item must be a plain word (letters, digits, _ @ % + = : , . / -; no spaces, no shell characters, no "..", no absolute path)`);
  if (value[0].startsWith('-')) throw new Error(`${at}: the first item is the program and must not start with "-"`);
  if (SHELL_PROGRAMS.has(value[0].split('/').pop().replace(/\.(exe|cmd|bat)$/i, '').toLowerCase())) throw new Error(`${at}: the program must not be a shell or a shell launcher (no shell is allowed)`);
  return [...value];
}

/** HTTPS URL without credentials, a fragment or a port quirk; `null` = no smoke. */
export function validateSmokeUrl(value) {
  if (value === null || value === undefined || value === '') return null;
  const at = `adapterOptions.${OPTIONS_KEY}.smokeUrl`;
  let u;
  try { u = new URL(String(value)); } catch { throw new Error(`${at}: not a URL`); }
  if (u.protocol !== 'https:') throw new Error(`${at}: only https is allowed`);
  if (u.username || u.password || u.hash) throw new Error(`${at}: no credentials and no fragment in the URL`);
  if (/^(localhost|\[|[0-9.]+$)/.test(u.hostname) || !u.hostname.includes('.')) throw new Error(`${at}: a public host name is required`);
  return u.toString();
}

function validateEnv(value) {
  const at = `adapterOptions.${OPTIONS_KEY}.env`;
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > MAX_ENV_ENTRIES) throw new Error(`${at}: an object with at most ${MAX_ENV_ENTRIES} NAME: value entries (plain values like an account or site id, never a secret)`);
  for (const [k, v] of Object.entries(value)) {
    if (!ENV_NAME_RE.test(k) || FORBIDDEN_ENV_RE.test(k)) throw new Error(`${at}: "${k}" is not an allowed variable name`);
    if (typeof v !== 'string' || !ENV_VALUE_RE.test(v)) throw new Error(`${at}.${k}: a plain value (letters, digits, _ . : / @ + -)`);
  }
  return { ...value };
}

/** Validated options with defaults. `ctx = { config }`; no config = the defaults only (the contract probe). Throws with the key name, never with a value of a secret. */
export function resolveOptions(ctx = {}) {
  const raw = ctx.config?.adapterOptions?.[OPTIONS_KEY] ?? {};
  const o = {
    unitName: raw.unitName ?? DEFAULT_UNIT,
    buildCommand: validateArgv(raw.buildCommand, 'buildCommand'),
    deployCommand: validateArgv(raw.deployCommand, 'deployCommand'),
    rollbackCommand: validateArgv(raw.rollbackCommand, 'rollbackCommand'),
    smokeUrl: validateSmokeUrl(raw.smokeUrl),
    tokenEnv: raw.tokenEnv ?? null,
    tokenSecret: raw.tokenSecret ?? null,
    environment: raw.environment ?? '',
    env: validateEnv(raw.env),
  };
  const at = (k) => `adapterOptions.${OPTIONS_KEY}.${k}`;
  if (typeof o.unitName !== 'string' || !UNIT_RE.test(o.unitName)) throw new Error(`${at('unitName')}: lower-case letters, digits and dashes`);
  if (o.tokenEnv !== null && (typeof o.tokenEnv !== 'string' || !ENV_NAME_RE.test(o.tokenEnv) || FORBIDDEN_ENV_RE.test(o.tokenEnv))) throw new Error(`${at('tokenEnv')}: the name of the variable the deploy CLI reads its token from (upper case, never a GitHub / runner / loader variable)`);
  if (o.tokenSecret !== null && (typeof o.tokenSecret !== 'string' || !SECRET_NAME_RE.test(o.tokenSecret) || /^(GITHUB_|GH_)/i.test(o.tokenSecret))) throw new Error(`${at('tokenSecret')}: the NAME of the environment secret that holds the deploy token`);
  if ((o.tokenEnv === null) !== (o.tokenSecret === null)) throw new Error(`${at('tokenEnv')} and ${at('tokenSecret')} go together (the variable the CLI reads / the environment secret that fills it)`);
  if (typeof o.environment !== 'string' || (o.environment !== '' && !ENVIRONMENT_RE.test(o.environment))) throw new Error(`${at('environment')}: the name of a GitHub environment with required reviewers`);
  if (o.tokenEnv && Object.hasOwn(o.env, o.tokenEnv)) throw new Error(`${at('env')}: must not set the token variable ${o.tokenEnv}`);
  if (ctx.config && !o.deployCommand) throw new Error(`${at('deployCommand')} is required`);
  return o;
}
