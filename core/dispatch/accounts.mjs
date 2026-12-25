// T8i (issue #229): several AI accounts for the sessions of the factory. PURE helpers - no I/O, no clock, no environment.
// An account is only a NAME of an environment variable (`secretEnv`) plus a sessions adapter and optional limits: a value of a secret never appears in the config, the ledger or any output.
// No `dispatch.accounts` = the Dispatcher behaves exactly as before (one account, the adapter of `adapters.sessions`, the caps of the work queue).
import { lastReset, unitsOf } from './token-watch.mjs';
import { t } from '#core/i18n/index.mjs';
import { isStarted } from './started.mjs';

export const ACCOUNT_ID_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const ADAPTER_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
export const ACCOUNT_KEYS = Object.freeze(['id', 'adapter', 'secretEnv', 'limits']);
export const ACCOUNT_LIMIT_KEYS = Object.freeze(['concurrent', 'weeklyPercent']);
export const MAX_ACCOUNTS = 20;
// T59e (#590): `dispatch.roles.reviewerB.account` = the id of the account that runs the Recenzent B (risk B review, incl. its one-time code) when the builder's own adapter cannot carry that code.
// T76b (#721): `implementer` / `fixer` pin the Implementátor / Opravář to one account (e.g. an `agent-cli` account with `auth: endpoint`); ROLE_OF_DRUH = the one map druh -> role key.
export const ROLE_KEYS = Object.freeze(['reviewerB', 'implementer', 'fixer']);
export const ROLE_OF_DRUH = Object.freeze({ implementator: 'implementer', opravar: 'fixer' });

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * Problem of a `dispatch.accounts` value as a short message, or null when valid (absent / empty list is valid = the single account of today).
 * A message never contains the offending VALUE (a pasted key must not be echoed): only the path and the rule.
 */
export function accountsProblem(accounts) {
  if (accounts === undefined) return null;
  if (!Array.isArray(accounts)) return 'accounts must be a list';
  if (accounts.length > MAX_ACCOUNTS) return `accounts has more than ${MAX_ACCOUNTS} entries`;
  const seen = new Set();
  for (const [i, a] of accounts.entries()) {
    const at = `accounts[${i}]`;
    if (!isObj(a)) return `${at} must be an object`;
    const unknown = Object.keys(a).find((k) => !ACCOUNT_KEYS.includes(k));
    if (unknown !== undefined) return `${at}.${/^[A-Za-z0-9_]{1,40}$/.test(unknown) ? unknown : '?'} is not a known key (${ACCOUNT_KEYS.join(', ')})`;
    if (typeof a.id !== 'string' || !ACCOUNT_ID_RE.test(a.id)) return `${at}.id must be a short lower-case name (a-z, 0-9, -)`;
    if (seen.has(a.id)) return `${at}.id is not unique`;
    seen.add(a.id);
    if (typeof a.adapter !== 'string' || !ADAPTER_NAME_RE.test(a.adapter)) return `${at}.adapter must be the name of a sessions adapter`;
    if (typeof a.secretEnv !== 'string' || !ENV_NAME_RE.test(a.secretEnv)) return `${at}.secretEnv must be the NAME of an environment variable (A-Z, 0-9, _), never its value`;
    if (a.limits === undefined) continue;
    if (!isObj(a.limits)) return `${at}.limits must be an object`;
    const badKey = Object.keys(a.limits).find((k) => !ACCOUNT_LIMIT_KEYS.includes(k));
    if (badKey !== undefined) return `${at}.limits has an unknown key (${ACCOUNT_LIMIT_KEYS.join(', ')})`;
    const { concurrent, weeklyPercent } = a.limits;
    if (concurrent !== undefined && !(Number.isInteger(concurrent) && concurrent > 0)) return `${at}.limits.concurrent must be a positive integer`;
    if (weeklyPercent !== undefined && !(Number.isFinite(weeklyPercent) && weeklyPercent > 0 && weeklyPercent <= 100)) return `${at}.limits.weeklyPercent must be a number above 0 and up to 100`;
  }
  return null;
}

/**
 * Problem of a `dispatch.roles` value (short message, never the offending value), or null when valid (absent = today's behaviour: every role uses the accounts in their order).
 * `roles.reviewerB` / `roles.implementer` / `roles.fixer` = `{ account: <id of an entry of dispatch.accounts> }`.
 */
