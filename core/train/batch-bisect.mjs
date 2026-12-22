// Ported from <upstream> scripts/release/lib/batch-bisect.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Bisecting prefixes of a red batch gate, pure functions; logic 1:1.
export const MAX_PROBES = 3;

/**
 * @param n        počet PR v dávce (≥ 1)
 * @param outcomes výsledky bran v pořadí běhu: [{ result, kind?, tree? }] — [0] je brána celé dávky (prefix n), další jsou sondy
 * @returns
 *   { state: 'probe', prefix }                  — spusť další bránu nad prefixem
 *   { state: 'done', merge, culprit, tests }    — merge = délka zeleného (otestovaného) prefixu ke sloučení (0 = nic),
 *                                                 culprit = pořadí viníka (1..n) nebo null; PR za prefixem čekají na příští běh
 *   { state: 'abort', reason, tests }           — brána nedoběhla nebo si výsledky odporují
 * `tests` = [{ prefix, result, kind?, tree? }] — které prefixy se skutečně testovaly (pro souhrn a kontrolu stromu).
 */
export function bisect(n, outcomes) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`bisect: n musí být celé číslo ≥ 1 (dostal ${n})`);
  const ran = outcomes.filter((o) => o && o.result && o.result !== 'skipped');
  const tests = [];
  let lo = 0; // největší známý zelený prefix (0 = master)
  let hi = null; // nejmenší známý červený prefix
  let prefix = n; // co testuje právě zpracovávaný výsledek
  for (const o of ran) {
    tests.push({ prefix, result: o.result, ...(o.kind ? { kind: o.kind } : {}), ...(o.tree ? { tree: o.tree } : {}) });
    if (o.result === 'success') lo = Math.max(lo, prefix);
    else if (o.result === 'failure') hi = hi === null ? prefix : Math.min(hi, prefix);
    else return { state: 'abort', reason: `brána nad prefixem ${prefix} skončila „${o.result}“`, tests };
    if (hi !== null && lo >= hi) return { state: 'abort', reason: `nekonzistentní výsledky bran (zelený prefix ${lo} ≥ červený ${hi})`, tests };
    if (hi === null) return { state: 'done', merge: lo, culprit: null, tests }; // zelená celá dávka
    if (hi - lo === 1) return { state: 'done', merge: lo, culprit: hi, tests }; // nejkratší červený prefix nalezen
    if (tests.length - 1 >= MAX_PROBES) return { state: 'done', merge: lo, culprit: null, tests, undecided: [lo + 1, hi] };
    prefix = lo + Math.floor((hi - lo) / 2);
  }
  return { state: 'probe', prefix };
}

/** Nejvíc bran na dávku o n PR: 1 + ceil(log2 n), nejvýš 1 + MAX_PROBES. */
export const maxGates = (n) => (n <= 1 ? 1 : 1 + Math.min(MAX_PROBES, Math.ceil(Math.log2(n))));

/**
 * Výsledky bran z prostředí jobu: G0 = brána celé dávky, P1..P3 = sondy půlení. Proměnné <KLÍČ>_RESULT / _KIND / _TREE
 * (výsledek jobu `needs.<gate>.result`, třída a strom z výstupů brány). Chybějící výsledek = 'skipped' (brána se nespustila).
 * @param upto kolik sond se bere v úvahu (0 = jen G0, 3 = všechny)
 */
export function outcomesFromEnv(env, upto = MAX_PROBES) {
  return ['G0', 'P1', 'P2', 'P3'].slice(0, Math.min(upto, MAX_PROBES) + 1).map((k) => ({
    result: env[`${k}_RESULT`] || 'skipped',
    ...(env[`${k}_KIND`] ? { kind: env[`${k}_KIND`] } : {}),
    ...(env[`${k}_TREE`] ? { tree: env[`${k}_TREE`] } : {}),
  }));
}
