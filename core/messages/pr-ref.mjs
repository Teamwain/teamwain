// Ported from <upstream> scripts/release/lib/notify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: `PR_CODE_RE`, `prRef`, `clip`.
// Texts only (pure functions). NOT ported here: sending (channel, retries, quiet hours), the channel redaction, `factory-events` — they belong to the adapter notify (T2f).

/** Kód PR = první slovo titulku, jen ve tvaru `TG-1` / `MK1-A` (jinak nic). */
export const PR_CODE_RE = /^[A-Z][A-Z0-9-]{1,24}$/;

/**
 * `#N KÓD` (nebo jen `#N`). Titulek je cizí text — do zprávy (zejm. se schvalovacím tlačítkem) smí jen první slovo, které prošlo
 * PR_CODE_RE; žádný další text titulku ani autor (podvržené `/schvaluji …`, odkaz, emoji se tím nedostanou ven).
 */
export function prRef(n, title) {
  const num = Number(n);
  const base = Number.isInteger(num) && num > 0 ? `#${num}` : '#?';
  const first = String(title ?? '').trim().split(/\s+/)[0] ?? '';
  return PR_CODE_RE.test(first) ? `${base} ${first}` : base;
}


// Důvod bez technických podrobností: do řádku zprávy jen krátká věta, plný důvod jde do souhrnu běhu.
export const clip = (s, max = 140) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