export function rolesProblem(roles, accounts) {
  if (roles === undefined) return null;
  if (!isObj(roles)) return 'roles must be an object';
  const unknown = Object.keys(roles).find((k) => !ROLE_KEYS.includes(k));
  if (unknown !== undefined) return `roles.${/^[A-Za-z0-9_]{1,40}$/.test(unknown) ? unknown : '?'} is not a known role (${ROLE_KEYS.join(', ')})`;
  for (const [role, v] of Object.entries(roles)) {
    const at = `roles.${role}`;
    if (!isObj(v)) return `${at} must be an object`;
    if (Object.keys(v).some((k) => k !== 'account')) return `${at} has an unknown key (account)`;
    if (typeof v.account !== 'string' || !ACCOUNT_ID_RE.test(v.account)) return `${at}.account must be the id of an account of dispatch.accounts`;
    if (!(Array.isArray(accounts) ? accounts : []).some((a) => a?.id === v.account)) return `${at}.account is not an id in dispatch.accounts`;
  }
  return null;
}

/** The configured accounts (a list, in the configured order = the order of preference); none configured = []. */
export const accountsOf = (cfg) => (Array.isArray(cfg?.accounts) ? cfg.accounts : []);

/**
 * The role pin of a candidate: `{ role, id }` when its role has `roles.<role>.account` set, else null.
 * Recenzent B -> `reviewerB`; implementator / opravar -> `implementer` / `fixer` (ROLE_OF_DRUH); every other work is never pinned.
 */
export function pinnedRole(cfg, { druh, risk } = {}) {
  const role = druh === 'recenzent' ? (risk === 'B' ? 'reviewerB' : null) : ROLE_OF_DRUH[druh];
  const id = role ? cfg?.roles?.[role]?.account : undefined;
  return typeof id === 'string' ? { role, id } : null;
}

/**
 * Accounts a candidate may start on. A pinned role (see pinnedRole) gets ONLY that account - no fallback to another one (the user chose where the data may go;
 * a full pinned account = the work waits); every other work gets the accounts in their order = exactly the behaviour before T59e / T76b.
 */
export function accountsForWork(cfg, { druh, risk } = {}) {
  const all = accountsOf(cfg);
  const pin = pinnedRole(cfg, { druh, risk });
  if (!pin) return all;
  const pinned = all.find((a) => a.id === pin.id);
  return pinned ? [pinned] : []; // pinned id missing (config bypassed rolesProblem) = the work waits, never another account
}

const startedLive = (e) => e.mode === 'live' && isStarted(e) && e.druh !== 'stitek';

/** Sessions of the account that are running now (live rows still waiting for a result). */
export const accountLoad = (entries, id) => entries.filter((e) => e.mode === 'live' && e.vysledek === 'ceka' && e.ucet === id).length;

/**
 * ESTIMATED share of the weekly limit the account used since the last reset: units of its live starts x `tokenWatch.pctPerUnitInitial` (the same
 * estimate the token watch makes before it has two measurements). It is a cap on our own use of the account, not a reading of the provider.
 */
export function accountUsedPct(entries, id, now, tw) {
  const reset = lastReset(now, tw?.weekReset);
  if (!reset || !tw?.unitsPerRun) return 0;
  const units = entries.filter((e) => startedLive(e) && e.ucet === id && Date.parse(e.ts) > reset.getTime()).reduce((s, e) => s + unitsOf(e, tw), 0);
  return units * (tw.pctPerUnitInitial ?? 0);
}

/**
 * Has the account room for one more session? `pending` = starts of this tick that are not in the ledger as `ceka` yet (shadow mode).
 * @returns {{ free: boolean, why?: string }} `why` = the cause (`concurrent` | `weekly`)
 */
export function accountRoom(account, { entries, now, tw, pending = 0 }) {
  const { concurrent, weeklyPercent } = account.limits ?? {};
  if (concurrent !== undefined && accountLoad(entries, account.id) + pending >= concurrent) return { free: false, why: 'concurrent' };
  if (weeklyPercent !== undefined && accountUsedPct(entries, account.id, now, tw) >= weeklyPercent) return { free: false, why: 'weekly' };
  return { free: true };
}

/**
 * The first account (configured order, never random) with room for which `attempt(account)` yields a result (e.g. a Routine with credentials).
 * Exhausted accounts are skipped with a line; none = `{ account: null }` (the work waits, as at an exhausted single account today).
 * @returns {{ account: object|null, result: any, lines: string[] }}
 */
export function chooseAccount(accounts, { entries, now, tw, pending = () => 0, attempt, lang }) {
  const lines = [];
  for (const account of accounts) {
    const room = accountRoom(account, { entries, now, tw, pending: pending(account.id) });
    if (!room.free) { lines.push(room.why === 'weekly' ? t('dispatch.account.fullWeekly', { id: account.id }, lang) : t('dispatch.account.fullConcurrent', { id: account.id }, lang)); continue; }
    const result = attempt(account);
    if (result) return { account, result, lines };
  }
  lines.push(t('dispatch.account.none', {}, lang));
  return { account: null, result: null, lines };
}
