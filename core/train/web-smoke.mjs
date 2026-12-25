// Ported from <upstream> scripts/release/lib/web-smoke.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Port: the project's public hosts come from the release-train data, not from the core. Redirects: unchanged from upstream (`follow`, the FINAL status decides) — see docs/rozhodnuti/T2c3a-okno.md.
// smoke statického webu po nasazení hostingu (upstream scripts/release/lib/web-smoke.mjs).
// Čistá logika + HTTP GET s vloženým fetch (testy bez sítě). Adresy z dat release-train (hosting[id=<id>].smoke, výchozí id `web`).
//
// Jen čtení: GET bez těla, bez přihlášení, bez cookies. User-agent ve tvaru curl jako scripts/deploy/smoke.mjs (ten na
// produkční doména z GitHub-hosted runneru prochází — Cloudflare před webem ho nezastaví). Přesměrování se následuje (Cloudflare / Firebase Hosting), rozhoduje
// KONEČNÝ kód = 200. Opakování: 2 pokusy navíc (5xx, 429, síť) — čerstvě nasazená verze se na CDN rozjíždí pár sekund.

export const SMOKE_TIMEOUT_MS = 20_000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** Adresy smoke z konfigurace (release-train data); chybí / prázdné / ne-https = chyba konfigurace (fail closed). */
export function smokeUrls(cfg, id = 'web') {
  const web = (cfg.hosting ?? []).find((h) => h.id === id);
  const urls = web?.smoke ?? [];
  if (!urls.length) throw new Error(`release-train: hosting[id=${id}].smoke je prázdné`);
  for (const u of urls) if (!/^https:\/\/[^/\s]+\/\S*$/.test(u)) throw new Error(`smoke adresa není https URL: ${JSON.stringify(u)}`);
  return urls;
}

/**
 * Jedna kontrola. Cache-buster `?_smoke=<čas>`: vynutí cestu až k originu (CDN by mohla vrátit starou kopii z cache, viz skill deploy).
 * @returns {{ url, status: number|null, ok: boolean, finalUrl?: string, error?: string }}
 */
export async function checkUrl(url, { fetchImpl = fetch, sleep = sleepMs, retries = 2, now = Date.now, timeoutMs = SMOKE_TIMEOUT_MS } = {}) {
  const target = `${url}${url.includes('?') ? '&' : '?'}_smoke=${now()}`;
  let last = { url, status: null, ok: false, error: 'nespuštěno' };
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(3000 * attempt);
    try {
      const res = await fetchImpl(target, { method: 'GET', redirect: 'follow', headers: { 'user-agent': 'curl/8.4.0 (smoke web)', accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs) });
      last = { url, status: res.status, ok: res.status === 200, finalUrl: res.url || target };
      if (last.ok || !RETRY_STATUS.has(res.status)) return last;
    } catch (err) {
      last = { url, status: null, ok: false, error: String(err?.message ?? err).slice(0, 200) };
    }
  }
  return last;
}

/** Text výsledku (log + souhrn běhu). */
export function smokeReport(results) {
  const lines = results.map((r) => `${r.ok ? '✅' : '❌'} ${r.url} → ${r.status ?? `chyba: ${r.error}`}`);
  const bad = results.filter((r) => !r.ok).length;
  lines.unshift(bad ? `Smoke webu: ❌ ${bad} z ${results.length} adres ≠ 200` : `Smoke webu: ✅ ${results.length}/${results.length} = 200`);
  return lines.join('\n');
}
