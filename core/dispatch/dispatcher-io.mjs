// I/O helpers of the Dispatcher loop (T2l5). 1:1 from <upstream> scripts/ops/dispatcher.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): readMode, readGithubToken (the guards of the token read are unchanged:
// mode exactly 600, owner = the uid of the process). New in the port: the Routine start and its readiness go through the sessions ADAPTER (the secrets are environment variables named in the config, not files),
// the JSON state helpers use the O_NOFOLLOW reader / atomic writer of state-file.mjs.
import { readFileSync, statSync } from 'node:fs';
import { redactSecrets } from '#core/redact/index.mjs';
import { readJsonSafe, writeJsonAtomic } from './state-file.mjs';

/** The mode from a file: only exactly `live` (after trim) is live; missing path / unreadable / anything else = shadow. */
export function readMode(file, fs = { readFileSync }) {
  if (typeof file !== 'string' || file === '') return 'shadow';
  try { return String(fs.readFileSync(file, 'utf8')).trim() === 'live' ? 'live' : 'shadow'; } catch { return 'shadow'; }
}

/** PAT for reading GitHub: the same guards as the Routine tokens (owner = uid of the process, mode exactly 600), otherwise an exception without the content (#944). */
export function readGithubToken(file, { uid = process.getuid?.(), fs = { readFileSync, statSync } } = {}) {
  if (typeof file !== 'string' || file === '') throw new Error('dispatch › paths.githubToken is not set');
  const st = fs.statSync(file);
  if ((st.mode & 0o777) !== 0o600) throw new Error(`github-read-token má režim ${(st.mode & 0o777).toString(8)}, očekáván 600`);
  if (uid !== undefined && st.uid !== uid) throw new Error('github-read-token nepatří uživateli Dispečera');
  return String(fs.readFileSync(file, 'utf8')).trim();
}

/** `{}` for a missing / invalid file (upstream `readJson`); a symlink at the path throws (never followed). */
export const readJson = (f) => readJsonSafe(f) ?? {};
export const writeJson = (f, obj) => writeJsonAtomic(f, obj);

/** The redaction of the loop's error lines: tokens of the Routines API (`sk-ant-…`), of OpenAI (`sk-…`, `sk-proj-…`) and of GitHub never reach a line. */
export const redactLine = (s) => redactSecrets(s, { marker: '[redacted]' });

/**
 * The Routine start through the sessions adapter: `fire({ routine, payload })` -> the ledger result { http, vysledek, sessionId, sessionUrl, retryAfterTs, error }.
 * `payload` = `#N` or `#N kod:<code>` (the adapter refuses any other shape before a request). Never throws; no retry (the API has no idempotency key).
 */
export async function fireVia(sessions, routine, n, { kod, secretEnv, role } = {}) {
  let r;
  const payload = kod ? `#${n} kod:${kod}` : `#${n}`;
  const callCtx = { ...(secretEnv ? { secretEnv } : {}), ...(role ? { role } : {}) }; // T28b: `role` only for a SHARED Routine (the adapter writes it on the first line of the run text)
  // T8i: `secretEnv` = the NAME of the environment variable of the account (never a value) goes to the adapter in the call context (`fire(args, { secretEnv })`); without accounts the call is exactly the old one.
  try { r = await (Object.keys(callCtx).length ? sessions.fire({ routine, payload }, callCtx) : sessions.fire({ routine, payload })); } catch (err) { r = { fired: false, error: String(err?.message ?? err) }; }
  const vysledek = typeof r?.outcome === 'string' ? r.outcome : r?.fired ? 'ceka' : 'chyba';
  // T59c: `started` = the adapter's own word that the provider took the start (`fired`); the core never reads a provider HTTP code for it.
  return { http: Number.isInteger(r?.http) ? r.http : 0, started: typeof r?.started === 'boolean' ? r.started : r?.fired === true, vysledek, ...(r?.id ? { sessionId: r.id } : {}), ...(r?.url ? { sessionUrl: r.url } : {}), ...(r?.retryAfterTs ? { retryAfterTs: r.retryAfterTs } : {}), ...(Number.isInteger(r?.tokens) && r.tokens > 0 ? { tokeny: r.tokens } : {}), ...(r?.error ? { error: redactLine(r.error).slice(0, 200) } : {}) };
}

/**
 * Readiness of a Routine before it is picked (POUCENI(#1572): a Routine enabled without a token must not stop the work - the substitute is tried). `check(routine)` = the readiness probe of the sessions
 * adapter ({ ok } | { error }); `tokenMtime` = the mtime of the environment file of the credentials (a fix of the credentials unblocks a Routine after 400/401/403/404, routineBlocked) or null.
 * No probe = the adapter cannot tell: ready (the start itself reports the problem). Never throws.
 */
export function readinessOf(check, { tokenMtime = null } = {}) {
  return (routine, account) => { // T8i: `account` = an account of dispatch.accounts, its own probe (check) is passed by the caller
    if (typeof check !== 'function') return { ok: true, tokenMtime };
    const r = check(routine, account);
    return r?.error ? { ok: false, reason: redactLine(r.error).slice(0, 120), tokenMtime } : { ok: true, tokenMtime };
  };
}

/** mtime (ISO) of a file, null when missing / not a path. Used for the credentials file only; never reads its content. */
export function mtimeOf(file, fs = { statSync }) {
  if (typeof file !== 'string' || file === '') return null;
  try { return fs.statSync(file).mtime.toISOString(); } catch { return null; }
}
