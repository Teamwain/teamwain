// Ported from <upstream> scripts/security/endpoint-probe.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/endpoint-probe-limits.mjs - limits and constants of the endpoint probe (SEC-PROBE-1..3). One source: the tests and the probe workflow budget read them.

// POUCENI(#607): jediná tělesa, která zkouška smí poslat — jiné tělo (nebo hlavička Authorization) by mohlo vyvolat vedlejší efekt.
export const CALLABLE_BODY = '{"data":{}}';
export const HTTP_BODY = '{}';
export const DELAY_MS = 300;
export const TIMEOUT_MS = 10_000;
// SEC-PROBE-2 (#758): zdravý běh sekvenčně trval ~13–15 min (≈ 5–6 s na položku, studené starty funkcí) a vyčerpal `timeout-minutes` jobu. Souběh 3 ho zhruba
// třetinuje; výsledky jsou stejné jako sekvenčně (pořadí plánu), jen se dřív dokončí. Víc než 3 by zatěžovalo studené starty funkcí.
export const CONCURRENCY = 3;
// Rozpočet zkoušek = timeout-minutes jobu `probe` (the probe workflow; its YAML arrives with #11 and must keep the sum) − sken − notify − rezerva; součet hlídá test proti YAML. Rezerva 2 min kryje checkout,
// dobíhající požadavky (≤ 10 s) a zápis souhrnu. Po vypršení zbytek = žlutá „nezkoušeno“ a exit 2.
export const JOB_TIMEOUT_MS = 15 * 60_000;
export const SCAN_TIMEOUT_MS = 60_000;
export const NOTIFY_MAX_MS = 80_000; // the notify channel: 3 × 20 s + mezery 5 s a 15 s
export const RESERVE_MS = 120_000;
export const PROBE_BUDGET_MS = JOB_TIMEOUT_MS - SCAN_TIMEOUT_MS - NOTIFY_MAX_MS - RESERVE_MS;
// Tolik timeoutů PO SOBĚ na stejném hostu = síť z runneru neprochází, další zkoušení by jen čekalo. Počítá se v pořadí DOKONČENÍ (ne plánu): při souběhu
// 3 se pořadí dokončení liší od pořadí plánu a „po sobě“ znamená po sobě skončivší požadavky.
export const HOST_TIMEOUT_STREAK = 5;
// PROVOZ-FIX-1 (#978, řez 4b): po dosažení série se JEDNOU (za celý běh) počká a zkusí se znovu ten samý endpoint. 5. 11. zkouška „oslepla“ po jedné
// krátké sérii timeoutů (20:37 ✅, 21:00 ❌), přitom server žil. Pauza běží v rámci PROBE_BUDGET_MS (rozpočet je podle hodin, ne součet kroků).
export const SERIES_RETRY_PAUSE_MS = 60_000;
export const EXIT_GRACE_MS = 2000;
// POUCENI(#1816): po nasazení všech codebase padala zkouška zhruba v polovině běhů na „oslepla“ — 17 žlutých = jednotlivé timeouty studených startů
// (26. 11., běh 45867634626). Proto timeouty na konci jednou znovu s delším limitem; červená z opakování zůstává červená. Hlídá endpoint-probe-limits.test.mjs.
export const RETRY_TIMEOUT_MS = 25_000;

export const REJECT_CODES = new Set(['UNAUTHENTICATED', 'PERMISSION_DENIED']);

/** Kolik zpráv do kanálu: víc endpointů se shrne do jednoho řádku (zbytek je v souhrnu běhu a v issue). */
export const TG_MAX_ACTIONS = 5;

