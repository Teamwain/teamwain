// core/team/usage.mjs — T8i (issue #229): who used how many sessions in the last days, by requester (the author of the task) and by account. PURE: the ledger rows and the clock come in.
// The ledger (core/dispatch/dispatch-ledger.mjs) holds only numbers, models and ids. A row without a requester or an account is counted under `null` (shown as unknown / the single account), never dropped.
// Tokens: summed only from rows that carry `tokeny` (an adapter that knows them); a person/account with no such row has `tokens: null` = unknown, NEVER 0.
import { USAGE_DAYS } from './constants.mjs';

/** Rows that are real session starts: live, not a label step, not a failed request (`chyba`: nothing was started) and not a shadow record. */
const isStart = (e) => e?.mode === 'live' && e.druh !== 'stitek' && e.vysledek !== 'chyba' && e.vysledek !== 'stin' && Number.isFinite(Date.parse(e.ts));

/**
 * @param {object[]|null} entries ledger rows, `null` = the ledger cannot be read here (the whole section is then "unknown")
 * @param {Date} now
 * @returns {{ days: number, known: boolean, rows: { requester: string|null, account: string|null, sessions: number, models: Record<string, number>, tokens: number|null, tokensKnown: number }[] }}
 */
export function usageOf(entries, now, { days = USAGE_DAYS } = {}) {
  if (!Array.isArray(entries)) return { days, known: false, rows: [] };
  const from = now.getTime() - days * 86_400_000;
  const by = new Map();
  for (const e of entries.filter(isStart).filter((x) => Date.parse(x.ts) > from && Date.parse(x.ts) <= now.getTime())) {
    const requester = typeof e.zadavatel === 'string' ? e.zadavatel : null;
    const account = typeof e.ucet === 'string' ? e.ucet : null;
    const key = `${requester ?? ''}\u0000${account ?? ''}`;
    const row = by.get(key) ?? { requester, account, sessions: 0, models: {}, tokens: null, tokensKnown: 0 };
    row.sessions += 1;
    const model = typeof e.model === 'string' && e.model !== '' ? e.model : '?';
    row.models[model] = (row.models[model] ?? 0) + 1;
    if (Number.isInteger(e.tokeny) && e.tokeny > 0) { row.tokens = (row.tokens ?? 0) + e.tokeny; row.tokensKnown += 1; } // `tokensKnown` < `sessions` = the sum is a lower bound
    by.set(key, row);
  }
  const rows = [...by.values()].sort((a, b) => (a.requester ?? '￿').localeCompare(b.requester ?? '￿') || (a.account ?? '').localeCompare(b.account ?? ''));
  return { days, known: true, rows };
}
