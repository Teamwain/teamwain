// T8i (issue #229): a cap on the sessions of ONE requester (the author of the task issue). PURE helpers.
// `limits.perPerson.concurrent` of the work queue; not set = no cap (today's behaviour). The cap only DEFERS a task of a person who already has that many sessions running:
// the queue goes on with the tasks of the others (the caller `continue`s, never `break`s), so one person cannot block the whole queue.

/** GitHub login shape (letters, digits, hyphen, optional `[bot]`); anything else is never taken from GitHub into the ledger or a message. */
const LOGIN_SAFE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;
export const safeLogin = (l) => (typeof l === 'string' && LOGIN_SAFE.test(l) ? l : null);

/** The requester of an issue (the login of its author) in the safe shape, else null (unknown requester = never capped). */
export const requesterOf = (issue) => safeLogin(issue?.user?.login);

/** Problem of `limits.perPerson` as a short message, or null when valid / not set. */
export function perPersonProblem(limits) {
  const p = limits?.perPerson;
  if (p === undefined) return null;
  if (p === null || typeof p !== 'object' || Array.isArray(p)) return 'limits.perPerson must be an object';
  const unknown = Object.keys(p).find((k) => k !== 'concurrent');
  if (unknown !== undefined) return 'limits.perPerson has an unknown key (concurrent)';
  if (p.concurrent !== undefined && !(Number.isInteger(p.concurrent) && p.concurrent > 0)) return 'limits.perPerson.concurrent must be a positive integer';
  return null;
}

/** The cap (positive integer) or null = no cap. An invalid value is refused at load (perPersonProblem), so here it is simply "no cap". */
export const perPersonCap = (wq) => (perPersonProblem(wq?.limits) === null && Number.isInteger(wq?.limits?.perPerson?.concurrent) ? wq.limits.perPerson.concurrent : null);

/**
 * Running Implementer sessions per requester: live rows still waiting for a result (their `zadavatel`, else the author of the issue in the snapshot) plus issues in the running
 * state that have no row (started by hand). One issue counts once. `authorOf(number)` = the requester of an issue of the snapshot (or null).
 * @returns {Map<string, number>}
 */
export function personLoad(entries, bezi, authorOf) {
  const waiting = entries.filter((e) => e.mode === 'live' && e.vysledek === 'ceka' && e.druh === 'implementator');
  const rows = new Map(waiting.map((e) => [e.target, safeLogin(e.zadavatel) ?? authorOf(e.target)]));
  for (const n of bezi) if (!rows.has(n)) rows.set(n, authorOf(n));
  const load = new Map();
  for (const who of rows.values()) if (who) load.set(who, (load.get(who) ?? 0) + 1);
  return load;
}
