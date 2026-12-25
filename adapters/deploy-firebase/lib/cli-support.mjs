// Shared parts of the live-GCP CLIs of this adapter (check-secrets, check-live-env, rollback-run, ci-steps): arguments, the project context and
// the live client. New in the teamwain port (upstream's CLIs each had their own copy and used ambient credentials or a global HTTP function).
//
// THE LIVE CLIENT IS INJECTED, NEVER FOUND (T2g4a2, issue #92): the CLI gets `fetchImpl` and the environment from its CALLER (the entry point passes
// the real `fetch` and `process.env`); the token is read from the environment variable named by the caller (`--token-env`, default GCP_ACCESS_TOKEN).
// No ambient credentials, no token lookup tool. A missing client or token is an error (exit 2), never an empty success.
// The token never leaves this module: callers get `getJson` / `http` and `scrub` (redacts a message and the token itself).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { redact } from './redact.mjs';
import { resolveOptions } from './options.mjs';
import { gcpTarget, restGetJson, restPatchJson, restPostJson } from './gcp-live.mjs';
import { restReadPost } from './gcp-read-post.mjs';

export const DEFAULT_TOKEN_ENV = 'GCP_ACCESS_TOKEN';
export const TOKEN_ENV_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

/** A usage / configuration / missing-client problem: the CLI ends with exit 2 (a check that failed is exit 1). */
export class CliUsageError extends Error {}

/**
 * Value of `--name value` or `--name=value`.
 * @returns `undefined` = the flag is absent; `null` = present without a value (or the next token is another flag); else the string.
 *          A value that starts with `--` is NOT taken (upstream POUCENI #1256: `--only --x` must not swallow the next flag).
 */
export function valueOf(argv, name) {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq !== undefined) return eq.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  return v === undefined || v.startsWith('--') ? null : v;
}

/** Like `valueOf` but a present flag without a value is a usage error. */
export function requireValue(argv, name) {
  const v = valueOf(argv, name);
  if (v === null) throw new CliUsageError(`--${name} needs a value`);
  return v;
}

/** `a,b , c` -> ['a','b','c'] (empty items dropped). */
export const splitList = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** Project context of a CLI: `{ root, config, ctx, opts }` from the `--config` file (default teamwain.config.json). Throws CliUsageError on a broken config. */
export function loadCliContext(argv) {
  const file = resolve(requireValue(argv, 'config') ?? 'teamwain.config.json');
  let config;
  try { config = parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))); } catch (e) { throw new CliUsageError(`config: ${redact(String(e.message).split('\n')[0])}`); }
  const root = dirname(file);
  const ctx = { root, config };
  let opts;
  try { opts = resolveOptions(ctx); } catch (e) { throw new CliUsageError(redact(e.message)); }
  return { root, config, ctx, opts };
}

/**
 * The live client for one run.
 * @param ctx          `{ root, config }` (project id and region come from adapterOptions.deploy-firebase)
 * @param env          the environment of the CALLER (the token variable is read from it)
 * @param fetchImpl    the HTTP client of the CALLER (REQUIRED)
 * @param tokenEnv     name of the variable with the access token
 * @param sleep        injectable wait between GET retries (tests)
 * @returns `{ project, region, getJson(url), readPost(url, body), http({ method, url, body }), scrub(text) }` - `readPost` only passes the allowlisted READ endpoints (lib/gcp-read-post.mjs)
 */
export function makeLiveClient({ ctx, env, fetchImpl, tokenEnv = DEFAULT_TOKEN_ENV, sleep }) {
  if (!TOKEN_ENV_RE.test(tokenEnv)) throw new CliUsageError('--token-env must be the NAME of an environment variable (upper-case letters, digits, _)');
  let target;
  try { target = gcpTarget(ctx); } catch (e) { throw new CliUsageError(e.message); }
  if (typeof fetchImpl !== 'function') throw new CliUsageError('no HTTP client was injected (the CLI never creates its own; the entry point passes the HTTP function) - nothing was read');
  const token = env?.[tokenEnv];
  if (typeof token !== 'string' || !token.trim()) throw new CliUsageError(`${tokenEnv} is empty or not set - the caller must provide an access token (no ambient credential lookup); nothing was read`);
  const scrub = (text) => redact(String(text)).replaceAll(token, '***');
  const getJson = (url) => restGetJson(url, { token, fetchImpl, sleep });
  // lib/rollback.mjs reads `e.status` (a 404 = "no such function", a 403 = "cannot read"); gcp-live.mjs puts the status into the message only.
  const withStatus = (e) => { const m = /-> (\d{3}):/.exec(String(e?.message)); if (m && e instanceof Error) e.status = Number(m[1]); return e; };
  const http = async ({ method, url, body }) => {
    try {
      if (method === 'GET') return await restGetJson(url, { token, fetchImpl, sleep });
      // A write is never retried (a retry could apply it twice) - see restWrite in gcp-live.mjs.
      if (method === 'PATCH') return await restPatchJson(url, body, { token, fetchImpl });
      // An empty-body POST (the pause / resume of a scheduler job, idempotent); a write is not retried either.
      if (method === 'POST') return await restPostJson(url, { token, fetchImpl });
    } catch (e) { throw withStatus(e); }
    throw new Error(`HTTP method ${String(method).slice(0, 10)} is not allowed for this CLI`);
  };
  const readPost = (url, body) => restReadPost(url, body, { token, fetchImpl });
  return { ...target, getJson, readPost, http, scrub };
}

/** Output of an error with a function that is safe for a log (`scrub` of a live client when there is one, else `redact`). */
export const safeMessage = (e, scrub = redact) => scrub(e instanceof Error ? e.message : String(e));

/** Maps a thrown error to an exit code: usage / client / config = 2, anything else = `otherwise`. */
export const exitCodeOf = (e, otherwise = 1) => (e instanceof CliUsageError ? 2 : otherwise);
