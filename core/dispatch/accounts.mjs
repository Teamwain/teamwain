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
/** T258 (#1581): the roles that write the change. Only they may carry `fallback`, and only their work goes to the main AI when its risk is not A. */
export const BUILDER_ROLES = Object.freeze(Object.values(ROLE_OF_DRUH));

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
 * `roles.reviewerB` / `roles.implementer` / `roles.fixer` = `{ account: <id of an entry of dispatch.accounts> }`; the builders also take `fallback: true` (T258): a full or broken account hands the work to the main AI.
 */
export function rolesProblem(roles, accounts) {
  if (roles === undefined) return null;
  if (!isObj(roles)) return 'roles must be an object';
  const unknown = Object.keys(roles).find((k) => !ROLE_KEYS.includes(k));
  if (unknown !== undefined) return `roles.${/^[A-Za-z0-9_]{1,40}$/.test(unknown) ? unknown : '?'} is not a known role (${ROLE_KEYS.join(', ')})`;
  for (const [role, v] of Object.entries(roles)) {
    const at = `roles.${role}`;
    if (!isObj(v)) return `${at} must be an object`;
    const keys = BUILDER_ROLES.includes(role) ? ['account', 'fallback'] : ['account'];
    if (Object.keys(v).some((k) => !keys.includes(k))) return `${at} has an unknown key (${keys.join(', ')})`;
    if (v.fallback !== undefined && typeof v.fallback !== 'boolean') return `${at}.fallback must be true or false`;
    if (typeof v.account !== 'string' || !ACCOUNT_ID_RE.test(v.account)) return `${at}.account must be the id of an account of dispatch.accounts`;
    if (!(Array.isArray(accounts) ? accounts : []).some((a) => a?.id === v.account)) return `${at}.account is not an id in dispatch.accounts`;
  }
  return null;
}

/** The configured accounts (a list, in the configured order = the order of preference); none configured = []. */
export const accountsOf = (cfg) => (Array.isArray(cfg?.accounts) ? cfg.accounts : []);

/** T270 (#1618): do several AIs work here (accounts of more than one adapter)? Then who may judge a change depends on its author, so one run of the Chat watch takes one change. */
export const severalAis = (cfg) => new Set(accountsOf(cfg).map((a) => a?.adapter)).size > 1;

/** Does the project name this AI (a sessions adapter): as the main one, or in an account of the Dispatcher? */
export const isNamedAi = (config, dispatch, adapter) => config?.adapters?.sessions === adapter || accountsOf(dispatch).some((a) => a?.adapter === adapter);

/**
 * T258: the ONE definition of the main AI (one adapter = one AI, its options are common to the project): `adapters.sessions` (`main`) when it has an account, else the adapter of the first account
 * as before T258 (doctor warns about it). No accounts = undefined.
 */
export function mainAdapter(cfg, main) {
  const all = accountsOf(cfg);
  return all.some((a) => a.adapter === main) ? main : all[0]?.adapter;
}
export const mainAccounts = (cfg, main) => accountsOf(cfg).filter((a) => a.adapter === mainAdapter(cfg, main));
const adapterOf = (cfg, id) => accountsOf(cfg).find((a) => a.id === id)?.adapter;

/** AIs beside the main one that write changes here: a builder role is pinned to them, or they wrote THIS change (`writers` = ids of accounts). They never review. */
function otherWriters(cfg, { writers, main }) {
  const ids = [...BUILDER_ROLES.map((r) => cfg?.roles?.[r]?.account), ...(writers ?? [])];
  return new Set(ids.map((id) => adapterOf(cfg, id)).filter((x) => x !== undefined && x !== mainAdapter(cfg, main)));
}

/** T258: the works that judge a change: the review, and the Chat watch when it looks at a PR (then the caller gives `writers`; without them it is another work of the watch). */
const judges = ({ druh, writers }) => druh === 'recenzent' || (druh === 'chat' && Array.isArray(writers));
/** AIs that cannot review (gap G27 of docs/rozhodnuti/T59-parita-poskytovatelu.md). */
const CANNOT_REVIEW = Object.freeze(['codex', 'agent-cli', 'github-copilot']);

/** T258: a change of any other risk than A is built only by the main AI. There is no switch for it. A caller that does not say the risk (undefined / null) gets the behaviour before T258. */
const onlyMainBuilds = ({ druh, risk }) => (Object.hasOwn(ROLE_OF_DRUH, druh) || druh === 'dorovnani') && risk !== undefined && risk !== null && risk !== 'A';

/**
 * The role pin of a candidate: `{ role, id }` when its role has `roles.<role>.account` set and the pin holds for this work, else null.
 * Recenzent B -> `reviewerB`; implementator / opravar -> `implementer` / `fixer` (ROLE_OF_DRUH); every other work is never pinned.
 * T258: a pin to another AI than the main one does not hold for building at risk B, nor for reviewing by an AI that writes changes.
 */
export function pinnedRole(cfg, { druh, risk, writers, main } = {}) {
  const role = druh === 'recenzent' ? (risk === 'B' ? 'reviewerB' : null) : ROLE_OF_DRUH[druh];
  const id = role ? cfg?.roles?.[role]?.account : undefined;
  if (typeof id !== 'string') return null;
  const adapter = adapterOf(cfg, id);
  const elsewhere = adapter !== undefined && adapter !== mainAdapter(cfg, main);
  if (elsewhere && (onlyMainBuilds({ druh, risk }) || (druh === 'recenzent' && otherWriters(cfg, { writers, main }).has(adapter)))) return null;
  return { role, id };
}

/**
 * Accounts a candidate may start on, in the order of preference. A pinned role (see pinnedRole) gets ONLY that account (the user chose where the data may go; a full account = the work waits),
 * unless `roles.<role>.fallback` is true: then the main AI follows. Every other work gets the accounts in their order, except that (T258) risk B is built only by the main AI and a review never goes
 * to another AI that writes changes. What the main AI wrote is reviewed as before T258.
 */
export function accountsForWork(cfg, { druh, risk, writers, main } = {}) {
  const all = accountsOf(cfg);
  const pin = pinnedRole(cfg, { druh, risk, writers, main });
  if (pin) {
    const pinned = all.find((a) => a.id === pin.id);
    if (!pinned) return []; // pinned id missing (config bypassed rolesProblem) = the work waits, never another account
    return cfg.roles[pin.role].fallback === true ? [pinned, ...mainAccounts(cfg, main).filter((a) => a !== pinned)] : [pinned];
  }
  if (all.length === 0) return all;
  if (onlyMainBuilds({ druh, risk })) return mainAccounts(cfg, main);
  if (!judges({ druh, writers })) return all;
  const wrote = otherWriters(cfg, { writers, main });
  return all.filter((a) => !wrote.has(a.adapter));
}

/** T258: an AI was left out because it writes changes here, and no AI that can review is left: a person has to look. Nobody left out = the behaviour before T258. */
export function nobodyReviews(cfg, work) {
  if (!judges(work)) return false;
  const wrote = otherWriters(cfg, work);
  return accountsOf(cfg).some((a) => wrote.has(a.adapter)) && accountsForWork(cfg, work).every((a) => CANNOT_REVIEW.includes(a.adapter));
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
