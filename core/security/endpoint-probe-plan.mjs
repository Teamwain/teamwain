// Ported from <upstream> scripts/security/endpoint-probe.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/endpoint-probe-plan.mjs - plan of the probe from the scan and the adapter targets, and the classification of one response.
import { REJECT_CODES } from './endpoint-probe-limits.mjs';

const esc = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
/** The probe aims only at the hosts the adapter named (own functions and site); a URL of another host is a tool error, not a probe. */
export const hostsPattern = (hosts) => new RegExp(`^https://(${hosts.map(esc).join('|') || '(?!)'})/`);

/**
 * Plán zkoušky ze skenu endpointů + evidence funkcí. Zdroj URL: adaptér (`probeTargets`: URL funkce z `functionUrlTemplate`, HTTP kontroly z datového souboru);
 * veřejné get-safe endpointy za webem mají vlastní URL v kontrolách.
 * Každá položka: { name, mode: 'callable'|'http'|'get', url, expect } nebo { name, mode: 'skip', reason }.
 */
export function buildPlan({ scan, targets }) {
  const { functions, checks = [], hosts = [], getQuery = {} } = targets;
  const allowedUrl = hostsPattern(hosts);
  const byName = new Map(functions.map((f) => [f.name, f]));
  const siteUrl = new Map(checks.filter((c) => c.expectStatus === 200).map((c) => [c.name, c.url]));
  const plan = [];
  const seen = new Set();
  for (const e of scan.endpoints) {
    if (!e.protected || seen.has(e.name)) continue;
    seen.add(e.name);
    const fn = byName.get(e.name);
    if (!fn) plan.push({ name: e.name, mode: 'skip', reason: 'není v evidenci funkcí (URL se nehádá)' });
    else if (fn.class === 'frozen') plan.push({ name: e.name, mode: 'skip', reason: 'frozen funkce (podle registru)' });
    else if (fn.trigger === 'callable') plan.push({ name: e.name, mode: 'callable', url: byName.get(e.name).url, expect: 'odmítnutí (401/403)' });
    else if (fn.trigger === 'http') plan.push({ name: e.name, mode: 'http', url: byName.get(e.name).url, expect: 'odmítnutí (401/403)' });
    else plan.push({ name: e.name, mode: 'skip', reason: `trigger ${fn.trigger} nejde zavolat zvenku` });
  }
  for (const r of scan.registry) {
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    if (r.probe !== 'get-safe') { plan.push({ name: r.name, mode: 'skip', reason: 'veřejný endpoint, probe: skip' }); continue; }
    const fn = byName.get(r.name);
    if (fn?.class === 'frozen') plan.push({ name: r.name, mode: 'skip', reason: 'frozen funkce (podle registru)' });
    // Port fix (review PR #77): no inventory URL and no site check = skip with a reason (upstream always had a function URL; '' bypassed the host check).
    else if (!siteUrl.has(r.name) && !fn?.url) plan.push({ name: r.name, mode: 'skip', reason: 'není v evidenci funkcí ani v kontrolách webu (URL se nehádá)' });
    else plan.push({ name: r.name, mode: 'get', url: siteUrl.get(r.name) ?? `${fn.url}${getQuery[r.name] ?? ''}`, expect: '2xx/3xx bez chyby 5xx' });
  }
  for (const p of plan) if (p.url && !allowedUrl.test(p.url)) throw new Error(`URL mimo povolené hostitele: ${p.name}`);
  return plan;
}

/** Stav jedné odpovědi: red (anonym prošel), ok, yellow (404/5xx/neočekávané/síť). `code` = kód chyby callable, je-li v JSON. */
export function classify(item, { status, code = null, error = null }) {
  if (error) return { level: 'yellow', why: `bez odpovědi (${error})` };
  if (item.mode === 'get') {
    if (status >= 200 && status < 400) return { level: 'ok', why: `HTTP ${status}` };
    if (status === 404) return { level: 'yellow', why: 'funkce není nasazená (404)' };
    return { level: 'yellow', why: `HTTP ${status}` };
  }
  if (status >= 200 && status < 300) return { level: 'red', why: `anonymní volající prošel (HTTP ${status})` };
  if (status === 401 || status === 403 || REJECT_CODES.has(code)) return { level: 'ok', why: `odmítnuto (HTTP ${status}${code ? ` ${code}` : ''})` };
  // POUCENI(#607): callable, který bez přihlášení odpoví JINÝM kódem chyby (INVALID_ARGUMENT, NOT_FOUND, INTERNAL…), kód už vykonal — brána nebyla první.
  // Žlutá je jen odpověď bez JSON chyby callable (404 od frontendu = funkce není nasazená, HTML 5xx).
  if (item.mode === 'callable' && code) return { level: 'red', why: `callable bez přihlášení běžel dál (HTTP ${status} ${code})` };
  if (status === 404) return { level: 'yellow', why: 'funkce není nasazená (404)' };
  if (status >= 500) return { level: 'yellow', why: `chyba serveru (HTTP ${status})` };
  return { level: 'yellow', why: `neočekávaná odpověď (HTTP ${status})` };
}

