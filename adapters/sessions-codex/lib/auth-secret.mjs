// T29: pure rules for the ChatGPT login kept in an environment secret (no I/O, no network, no logging of values).
// The workflows (templates/workflows/codex-login.yml, .github/workflows/teamwain-lib-codex-session.yml) apply the SAME rules in bash/jq; a test pins the shared jq predicate (VALID_AUTH_JQ).
// Facts (OpenAI docs "Maintain Codex account auth in CI/CD (advanced)"): auth.json is `${CODEX_HOME:-~/.codex}/auth.json`; use it only with auth_mode "chatgpt" and a refresh token;
// Codex renews it itself when last_refresh is older than ~8 days and writes it back to the file; the file must be stored back (the renewed one, never the seed) and one copy may be used by one serial stream only.
// No function here returns or logs a token: results carry only booleans, dates and reasons.
import { AUTH_SECRET_NAME, AUTH_STALE_DAYS } from './constants.mjs';

/** jq predicate (exit 0 = usable) used by the workflows; keep identical to isUsableAuth. */
export const VALID_AUTH_JQ = '.auth_mode == "chatgpt" and ((.tokens.refresh_token // "") != "")';
const DAY_MS = 86400000;

/** Safe facts about an auth.json text: never a token. `ok` = parsable object. */
export function inspectAuth(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch { return { ok: false, usable: false, reason: 'not-json' }; }
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return { ok: false, usable: false, reason: 'not-object' };
  const authMode = typeof o.auth_mode === 'string' ? o.auth_mode : '';
  const hasRefreshToken = typeof o.tokens?.refresh_token === 'string' && o.tokens.refresh_token !== '';
  const t = typeof o.last_refresh === 'string' ? Date.parse(o.last_refresh) : NaN;
  const usable = authMode === 'chatgpt' && hasRefreshToken;
  return { ok: true, usable, authMode, hasRefreshToken, lastRefresh: Number.isFinite(t) ? new Date(t).toISOString() : null, ...(usable ? {} : { reason: authMode !== 'chatgpt' ? 'auth-mode' : 'no-refresh-token' }) };
}
export const isUsableAuth = (text) => inspectAuth(text).usable;

/** Every string value of an auth.json that is long enough to be a credential (for masking and for the log redaction test). */
export function secretValues(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch { return []; }
  const out = [];
  const walk = (v) => { if (typeof v === 'string') { if (v.length >= 16) out.push(v); } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'last_refresh' && k !== 'auth_mode') walk(x); };
  walk(o);
  return [...new Set(out)];
}

/** Text with every credential value of `authText` replaced; used on anything that could reach a log, a summary or a comment. */
export function redactAuth(text, authText) {
  let out = String(text ?? '');
  for (const v of secretValues(authText)) out = out.split(v).join('[REDACTED]');
  return out;
}

/** The secret restored for a run must be a usable ChatGPT login; the answer never contains the value. */
export function planRestore(secretValue) {
  if (typeof secretValue !== 'string' || secretValue.trim() === '') return { ok: false, reason: 'missing' };
  const i = inspectAuth(secretValue);
  return i.usable ? { ok: true, lastRefresh: i.lastRefresh } : { ok: false, reason: i.reason ?? 'invalid' };
}

/**
 * What to do with the auth.json found AFTER the Codex step. `seed` = the text restored before the run, `current` = the file now.
 *   skip   nothing renewed (identical) - the secret is left alone (rewriting it would only risk an older copy winning)
 *   write  renewed and usable and not older than the seed -> store `current` (never the seed)
 *   refuse the file is missing / unusable / older than the seed -> the secret is NOT touched (a broken file must never replace a good login)
 */
export function planWriteBack({ seed, current }) {
  if (typeof current !== 'string' || current === '') return { action: 'refuse', reason: 'missing' };
  const cur = inspectAuth(current);
  if (!cur.usable) return { action: 'refuse', reason: cur.reason ?? 'invalid' };
  if (current === seed) return { action: 'skip', reason: 'unchanged' };
  const old = inspectAuth(seed);
  if (old.lastRefresh && cur.lastRefresh && Date.parse(cur.lastRefresh) < Date.parse(old.lastRefresh)) return { action: 'refuse', reason: 'older-than-seed' };
  return { action: 'write', reason: 'renewed', lastRefresh: cur.lastRefresh };
}

const ACTIVE = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);
/**
 * Concurrency guard over the list of workflow runs (shape of GET /repos/{r}/actions/runs, already filtered to the two Codex workflows by the caller).
 * One serial stream per login: another ACTIVE run of codex-session.yml / codex-login.yml means "refuse" (the concurrency group is the primary guard; this is the second line, and the unit under test).
 */
export function findConcurrent(runs, selfRunId, workflowFiles) {
  const files = new Set(workflowFiles);
  return (Array.isArray(runs) ? runs : [])
    .filter((r) => r && r.id !== selfRunId && ACTIVE.has(r.status) && files.has(String(r.path ?? '').split('@')[0].split('/').pop()))
    .map((r) => r.id);
}
export const assertSerial = (runs, selfRunId, workflowFiles) => {
  const others = findConcurrent(runs, selfRunId, workflowFiles);
  if (others.length) throw new Error(`another run uses the same Codex login (${others.length}); sessions with auth chatgpt run one at a time`);
};

/** Days since the last renewal (null when unknown). */
const ageDays = (lastRefresh, now = new Date()) => { const t = Date.parse(lastRefresh ?? ''); return Number.isFinite(t) ? Math.floor((now.getTime() - t) / DAY_MS) : null; };

/**
 * Facts for the doctor (the doctor module calls this; it is not edited here: core/doctor/** belongs to another open task). Pure: `facts` = { options, secretNames, authLastRefresh?, now? }.
 * Returns findings { id, level, key, params } - `key` is an i18n key of the locales (setup.json). Names only, never a value.
 */
export function authFindings({ options, secretNames, authLastRefresh = null, now = new Date(), staleDays = AUTH_STALE_DAYS }) {
  if (options?.authStore !== 'secret') return [];
  const out = [];
  const names = new Set(secretNames ?? []);
  if (!names.has(AUTH_SECRET_NAME)) out.push({ id: 'sessions-codex-auth-missing', level: 'error', key: 'codex.auth.missing', params: { env: options.codexEnvironment || '' } });
  else if (authLastRefresh === null) out.push({ id: 'sessions-codex-auth-age-unknown', level: 'warn', key: 'codex.auth.ageUnknown', params: {} });
  else {
    const d = ageDays(authLastRefresh, now);
    if (d !== null && d > staleDays) out.push({ id: 'sessions-codex-auth-stale', level: 'warn', key: 'codex.auth.stale', params: { days: d, max: staleDays } });
  }
  if (!names.has('CODEX_SECRETS_TOKEN')) out.push({ id: 'sessions-codex-auth-token-missing', level: 'warn', key: 'codex.auth.tokenMissing', params: {} });
  return out;
}
